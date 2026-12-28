import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as VcsProjectConfig from "./VcsProjectConfig.ts";

it.layer(VcsProjectConfig.layer.pipe(Layer.provideMerge(NodeServices.layer)))(
  "VcsProjectConfig",
  (it) => {
    it.effect("reads a project's .t3code folder until it has a .concordia one", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const config = yield* VcsProjectConfig.VcsProjectConfig;
        const project = yield* fs.makeTempDirectoryScoped();
        const cwd = path.join(project, "src");
        const write = Effect.fn(function* (folder: string, contents: string) {
          yield* fs.makeDirectory(path.join(project, folder), { recursive: true });
          yield* fs.writeFileString(path.join(project, folder, "vcs.json"), contents);
        });
        yield* write(".t3code", '{"vcs":{"kind":"jj"}}');
        assert.equal(yield* config.resolveKind({ cwd }), "jj");
        yield* write(".concordia", '{"vcs":{"kind":"git"}}');
        assert.equal(yield* config.resolveKind({ cwd }), "git");
      }),
    );
  },
);
