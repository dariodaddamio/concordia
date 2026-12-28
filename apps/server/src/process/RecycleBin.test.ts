import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@concordia/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ProcessRunner from "../processRunner.ts";
import * as RecycleBin from "./RecycleBin.ts";

const platform = HostProcess.Platform.defaultValue();

/** A made-up account folder, and the bin of the computer this runs on. */
const setUp = Effect.fn(function* (trash?: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fileSystem.realPath(
    yield* fileSystem.makeTempDirectoryScoped({ prefix: "concordia-recycle-" }),
  );
  const folder = path.join(root, "homes", ".codex 2 'ü%");
  yield* fileSystem.makeDirectory(path.join(folder, "sessions"), { recursive: true });
  yield* fileSystem.writeFileString(path.join(folder, "sessions", "chat.jsonl"), "made up");
  yield* fileSystem.writeFileString(path.join(folder, "config.toml"), "");
  const data = trash ?? path.join(root, "data");
  const bin = yield* Effect.service(RecycleBin.RecycleBin).pipe(
    Effect.provide(
      RecycleBin.layer.pipe(
        Layer.provide(ProcessRunner.layer),
        Layer.provide(
          Layer.succeed(HostProcess.Environment, {
            ...HostProcess.Environment.defaultValue(),
            XDG_DATA_HOME: data,
          }),
        ),
      ),
    ),
  );
  const isWhole = Effect.all([
    fileSystem.exists(path.join(folder, "sessions", "chat.jsonl")),
    fileSystem.exists(path.join(folder, "config.toml")),
  ]).pipe(Effect.map((there) => there.every(Boolean)));
  return { fileSystem, path, folder, data, bin, isWhole };
});

describe("RecycleBin", () => {
  it.live("moves a folder away in one piece", () =>
    Effect.gen(function* () {
      const { bin, fileSystem, folder } = yield* setUp();
      yield* bin.moveFolder(folder);
      assert.isFalse(yield* fileSystem.exists(folder));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live.skipIf(platform !== "win32")("moves nothing while a file in the folder is open", () =>
    Effect.gen(function* () {
      const { bin, fileSystem, folder, isWhole, path } = yield* setUp();
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* fileSystem.open(path.join(folder, "sessions", "chat.jsonl"), { flag: "r" });
          const error = yield* Effect.flip(bin.moveFolder(folder));
          assert.strictEqual(error.reason, "inUse", String(error.cause));
          assert.isTrue(yield* isWhole);
        }),
      );
      yield* bin.moveFolder(folder);
      assert.isFalse(yield* fileSystem.exists(folder));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live.skipIf(platform !== "win32")("leaves a folder that Windows would delete for good", () =>
    Effect.gen(function* () {
      const { bin, fileSystem, folder, isWhole } = yield* setUp();
      // The same folder as a network place, which has no recycle bin.
      const share = folder.replace(/^([a-z]):/i, (_drive, letter) => `\\\\localhost\\${letter}$`);
      // Only an administrator can open that share.
      if (!(yield* fileSystem.exists(share).pipe(Effect.orElseSucceed(() => false)))) return;
      const error = yield* Effect.flip(bin.moveFolder(share));
      assert.strictEqual(error.reason, "unavailable", String(error.cause));
      assert.isTrue(yield* isWhole);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live.skipIf(platform !== "linux")("keeps the way back, also for two of the same name", () =>
    Effect.gen(function* () {
      const { bin, data, fileSystem, folder, path } = yield* setUp();
      yield* bin.moveFolder(folder);
      yield* fileSystem.makeDirectory(folder);
      yield* bin.moveFolder(folder);
      const trash = path.join(data, "Trash");
      const name = path.basename(folder);
      assert.sameMembers(yield* fileSystem.readDirectory(path.join(trash, "files")), [
        name,
        `${name}.2`,
      ]);
      assert.strictEqual(
        yield* fileSystem.readFileString(path.join(trash, "files", name, "sessions", "chat.jsonl")),
        "made up",
      );
      const note = yield* fileSystem.readFileString(path.join(trash, "info", `${name}.trashinfo`));
      const saved =
        /^\[Trash Info\]\nPath=(.+)\nDeletionDate=\d{4}(?:-\d\d){2}T\d\d(?::\d\d){2}\n$/;
      assert.strictEqual(decodeURIComponent(saved.exec(note)![1]!), folder);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live.skipIf(platform !== "linux")("leaves the folder when its drive has no bin", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      // Another drive, where a move would have to copy.
      const other = yield* fileSystem.makeTempDirectoryScoped({ directory: "/dev/shm" });
      const { bin, folder, isWhole, path } = yield* setUp(other);
      const error = yield* Effect.flip(bin.moveFolder(folder));
      assert.strictEqual(error.reason, "unavailable");
      assert.isTrue(yield* isWhole);
      assert.isEmpty(yield* fileSystem.readDirectory(path.join(other, "Trash", "info")));
      assert.isTrue(yield* fileSystem.exists(folder));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
