import { safeDecodeURIComponent } from "@concordia/shared/markdownLinks";
import { isNetworkPath } from "@concordia/shared/path";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { makeIsServerInternalPath } from "../auth/serverInternalPaths.ts";
import { openMediaFile } from "./MediaFile.ts";

class CallerFileError extends Schema.TaggedError<CallerFileError>()("CallerFileError", {
  path: Schema.String,
  missing: Schema.Boolean,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return `${this.path} ${this.missing ? "does not exist" : "cannot be read"}.`;
  }
}

// Inside a JS string literal a Windows path's backslashes are escaped.
const filePathFor = (reference: string) => {
  const local = /^file:\/\/\/[a-z]:[\\/]/i.test(reference)
    ? reference.slice("file:///".length)
    : /^file:\/\/\/(?![\\/])/i.test(reference)
      ? reference.slice("file://".length)
      : reference;
  return /^[a-z]:/i.test(local) ? local.replaceAll("\\\\", "\\") : local;
};

// Try the literal path first so raw filesystem strings keep working, then percent-decode URL paths.
export const filePathCandidatesFor = (reference: string) => {
  const literal = filePathFor(reference);
  if (/^file:/i.test(literal)) return [];
  const decoded = safeDecodeURIComponent(literal);
  return [literal, ...(decoded !== literal ? [decoded] : [])].filter(
    (candidate) => !candidate.includes("\0") && !isNetworkPath(candidate),
  );
};

/** Opens a file an agent named by absolute path, for a tool that shows it to the user. */
export const makeOpenCallerFile = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const isServerInternalPath = yield* makeIsServerInternalPath;

  return Effect.fn("CallerFile.open")(function* (filePath: string) {
    const unreadable = (cause?: unknown) =>
      new CallerFileError({ path: filePath, missing: false, ...(cause ? { cause } : {}) });
    const [primary, fallback] = filePathCandidatesFor(filePath).filter((candidate) =>
      path.isAbsolute(candidate),
    );
    if (primary === undefined) return yield* unreadable();
    // Callers check the resolved name, so a renamed symlink cannot reach another kind of file.
    const realPath = yield* fileSystem.realPath(primary).pipe(
      Effect.catchIf(
        (cause) =>
          fallback !== undefined &&
          (cause.reason._tag === "NotFound" ||
            (cause.reason._tag === "Unknown" &&
              Predicate.hasProperty(cause.reason.cause, "code") &&
              cause.reason.cause.code === "ENAMETOOLONG")),
        () => fileSystem.realPath(fallback!),
      ),
      Effect.mapError(
        (cause) =>
          new CallerFileError({
            path: filePath,
            missing: cause.reason._tag === "NotFound",
            cause,
          }),
      ),
    );
    if (yield* isServerInternalPath(realPath)) return yield* unreadable();
    // Open without following links and recheck the path, so a link or FIFO swapped in is refused.
    const file = yield* openMediaFile(realPath).pipe(Effect.mapError(unreadable));
    // Unlike client reads, the caller may be sandboxed: a second hard link could give any
    // file a showable name.
    if (file === null || file.info.nlink !== 1n) return yield* unreadable();
    /** One read may return fewer bytes, so this fills up to `length`; the file may end sooner. */
    const read = (length: number, position = 0) =>
      Effect.tryPromise({
        try: async () => {
          const buffer = Buffer.alloc(length);
          let filled = 0;
          while (filled < length) {
            const { bytesRead } = await file.handle.read(
              buffer,
              filled,
              length - filled,
              position + filled,
            );
            if (bytesRead === 0) break;
            filled += bytesRead;
          }
          return buffer.subarray(0, filled);
        },
        catch: unreadable,
      });
    return { realPath, info: file.info, read };
  });
});
