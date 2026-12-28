import * as HostProcess from "@concordia/shared/HostProcess";
import { windowsPowerShellPath } from "@concordia/shared/windowsSystem";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";

import * as ProcessRunner from "../processRunner.ts";
import { RECYCLE_PATH_VARIABLE, WINDOWS_RECYCLE_SCRIPT } from "./windowsRecycleScript.ts";

export class RecycleBinError extends Schema.TaggedError<RecycleBinError>()("RecycleBinError", {
  /** `unavailable`: the folder would be deleted for good, or not moved at all. */
  reason: Schema.Literals(["unavailable", "inUse", "failed"]),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return `Could not move a folder to the recycle bin (${this.reason}).`;
  }
}

/** Moves a folder to where the person can get it back. Never deletes, and never copies. */
export class RecycleBin extends Context.Service<
  RecycleBin,
  { readonly moveFolder: (folder: string) => Effect.Effect<void, RecycleBinError> }
>()("concordia/process/RecycleBin") {}

// NSFileManager needs no permission to control the Finder, unlike a script for the Finder itself.
const MACOS_SCRIPT = `ObjC.import("Foundation");
function run(argv) {
  const url = $.NSURL.fileURLWithPath(argv[0]);
  const moved = $.NSFileManager.defaultManager.trashItemAtURLResultingItemURLError(url, null, null);
  return moved ? "recycled" : "no-recycle-bin";
}`;

const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const runner = yield* ProcessRunner.ProcessRunner;
  const platform = yield* HostProcess.Platform;
  const environment = yield* HostProcess.Environment;
  const home = yield* HostProcess.HomeDirectory;

  const readAnswer = (answer: string, cause?: unknown) => {
    switch (answer.trim()) {
      case "recycled":
        return Effect.void;
      case "no-recycle-bin":
        return new RecycleBinError({ reason: "unavailable" });
      case "in-use":
        return new RecycleBinError({ reason: "inUse" });
      default:
        return new RecycleBinError({ reason: "failed", cause: cause ?? answer.trim() });
    }
  };

  const onWindows = Effect.fn("RecycleBin.onWindows")(function* (folder: string) {
    const script = Base64.encode(Buffer.from(WINDOWS_RECYCLE_SCRIPT, "utf16le"));
    const result = yield* runner.run({
      command: windowsPowerShellPath(environment),
      args: ["-NoProfile", "-NonInteractive", "-STA", "-EncodedCommand", script],
      env: { [RECYCLE_PATH_VARIABLE]: folder },
      timeout: "2 minutes",
    });
    yield* readAnswer(result.stdout, result.stderr);
  });

  const onMac = Effect.fn("RecycleBin.onMac")(function* (folder: string) {
    const result = yield* runner.run({
      command: "/usr/bin/osascript",
      args: ["-l", "JavaScript", "-e", MACOS_SCRIPT, folder],
      timeout: "1 minute",
    });
    yield* readAnswer(result.stdout, result.stderr);
  });

  /** https://specifications.freedesktop.org/trash-spec: the home trash, on the same drive only. */
  const onLinux = Effect.fn("RecycleBin.onLinux")(function* (folder: string) {
    const configured = environment.XDG_DATA_HOME ?? "";
    const data = path.isAbsolute(configured) ? configured : path.join(home, ".local", "share");
    const trash = path.join(data, "Trash");
    for (const part of ["files", "info"]) {
      yield* fileSystem.makeDirectory(path.join(trash, part), { recursive: true, mode: 0o700 });
    }
    const parts = DateTime.toParts(DateTime.setZone(yield* DateTime.now, DateTime.zoneMakeLocal()));
    const two = (value: number) => String(value).padStart(2, "0");
    const date = `${parts.year}-${two(parts.month)}-${two(parts.day)}`;
    const time = `${two(parts.hour)}:${two(parts.minute)}:${two(parts.second)}`;
    const original = folder.split("/").map(encodeURIComponent).join("/");
    const claim = Effect.fnUntraced(function* (name: string) {
      const info = path.join(trash, "info", `${name}.trashinfo`);
      const target = path.join(trash, "files", name);
      if (yield* fileSystem.exists(target)) return Option.none<{ info: string; target: string }>();
      // Creating the note first, and only if it is new, reserves the name.
      return yield* fileSystem
        .writeFileString(info, `[Trash Info]\nPath=${original}\nDeletionDate=${date}T${time}\n`, {
          flag: "wx",
          mode: 0o600,
        })
        .pipe(
          Effect.as(Option.some({ info, target })),
          Effect.catchReason("PlatformError", "AlreadyExists", () => Effect.succeedNone),
        );
    });
    for (let number = 1; number <= 1000; number += 1) {
      const base = path.basename(folder);
      const place = yield* claim(number === 1 ? base : `${base}.${number}`);
      if (Option.isNone(place)) continue;
      // A rename is all or nothing. It fails on another drive, where only a copy would do.
      return yield* fileSystem
        .rename(folder, place.value.target)
        .pipe(Effect.onError(() => fileSystem.remove(place.value.info).pipe(Effect.ignore)));
    }
    return yield* new RecycleBinError({ reason: "failed" });
  });

  return RecycleBin.of({
    // Uninterruptible, so a closed window never leaves the outcome open.
    moveFolder: Effect.fn("RecycleBin.moveFolder")(function* (folder) {
      const move: Effect.Effect<
        void,
        RecycleBinError | PlatformError.PlatformError | ProcessRunner.ProcessRunError
      > =
        platform === "win32"
          ? onWindows(folder)
          : platform === "darwin"
            ? onMac(folder)
            : onLinux(folder);
      yield* move.pipe(
        Effect.mapError((cause) => {
          if (cause._tag === "RecycleBinError") return cause;
          const reason =
            cause._tag === "PlatformError" || cause._tag === "ProcessSpawnError"
              ? "unavailable"
              : "failed";
          return new RecycleBinError({ reason, cause });
        }),
      );
      if (yield* fileSystem.exists(folder).pipe(Effect.orElseSucceed(() => false))) {
        return yield* new RecycleBinError({ reason: "failed" });
      }
    }, Effect.uninterruptible),
  });
});

export const layer = Layer.effect(RecycleBin, make);
