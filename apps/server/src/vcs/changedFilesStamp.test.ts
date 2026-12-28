import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { stampChangedFiles } from "./changedFilesStamp.ts";

it.layer(NodeServices.layer)("stampChangedFiles", (it) => {
  it.effect("changes with a file in an untracked folder and with attributes above one", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fileSystem.makeTempDirectoryScoped({ prefix: "changed-files-" });
      const write = (file: string, contents: string) =>
        Effect.andThen(
          fileSystem.makeDirectory(path.dirname(path.join(root, file)), { recursive: true }),
          fileSystem.writeFileString(path.join(root, file), contents),
        );
      const stamp = (now = 0) =>
        Effect.promise(() => stampChangedFiles(root, ["src/a.ts", "new/", "gone.ts"], now));
      yield* write("src/a.ts", "a\n");
      yield* write("new/deep/b.ts", "b\n");

      const first = yield* stamp();
      assert.strictEqual((yield* stamp())?.stamp, first?.stamp);
      const seen = new Set([first?.stamp]);
      for (const [file, contents] of [
        ["new/deep/b.ts", "b\nb\n"],
        ["new/deep/c.ts", ""],
        ["src/.gitattributes", "*.ts -diff\n"],
        ["gone.ts", "back\n"],
      ] as const) {
        yield* write(file, contents);
        seen.add((yield* stamp())?.stamp);
      }
      assert.strictEqual(seen.size, 5);
      // Written just now, so an equal stamp would not yet prove an equal file.
      assert.isFalse((yield* stamp())?.settled);
      assert.isTrue((yield* stamp(Number.MAX_SAFE_INTEGER))?.settled);
    }),
  );
});
