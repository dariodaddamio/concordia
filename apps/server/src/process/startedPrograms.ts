/** One Windows process, as a process snapshot lists it. */
export interface ListedProcess {
  readonly pid: number;
  readonly ppid: number;
  readonly name: string;
  /** Creation time; absent for a process that could not be opened. */
  readonly startedAt?: bigint | undefined;
}

/** A visible top-level window. Windows reports a console's window as its client process's. */
export interface VisibleWindow {
  readonly pid: number;
  readonly className: string;
}

// The second is what a console hosted by Windows Terminal has in place of its own window.
const CONSOLE_WINDOW_CLASSES = new Set(["ConsoleWindowClass", "PseudoConsoleWindow"]);
const isConsoleHost = (name: string) => /^(?:conhost|openconsole)\.exe$/i.test(name);

/**
 * Which of an agent's processes outlive it: every program with a window of its own, and what that
 * program started. Everything else is a helper. A hidden console, a detached process and a
 * headless browser have no visible window, so they are helpers.
 */
export function programsToKeep(input: {
  readonly agentPid: number;
  /** The agent's processes. Only these are ever kept or stopped. */
  readonly held: ReadonlySet<number>;
  readonly processes: ReadonlyArray<ListedProcess>;
  readonly windows: ReadonlyArray<VisibleWindow>;
  /** Kept by an earlier pass, so a window that closes meanwhile does not turn it into a helper. */
  readonly alreadyKept?: ReadonlySet<number> | undefined;
}): ReadonlySet<number> {
  const { agentPid, held } = input;
  const byPid = new Map(input.processes.map((process) => [process.pid, process]));
  // Windows reuses the pid of a dead parent, so a parent younger than its child is a stranger.
  const parentOf = (process: ListedProcess) => {
    const parent = byPid.get(process.ppid);
    if (parent === undefined || !held.has(parent.pid)) return undefined;
    const younger =
      parent.startedAt !== undefined &&
      process.startedAt !== undefined &&
      parent.startedAt > process.startedAt;
    return younger ? undefined : parent;
  };
  // Windows starts a console's host as a child of the process the console was made for.
  const consoleOwners = new Set(
    input.processes.flatMap(({ name, ppid }) => (isConsoleHost(name) ? [ppid] : [])),
  );
  const programOf = ({ pid, className }: VisibleWindow): number | undefined => {
    let process = byPid.get(pid);
    if (process === undefined || !held.has(pid)) return undefined;
    if (!CONSOLE_WINDOW_CLASSES.has(className)) return pid;
    const seen = new Set<number>();
    while (process !== undefined && !seen.has(process.pid)) {
      if (consoleOwners.has(process.pid)) return process.pid;
      seen.add(process.pid);
      process = parentOf(process);
    }
    // The console came from outside, such as the terminal Concordia itself runs in.
    return undefined;
  };

  const kept = new Set([...(input.alreadyKept ?? [])].filter((pid) => held.has(pid)));
  for (const window of input.windows) {
    const program = programOf(window);
    if (program !== undefined) kept.add(program);
  }
  kept.delete(agentPid);
  for (let grew = true; grew;) {
    grew = false;
    for (const process of input.processes) {
      if (process.pid === agentPid || kept.has(process.pid) || !held.has(process.pid)) continue;
      const parent = parentOf(process);
      if (parent === undefined || !kept.has(parent.pid)) continue;
      kept.add(process.pid);
      grew = true;
    }
  }
  return kept;
}

/** Agents whose processes a job object holds, so ending the job stops their helpers. */
export const heldAgentPids = new Set<number>();

/**
 * `taskkill /T` also ends the programs `programsToKeep` spares. Aimed at a held agent it ends only
 * the agent; ending its job right after stops the helpers.
 */
export function spareStartedPrograms(
  command: string,
  args: ReadonlyArray<string>,
): ReadonlyArray<string> {
  if (!/(?:^|[\\/])taskkill(?:\.exe)?$/i.test(command)) return args;
  const pid = Number(args[args.findIndex((arg) => arg.toLowerCase() === "/pid") + 1]);
  return heldAgentPids.has(pid) ? args.filter((arg) => arg.toLowerCase() !== "/t") : args;
}
