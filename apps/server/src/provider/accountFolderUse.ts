import * as HostProcess from "@concordia/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { readWindowsProcessNamesNative } from "../process/windowsProcessNames.ts";
import * as ProcessRunner from "../processRunner.ts";

const CLAUDE_PROCESS = /^(?:claude|node|bun|MainThread)/i;

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (cause) {
    // Another user's process: it is there, only not ours to signal.
    return (cause as NodeJS.ErrnoException).code === "EPERM";
  }
};

const processName = Effect.fn("accountFolderUse.processName")(function* (pid: number) {
  const platform = yield* HostProcess.Platform;
  if (platform === "win32") return (yield* readWindowsProcessNamesNative([pid])).get(pid);
  if (platform === "linux") {
    const fileSystem = yield* FileSystem.FileSystem;
    return yield* fileSystem
      .readFileString(`/proc/${pid}/comm`)
      .pipe(Effect.orElseSucceed(() => undefined));
  }
  const runner = yield* ProcessRunner.ProcessRunner;
  return yield* runner
    .run({ command: "ps", args: ["-p", String(pid), "-o", "ucomm="], timeout: "5 seconds" })
    .pipe(
      Effect.map(({ stdout }) => stdout.trim() || undefined),
      Effect.orElseSucceed(() => undefined),
    );
});

/**
 * Claude Code keeps no file open between turns, but a running one leaves `sessions/<pid>.json` in
 * its folder. A crashed one leaves it too, so the process must still be there and look like Claude.
 */
const hasRunningClaude = Effect.fn("accountFolderUse.hasRunningClaude")(function* (folder: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const names = yield* fileSystem
    .readDirectory(path.join(folder, "sessions"))
    .pipe(Effect.orElseSucceed(() => []));
  for (const name of names) {
    const pid = Number(/^(\d+)\.json$/.exec(name)?.[1]);
    if (!Number.isSafeInteger(pid) || pid <= 0 || !isAlive(pid)) continue;
    const program = yield* processName(pid);
    if (program === undefined || CLAUDE_PROCESS.test(program)) return true;
  }
  return false;
});

const isInside = (folder: string) => (open: string) =>
  open === folder || open.startsWith(`${folder}/`);

/** Files and working directories that running processes hold, by name only. */
const openPaths = Effect.fn("accountFolderUse.openPaths")(function* () {
  if ((yield* HostProcess.Platform) === "darwin") {
    const runner = yield* ProcessRunner.ProcessRunner;
    const { stdout } = yield* runner.run({
      command: "lsof",
      args: ["-nP", "-w", "-F", "n"],
      timeout: "20 seconds",
      maxOutputBytes: 64 * 1024 * 1024,
    });
    return stdout
      .split("\n")
      .filter((line) => line.startsWith("n/"))
      .map((line) => line.slice(1));
  }
  const fileSystem = yield* FileSystem.FileSystem;
  // Other users' processes cannot be read. They have no business in this user's folders.
  const link = (file: string) =>
    fileSystem.readLink(file).pipe(Effect.orElseSucceed(() => undefined));
  const open: string[] = [];
  for (const pid of yield* fileSystem.readDirectory("/proc")) {
    if (!/^\d+$/.test(pid)) continue;
    const descriptors = yield* fileSystem
      .readDirectory(`/proc/${pid}/fd`)
      .pipe(Effect.orElseSucceed(() => []));
    const files = [`/proc/${pid}/cwd`, ...descriptors.map((fd) => `/proc/${pid}/fd/${fd}`)];
    for (const file of files) {
      const target = yield* link(file);
      if (target !== undefined) open.push(target);
    }
  }
  return open;
});

/**
 * Whether a program works in `folder`, a real path without links. Undefined when that cannot be
 * told, which must count as yes. Windows has no list to read: there an open file makes the move to
 * the recycle bin itself fail, and nothing is moved.
 */
export const isAccountFolderInUse = Effect.fn("accountFolderUse.isAccountFolderInUse")(function* (
  folder: string,
) {
  if (yield* hasRunningClaude(folder)) return true;
  if ((yield* HostProcess.Platform) === "win32") return false;
  const open = yield* openPaths().pipe(Effect.orElseSucceed(() => []));
  // This very server holds files open, so an empty list means the look itself failed.
  return open.length === 0 ? undefined : open.some(isInside(folder));
});
