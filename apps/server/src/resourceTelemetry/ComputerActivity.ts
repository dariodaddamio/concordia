import type {
  ComputerActivity as ComputerActivitySnapshot,
  ComputerActivityChat,
  ComputerActivityUse,
  ProcessActivity,
  ResourceMonitorProcessUsage,
  ResourceMonitorProcessUsageEvent,
} from "@concordia/contracts";
import { ThreadId } from "@concordia/contracts";
import { AgentScope, type RunningAgent } from "@concordia/shared/AgentScope";
import * as HostProcess from "@concordia/shared/HostProcess";
import * as Cache from "effect/Cache";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

import { AGENT_THREAD_ENV } from "../preview/PortScanner.ts";
import * as TerminalManager from "../terminal/Manager.ts";
import * as HostResources from "./HostResources.ts";
import * as NativeTelemetryClient from "./NativeTelemetryClient.ts";

export class ComputerActivity extends Context.Service<
  ComputerActivity,
  {
    /** Lists every program of the computer, so it is only for someone who is looking. */
    readonly read: Effect.Effect<ComputerActivitySnapshot>;
  }
>()("concordia/resourceTelemetry/ComputerActivity") {}

/** Room for every program a person might notice; clients add the rest up in one row. */
const MAX_OTHER_PROGRAMS = 40;
const MAX_ACTIVITIES = 3;
/** Processor use is what was used between two readings. */
const FIRST_READING_GAP = "700 millis";
const MAX_READING_GAP_MS = 30_000;
/** Concordia's own browser for previews runs in an agent scope, but it is not an agent. */
const PREVIEW_BROWSER = "preview-browser";

// What an operating system runs for itself. A person cannot close these and knows none by name.
const SYSTEM_PROGRAMS = new Set([
  ..."system registry smss csrss wininit winlogon services lsass lsaiso svchost dwm".split(" "),
  ..."fontdrvhost sihost taskhostw ctfmon conhost runtimebroker dllhost wmiprvse".split(" "),
  ..."spoolsv audiodg wudfhost searchhost startmenuexperiencehost shellexperiencehost".split(" "),
  ..."textinputhost memcompression kernel_task launchd windowserver logd mds mds_stores".split(" "),
  ..."mdworker_shared systemd systemd-journal systemd-udevd dbus-daemon init kthreadd".split(" "),
  "memory compression",
  "secure system",
]);

export interface ComputerReading {
  readonly processes: ReadonlyArray<ResourceMonitorProcessUsage>;
  readonly sampledAtMs: number;
}

interface Computer {
  readonly serverPid: number;
  readonly cpuCount: number;
  readonly totalMemoryBytes: number;
  readonly agents: ReadonlyArray<RunningAgent>;
  readonly terminals: ReadonlyArray<{ readonly pid: number; readonly threadId: string }>;
  /** The chat this server itself was started from, which is not one of its own. */
  readonly outerThreadId: string | undefined;
}

type Owner =
  | { readonly kind: "concordia" | "other" }
  | {
      readonly kind: "chat";
      readonly threadId: string | undefined;
      readonly agent: string | null;
      readonly terminal: boolean;
      readonly activity: ProcessActivity | undefined;
    };

const identity = (process: ResourceMonitorProcessUsage) => `${process.pid}:${process.startTimeMs}`;

/** `Google Chrome Helper (Renderer)` and `chrome.exe` are parts of one program each. */
const programName = (name: string) =>
  name
    .replace(/\.exe$/i, "")
    .replace(/ Helper(?: \([^)]*\))?$/, "")
    .trim();

interface MutableUse {
  cpuShare: number;
  memoryBytes: number;
  processCount: number;
}
const noUse = (): MutableUse => ({ cpuShare: 0, memoryBytes: 0, processCount: 0 });

/** Sorts every program under who started it: a chat, Concordia, or something else. */
export function groupComputerActivity(
  before: ComputerReading,
  now: ComputerReading,
  computer: Computer,
): Omit<ComputerActivitySnapshot, "sampledAt" | "resources" | "available"> {
  const byPid = new Map(now.processes.map((process) => [process.pid, process]));
  const usedBefore = new Map(
    before.processes.map((process) => [identity(process), process.cpuTimeMs]),
  );
  const capacityMs = Math.max(1, now.sampledAtMs - before.sampledAtMs) * computer.cpuCount;
  const cpuShareOf = (process: ResourceMonitorProcessUsage) => {
    // All of a program that started in between was used in between.
    const earlier =
      usedBefore.get(identity(process)) ??
      (process.startTimeMs >= before.sampledAtMs - 1_000 ? 0 : process.cpuTimeMs);
    return Math.min(1, Math.max(0, process.cpuTimeMs - earlier) / capacityMs);
  };

  const agentByPid = new Map<number, RunningAgent>();
  for (const agent of computer.agents) {
    for (const pid of agent.pids) {
      if (agentByPid.get(pid)?.threadId === undefined) agentByPid.set(pid, agent);
    }
  }
  const terminalByPid = new Map(computer.terminals.map(({ pid, threadId }) => [pid, threadId]));

  const ownerOf = (process: ResourceMonitorProcessUsage): Owner => {
    let activity: ProcessActivity | undefined;
    // An agent that several chats share still names the chat in each command's environment.
    let threadId: string | undefined;
    const chat = (
      owner: string | undefined,
      agent: string | null = null,
      terminal = false,
    ): Owner => ({ kind: "chat", threadId: owner, agent, terminal, activity });
    let current = process;
    // Bounded by the table size, in case a reused PID makes the parent chain loop.
    for (let step = 0; step < now.processes.length; step++) {
      if (current.pid === computer.serverPid) break;
      const agent = agentByPid.get(current.pid);
      if (agent !== undefined) {
        if (agent.agent === PREVIEW_BROWSER) return { kind: "concordia" };
        return threadId === undefined || threadId === agent.threadId
          ? chat(agent.threadId, agent.agent)
          : chat(threadId);
      }
      const named = current.threadId === computer.outerThreadId ? undefined : current.threadId;
      threadId ??= named;
      // The outermost command names the work: what a test run starts is still the test run.
      if (named === threadId) activity = current.activity ?? activity;
      const terminalThread = terminalByPid.get(current.pid);
      if (terminalThread !== undefined) return chat(terminalThread, null, true);
      const parent = byPid.get(current.ppid);
      if (parent === undefined || parent.startTimeMs > current.startTimeMs) break;
      current = parent;
    }
    if (threadId !== undefined) return chat(threadId);
    return { kind: process.tracked === true ? "concordia" : "other" };
  };

  const chats = new Map<
    string,
    MutableUse & {
      threadId: string | undefined;
      agent: string | null;
      terminal: boolean;
      activities: Map<ProcessActivity, number>;
    }
  >();
  const others = new Map<string, MutableUse & { name: string | null }>();
  const concordia = noUse();
  const weightOf = ({
    cpuShare,
    memoryBytes,
  }: Pick<ComputerActivityUse, "cpuShare" | "memoryBytes">) =>
    cpuShare + memoryBytes / Math.max(1, computer.totalMemoryBytes);

  for (const process of now.processes) {
    const cpuShare = cpuShareOf(process);
    const add = (use: MutableUse) => {
      use.cpuShare = Math.min(1, use.cpuShare + cpuShare);
      use.memoryBytes += process.memoryBytes;
      use.processCount++;
    };
    const owner = ownerOf(process);
    if (owner.kind === "concordia") {
      add(concordia);
    } else if (owner.kind === "chat") {
      const key = owner.threadId === undefined ? `shared:${owner.agent}` : owner.threadId;
      const chat = chats.get(key) ?? {
        ...noUse(),
        threadId: owner.threadId,
        agent: null,
        terminal: false,
        activities: new Map<ProcessActivity, number>(),
      };
      chats.set(key, chat);
      add(chat);
      chat.agent ??= owner.agent;
      chat.terminal ||= owner.terminal;
      if (owner.activity !== undefined) {
        chat.activities.set(
          owner.activity,
          (chat.activities.get(owner.activity) ?? 0) +
            weightOf({ cpuShare, memoryBytes: process.memoryBytes }),
        );
      }
    } else {
      const name = programName(process.name);
      const key = name.toLowerCase();
      // Linux runs its kernel threads below PID 2.
      const isSystem = name === "" || SYSTEM_PROGRAMS.has(key) || process.ppid === 2;
      const program = others.get(isSystem ? "" : key) ?? {
        ...noUse(),
        name: isSystem ? null : name,
      };
      others.set(isSystem ? "" : key, program);
      add(program);
    }
  }

  const heaviestFirst = <T extends ComputerActivityUse>(rows: Iterable<T>) =>
    [...rows].toSorted((left, right) => weightOf(right) - weightOf(left));
  return {
    chats: heaviestFirst(chats.values()).map(
      ({ activities, threadId, ...chat }): ComputerActivityChat => ({
        ...chat,
        threadId: threadId === undefined ? null : ThreadId.make(threadId),
        activities: [...activities]
          .toSorted(([, left], [, right]) => right - left)
          .slice(0, MAX_ACTIVITIES)
          .map(([activity]) => activity),
      }),
    ),
    concordia,
    others: heaviestFirst(others.values()).slice(0, MAX_OTHER_PROGRAMS),
  };
}

const make = Effect.gen(function* () {
  const nativeTelemetry = yield* NativeTelemetryClient.NativeTelemetryClient;
  const terminals = yield* TerminalManager.TerminalManager;
  const agentScope = yield* AgentScope;
  const probes = yield* HostResources.HostSystemProbes;
  const hostResources = yield* HostResources.HostResources;
  const outerThreadId = (yield* HostProcess.Environment)[AGENT_THREAD_ENV];
  const previous = yield* Ref.make<ComputerReading | null>(null);

  const readPrograms = nativeTelemetry.processUsage.pipe(
    Effect.map(({ processes, sampledAtUnixMs }: ResourceMonitorProcessUsageEvent) => ({
      processes,
      sampledAtMs: sampledAtUnixMs,
    })),
  );

  const sample = Effect.fn("ComputerActivity.sample")(function* () {
    let now: ComputerReading = yield* readPrograms;
    let before = yield* Ref.get(previous);
    if (
      before === null ||
      now.sampledAtMs <= before.sampledAtMs ||
      now.sampledAtMs - before.sampledAtMs > MAX_READING_GAP_MS
    ) {
      before = now;
      yield* Effect.sleep(FIRST_READING_GAP);
      now = yield* readPrograms;
    }
    yield* Ref.set(previous, now);
    const agents = agentScope.agentProcesses === undefined ? [] : yield* agentScope.agentProcesses;
    const shells = yield* terminals.listMetadata;
    return {
      sampledAt: now.sampledAtMs,
      resources: yield* hostResources.read,
      available: true,
      ...groupComputerActivity(before, now, {
        serverPid: process.pid,
        cpuCount: Math.max(1, probes.cpus().length),
        totalMemoryBytes: probes.totalmem(),
        agents,
        terminals: shells.flatMap(({ pid, threadId }) => (pid === null ? [] : [{ pid, threadId }])),
        outerThreadId,
      }),
    } satisfies ComputerActivitySnapshot;
  });

  // Several open clients share one reading.
  const cache = yield* Cache.make({
    capacity: 1,
    lookup: (_key: "computer") =>
      sample().pipe(
        Effect.catch((error) =>
          Effect.gen(function* () {
            yield* Effect.logDebug("The programs of this computer cannot be read", error);
            return {
              sampledAt: yield* Clock.currentTimeMillis,
              resources: yield* hostResources.read,
              available: false,
              chats: [],
              concordia: noUse(),
              others: [],
            } satisfies ComputerActivitySnapshot;
          }),
        ),
      ),
    timeToLive: "2 seconds",
  });

  return ComputerActivity.of({ read: Cache.get(cache, "computer") });
});

export const layer = Layer.effect(ComputerActivity, make);
