import * as NodeOS from "node:os";

import * as HostProcess from "@concordia/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import { AGENT_THREAD_ENV } from "../preview/PortScanner.ts";
import * as ProcessRunner from "../processRunner.ts";
import { forkParked } from "../serverActivation.ts";
import { queryWindowsProcessEnvironments } from "./windowsProcessEnvironment.ts";
import { readWindowsProcessTableNative } from "./windowsProcessTable.ts";

const PROFILE_NAME = /playwright_(?:chromium|firefox|webkit)dev_profile-[A-Za-z0-9]{6}/;
const PROFILE_FOLDER = new RegExp(`^${PROFILE_NAME.source}$`);
const WINDOWS_BROWSER = /chrom|edge|headless|firefox|playwright/i;
const NOTE_FILE = "concordia-chat.json";
const SWEEP_INTERVAL = "10 seconds";
const MAX_LOOKUPS = 2;
/** Every five minutes: another Concordia on this computer may have left a note and then ended. */
const SWEEPS_BETWEEN_REREADS = 30;

const OwnerNote = Schema.fromJsonString(
  Schema.Struct({
    hostname: Schema.String,
    /** The browser and the program that started it. */
    pids: Schema.Array(Schema.Int.check(Schema.isGreaterThan(1))).check(Schema.isMinLength(1)),
  }),
);
const decodeNote = Schema.decodeUnknownOption(OwnerNote);
const encodeNote = Schema.encodeSync(OwnerNote);

interface ProfileUser {
  readonly profile: string;
  readonly pid: number;
  readonly parentPid: number;
  readonly startedByAgent: boolean;
}

// The integrated terminal names its chat too, but what runs there is the person's own.
const startedByAgent = (threadId: string | undefined, terminal: string | undefined) =>
  Boolean(threadId?.trim()) && terminal !== "concordia";

const profileIn = (commandLine: string) => PROFILE_NAME.exec(commandLine)?.[0];

const linuxProfileUsers = Effect.fn("AbandonedBrowserProfiles.linuxProfileUsers")(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const read = (file: string) =>
    fileSystem.readFileString(file).pipe(Effect.orElseSucceed(() => ""));
  const users: Array<ProfileUser> = [];
  for (const pid of yield* fileSystem.readDirectory("/proc")) {
    if (!/^\d+$/.test(pid)) continue;
    const commandLine = yield* read(`/proc/${pid}/cmdline`);
    const profile = profileIn(commandLine);
    if (profile === undefined || commandLine.includes("--type=")) continue;
    const environment = new Map(
      (yield* read(`/proc/${pid}/environ`)).split("\0").map((entry) => {
        const end = entry.indexOf("=");
        return [entry.slice(0, end), entry.slice(end + 1)] as const;
      }),
    );
    const stat = yield* read(`/proc/${pid}/stat`);
    users.push({
      profile,
      pid: Number(pid),
      parentPid: Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]),
      startedByAgent: startedByAgent(
        environment.get(AGENT_THREAD_ENV),
        environment.get("TERM_PROGRAM"),
      ),
    });
  }
  return users;
});

const windowsProfileUsers = Effect.fn("AbandonedBrowserProfiles.windowsProfileUsers")(function* () {
  const processRunner = yield* ProcessRunner.ProcessRunner;
  const environment = yield* HostProcess.Environment;
  // Without the native table this would start PowerShell again and again.
  const table = yield* readWindowsProcessTableNative();
  if (table === null) return [];
  const threads = yield* queryWindowsProcessEnvironments(
    processRunner,
    environment,
    table.flatMap(({ pid, name }) => (WINDOWS_BROWSER.test(name) ? [pid] : [])),
    AGENT_THREAD_ENV,
  );
  const browsers = [...(threads ?? [])].flatMap(([pid, { parentPid, value, commandLine }]) => {
    const profile = profileIn(commandLine);
    return profile === undefined || commandLine.includes("--type=")
      ? []
      : [{ profile, pid, parentPid, threadId: value ?? undefined }];
  });
  const terminals = yield* queryWindowsProcessEnvironments(
    processRunner,
    environment,
    browsers.map(({ pid }) => pid),
    "TERM_PROGRAM",
  );
  return browsers.map(({ threadId, ...browser }): ProfileUser => {
    const terminal = terminals?.get(browser.pid);
    return {
      ...browser,
      startedByAgent:
        terminal !== undefined && startedByAgent(threadId, terminal.value ?? undefined),
    };
  });
});

const macProfileUsers = Effect.fn("AbandonedBrowserProfiles.macProfileUsers")(function* () {
  const processRunner = yield* ProcessRunner.ProcessRunner;
  const { stdout } = yield* processRunner.run({
    command: "ps",
    args: ["-E", "-ww", "-x", "-o", "pid=,ppid=,command="],
    timeout: "5 seconds",
    maxOutputBytes: 16 * 1024 * 1024,
  });
  return stdout.split("\n").flatMap((line): ReadonlyArray<ProfileUser> => {
    const [, pid, parentPid, command = ""] = /^\s*(\d+)\s+(\d+)\s(.*)$/.exec(line) ?? [];
    const profile = profileIn(command);
    if (profile === undefined || command.includes("--type=")) return [];
    const variable = (name: string) => new RegExp(`\\s${name}=(\\S+)`).exec(command)?.[1];
    return [
      {
        profile,
        pid: Number(pid),
        parentPid: Number(parentPid),
        startedByAgent: startedByAgent(variable(AGENT_THREAD_ENV), variable("TERM_PROGRAM")),
      },
    ];
  });
});

const profileUsers = Effect.gen(function* () {
  const platform = yield* HostProcess.Platform;
  if (platform === "linux") return yield* linuxProfileUsers();
  if (platform === "win32") return yield* windowsProfileUsers();
  return platform === "darwin" ? yield* macProfileUsers() : [];
});

const signalSaysGone = (pid: number) => {
  try {
    process.kill(pid, 0);
    return false;
  } catch (cause) {
    return (cause as NodeJS.ErrnoException).code === "ESRCH";
  }
};

const isGone = Effect.fnUntraced(function* (pid: number) {
  if ((yield* HostProcess.Platform) !== "linux") return signalSaysGone(pid);
  // A killed process stays listed as a zombie until its parent collects it.
  const fileSystem = yield* FileSystem.FileSystem;
  return yield* fileSystem.readFileString(`/proc/${pid}/stat`).pipe(
    Effect.map((stat) => stat[stat.lastIndexOf(")") + 2] === "Z"),
    Effect.catch((error) => Effect.succeed(error.reason._tag === "NotFound")),
  );
});

/**
 * Playwright deletes a browser's temporary profile when its own program ends, so a killed command
 * leaves it behind. Nothing in the folder tells whose it is. While the browser runs, its
 * environment does, so a chat's profile gets a note then, and only a folder with a note is deleted.
 */
export const makeSweep = Effect.fn("AbandonedBrowserProfiles.makeSweep")(function* (
  directory: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const hostname = yield* HostProcess.Hostname;
  const userId = yield* HostProcess.UserId;
  /** How often a folder without a note was looked up. Its browser may start after the first look. */
  const lookups = new Map<string, number>();
  let sweeps = 0;

  return Effect.gen(function* () {
    const profiles = (yield* fileSystem.readDirectoryEntries(directory)).flatMap(({ name, type }) =>
      type === "Directory" && PROFILE_FOLDER.test(name) ? [name] : [],
    );
    for (const known of lookups.keys()) if (!profiles.includes(known)) lookups.delete(known);

    const rereads = sweeps++ % SWEEPS_BETWEEN_REREADS === 0;
    const unknown: Array<string> = [];
    for (const profile of profiles) {
      const lookedUp = (lookups.get(profile) ?? 0) >= MAX_LOOKUPS;
      // Temporary folders keep hundreds of old profiles, and nothing here will note them any more.
      if (lookedUp && !rereads) continue;
      const folder = path.join(directory, profile);
      const raw = yield* fileSystem
        .readFileString(path.join(folder, NOTE_FILE))
        .pipe(Effect.option);
      if (Option.isNone(raw)) {
        if (!lookedUp) unknown.push(profile);
        continue;
      }
      const note = decodeNote(raw.value);
      // Another computer or container that shares this folder counts its processes on its own.
      if (Option.isNone(note) || note.value.hostname !== hostname) continue;
      const info = yield* fileSystem.stat(folder);
      if (userId !== undefined && Option.getOrUndefined(info.uid) !== userId) continue;
      const gone = yield* Effect.forEach(note.value.pids, isGone);
      if (gone.every(Boolean)) {
        yield* fileSystem.remove(folder, { recursive: true, force: true }).pipe(Effect.ignore);
      }
    }
    if (unknown.length === 0) return;

    const users = yield* profileUsers;
    for (const profile of unknown) {
      lookups.set(profile, (lookups.get(profile) ?? 0) + 1);
      const user = users.find((candidate) => candidate.profile === profile);
      if (!user?.startedByAgent) continue;
      // An orphan's parent is PID 1: the program that started this browser is already gone.
      const pids = [user.pid, user.parentPid].filter((pid) => pid > 1);
      const note = encodeNote({ hostname, pids });
      yield* fileSystem
        .writeFileString(path.join(directory, profile, NOTE_FILE), note)
        .pipe(Effect.ignore);
    }
  }).pipe(Effect.withSpan("AbandonedBrowserProfiles.sweep"));
});

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const sweep = yield* makeSweep(NodeOS.tmpdir());
    yield* forkParked(
      sweep.pipe(
        Effect.catchCause((cause) =>
          Effect.logDebug("Could not look for abandoned browser profiles", { cause }),
        ),
        Effect.repeat(Schedule.spaced(SWEEP_INTERVAL)),
      ),
    );
  }),
);
