import type {
  ComputerActivity,
  ComputerActivityChat,
  ComputerActivityUse,
  ExecutionEnvironmentPlatformOs,
  HostPressure,
  HostPressureLevel,
  ProcessActivity,
} from "@concordia/contracts";
import { msg } from "gt-i18n";

/** Programs whose file name does not say what they are, by that name in lower case. */
const PROGRAM_NAMES = {
  chrome: "Google Chrome",
  msedge: "Microsoft Edge",
  msedgewebview2: "Microsoft Edge WebView",
  firefox: "Firefox",
  brave: "Brave",
  code: "Visual Studio Code",
  devenv: "Visual Studio",
  winword: "Microsoft Word",
  excel: "Microsoft Excel",
  powerpnt: "Microsoft PowerPoint",
  outlook: "Microsoft Outlook",
  olk: "Microsoft Outlook",
  onenote: "Microsoft OneNote",
  onedrive: "Microsoft OneDrive",
  "ms-teams": "Microsoft Teams",
  teams: "Microsoft Teams",
  slack: "Slack",
  discord: "Discord",
  spotify: "Spotify",
  steam: "Steam",
  steamwebhelper: "Steam",
  zoom: "Zoom",
  node: "Node.js",
  python: "Python",
  python3: "Python",
  java: "Java",
  claude: "Claude",
  codex: "Codex",
  "com.docker.backend": "Docker",
  dockerd: "Docker",
  gimp: "GIMP",
  explorer: msg("Windows Explorer"),
  msmpeng: msg("Windows virus protection"),
  mssense: msg("Windows virus protection"),
  searchindexer: msg("Windows file search"),
  tiworker: msg("Windows updates"),
  trustedinstaller: msg("Windows updates"),
  vmmem: msg("Linux on Windows (WSL)"),
  vmmemwsl: msg("Linux on Windows (WSL)"),
  taskmgr: msg("Task Manager"),
} as const;

/** The operating system's own programs, by the platform of the server that lists them. */
const SYSTEM_TITLES = {
  windows: msg("Windows itself"),
  darwin: msg("macOS itself"),
  linux: msg("Linux itself"),
  unknown: msg("The operating system"),
} satisfies Record<ExecutionEnvironmentPlatformOs, unknown>;

/** What a person calls a program Concordia did not start. Null is the operating system itself. */
export function programTitle(name: string | null, os: ExecutionEnvironmentPlatformOs) {
  if (name === null) return SYSTEM_TITLES[os];
  const known = name.toLowerCase();
  return Object.hasOwn(PROGRAM_NAMES, known)
    ? PROGRAM_NAMES[known as keyof typeof PROGRAM_NAMES]
    : name;
}

const AGENT_NAMES: Readonly<Record<string, string>> = {
  claude: "Claude",
  codex: "Codex",
  "cursor-sdk": "Cursor",
  cursor: "Cursor",
  opencode: "OpenCode",
  muse: "Muse Code",
  pi: "Pi",
};

/** An agent that belongs to no single chat. */
export function sharedAgentTitle(agent: string | null) {
  const name = agent === null ? undefined : AGENT_NAMES[agent];
  return name === undefined
    ? msg("An agent without a chat")
    : msg`${{ agent: name }}, for all its chats`;
}

export const ACTIVITY_LABELS = {
  tests: msg({ context: "what a chat's programs do right now" })`Tests`,
  build: msg({ context: "what a chat's programs do right now" })`Build`,
  check: msg({ context: "what a chat's programs do right now" })`Code check`,
  install: msg({ context: "what a chat's programs do right now" })`Installs packages`,
  devServer: msg({ context: "what a chat's programs do right now" })`Dev server`,
  browser: msg({ context: "what a chat's programs do right now" })`Browser`,
  search: msg({ context: "what a chat's programs do right now" })`Searches files`,
  git: "Git",
} satisfies Record<ProcessActivity, unknown>;

export type ChatState = "working" | "waiting" | "idle";

/** What the agent does when none of its programs says it. */
export function chatStateLabel(state: ChatState, chat: Pick<ComputerActivityChat, "terminal">) {
  switch (state) {
    case "working":
      return msg("The agent works");
    case "waiting":
      return msg("Waits for you");
    case "idle":
      return chat.terminal ? msg("Open terminal") : msg("Nothing to do, kept ready");
  }
}

/** What a stop costs, or why the row has none. */
export function stopEffect(
  chat: Pick<ComputerActivityChat, "terminal" | "threadId" | "activities">,
  state: ChatState,
  canStop: boolean,
) {
  if (chat.threadId === null) return msg("It serves several chats. Stop those one by one.");
  if (!canStop) {
    return chat.terminal
      ? msg("It runs in a terminal. Open the chat to close it.")
      : msg("Open the chat to stop it.");
  }
  if (state !== "idle") return msg("Stop ends this turn. Files already written stay.");
  return chat.activities.length > 0
    ? msg("Stop also ends what it still runs. The chat stays.")
    : msg("Stop loses nothing. Your next message starts it again.");
}

/** Whether Stop reaches what this row counts: the chat's own agent, or a turn that runs. */
export function stopReaches(
  chat: Pick<ComputerActivityChat, "agent" | "threadId">,
  state: ChatState,
): boolean {
  return chat.threadId !== null && (chat.agent !== null || state !== "idle");
}

export type ActivityMeasure = "cpu" | "memory";
type ActivityGroup = "others" | "chats" | "concordia";

const MiB = 1024 ** 2;
const SMALL_MEMORY_BYTES = 100 * MiB;
const MEMORY_STEP_BYTES = 1024 * MiB * 0.1;

/**
 * Who uses the computer, in the steps a person reads: whole percent, or tenths of a gigabyte.
 * All of it is rounded before it is subtracted, so the numbers on the screen add up.
 */
export function shareComputer(activity: ComputerActivity, measure: ActivityMeasure) {
  const { resources, chats, concordia, others } = activity;
  const raw = (use: Pick<ComputerActivityUse, "cpuShare" | "memoryBytes">) =>
    measure === "cpu" ? use.cpuShare : use.memoryBytes;
  const sum = (uses: ReadonlyArray<ComputerActivityUse>) =>
    uses.reduce((all, use) => all + raw(use), 0);
  const step = measure === "cpu" ? 0.01 : MEMORY_STEP_BYTES;
  const chatsUse = sum(chats);
  const ours = chatsUse + raw(concordia);
  // A first reading has no processor use yet; then the whole is what the programs use.
  const used =
    measure === "cpu"
      ? (resources.cpuUtilization ?? Math.min(1, ours + sum(others)))
      : resources.totalMemoryBytes - resources.availableMemoryBytes;
  const total = Math.round(used / step);
  // The whole is measured at another moment, and memory that programs share is counted for each of
  // them, so our own part can come out larger than the whole.
  const scale = ours > used ? used / ours : 1;
  const chatsSteps = Math.min(total, Math.round((chatsUse * scale) / step));
  const concordiaSteps = Math.min(total - chatsSteps, Math.round((raw(concordia) * scale) / step));
  const groups: Readonly<Record<ActivityGroup, number>> = {
    others: total - chatsSteps - concordiaSteps,
    chats: chatsSteps,
    concordia: concordiaSteps,
  };
  /** 0 for a use too small for a row of its own. */
  const stepsOf = (use: Pick<ComputerActivityUse, "cpuShare" | "memoryBytes">, by = 1) => {
    const value = raw(use) * by;
    return value < (measure === "cpu" ? step : SMALL_MEMORY_BYTES)
      ? 0
      : Math.max(1, Math.round(value / step));
  };
  return {
    total,
    groups,
    chatSteps: (chat: ComputerActivityUse) => stepsOf(chat, scale),
    programSteps: (program: ComputerActivityUse) => stepsOf(program),
    /** What the listed programs leave of their group; 0 when they already make up all of it. */
    smallPrograms: Math.max(
      0,
      others.reduce((left, program) => left - stepsOf(program), groups.others),
    ),
  };
}

const LEVEL_RANK = { none: 0, elevated: 1, severe: 2 } as const;
const higher = (left: HostPressureLevel, right: HostPressureLevel) =>
  LEVEL_RANK[right] > LEVEL_RANK[left] ? right : left;

/** How strained the computer is. A full processor is at its limit even before a warning is due. */
export function computerStrain(
  { resources }: Pick<ComputerActivity, "resources">,
  measure: ActivityMeasure,
  pressure: Pick<HostPressure, ActivityMeasure> | undefined,
): HostPressureLevel {
  if (measure === "cpu") {
    const cpu = resources.cpuUtilization ?? 0;
    return higher(
      pressure?.cpu ?? "none",
      cpu >= 0.95 ? "severe" : cpu >= 0.8 ? "elevated" : "none",
    );
  }
  // Only the server knows what is little for this computer; an older one does not say.
  return (
    pressure?.memory ??
    (resources.availableMemoryBytes < resources.totalMemoryBytes * 0.1 ? "elevated" : "none")
  );
}

/** What to look at first: the higher warning, then the fuller one. Null while nothing strains. */
export function moreStrained(
  activity: Pick<ComputerActivity, "resources">,
  pressure: Pick<HostPressure, ActivityMeasure> | undefined,
): ActivityMeasure | null {
  const { cpuUtilization, availableMemoryBytes, totalMemoryBytes } = activity.resources;
  const cpu = LEVEL_RANK[computerStrain(activity, "cpu", pressure)];
  const memory = LEVEL_RANK[computerStrain(activity, "memory", pressure)];
  if (cpu + memory === 0) return null;
  if (cpu !== memory) return cpu > memory ? "cpu" : "memory";
  return (cpuUtilization ?? 0) >= 1 - availableMemoryBytes / Math.max(1, totalMemoryBytes)
    ? "cpu"
    : "memory";
}
