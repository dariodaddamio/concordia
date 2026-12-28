import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as TriageService from "./TriageService.ts";

it.effect("prepares a local triage session with the requesting client", () =>
  Effect.gen(function* () {
    const triage = yield* TriageService.TriageService;
    const config = yield* ServerConfig.ServerConfig;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { prompt } = yield* triage.prepare({ client: { label: "Concordia desktop" } });
    assert.include(prompt, "triage-playbook.md");
    const sessions = path.join(config.stateDir, "triage");
    const [session] = yield* fs.readDirectory(sessions);
    assert.isString(session);
    assert.include(
      yield* fs.readFileString(path.join(sessions, session!, "context.md")),
      "Concordia desktop",
    );
  }).pipe(
    Effect.provide(
      TriageService.layer.pipe(
        Layer.provideMerge(
          ServerConfig.layerTest(process.cwd(), { prefix: "concordia-triage-test-" }),
        ),
        Layer.provideMerge(NodeServices.layer),
      ),
    ),
  ),
);
