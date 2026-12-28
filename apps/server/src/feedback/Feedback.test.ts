import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as HostProcess from "@concordia/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import * as TraceDiagnostics from "../diagnostics/TraceDiagnostics.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as SourceControlBuiltInDrivers from "../sourceControl/builtInDrivers.ts";
import * as Feedback from "./Feedback.ts";

const NOW = Date.parse("2026-12-26T12:00:00.000Z");
const secret = ["ghp", "_9fQ2xLr7TzVb4KmW8sHd3NcY6pJg1RtE5uAa"].join("");

const failedSpan = (name: string, minutesAgo: number, cause: string) =>
  JSON.stringify({
    name,
    traceId: "trace",
    spanId: name,
    durationMs: 1,
    startTimeUnixNano: String(BigInt(NOW - minutesAgo * 60_000) * 1_000_000n),
    endTimeUnixNano: String(BigInt(NOW - minutesAgo * 60_000) * 1_000_000n),
    exit: { _tag: "Failure", cause },
    attributes: { prompt: "a private message" },
    events: [],
  });

const layer = Feedback.layer.pipe(
  Layer.provideMerge(TraceDiagnostics.layer),
  Layer.provide(
    Layer.succeed(ProviderRegistry.ProviderRegistry, {
      getProviders: Effect.succeed([]),
    } as unknown as ProviderRegistry.ProviderRegistry["Service"]),
  ),
  Layer.provide(
    Layer.succeed(
      SourceControlBuiltInDrivers.SourceControlDrivers,
      SourceControlBuiltInDrivers.fromInstances([]),
    ),
  ),
  Layer.provide(Layer.succeed(HostProcess.HomeDirectory, "/srv/people/anna")),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "concordia-feedback-test-" })),
  Layer.provideMerge(NodeServices.layer),
);

it.effect("reports the errors of the last ten minutes without secrets or the home folder", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    const config = yield* ServerConfig.ServerConfig;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    yield* fs.makeDirectory(path.dirname(config.serverTracePath), { recursive: true });
    yield* fs.writeFileString(
      config.serverTracePath,
      [
        failedSpan("Old.failure", 30, "Error: long ago"),
        failedSpan(
          "Git.push",
          2,
          `Error: /srv/people/anna/work refused ${secret} of anna@mail.example.test`,
        ),
      ].join("\n"),
    );
    const { text } = yield* (yield* Feedback.Feedback).report;
    assert.include(text, "Git.push: Error: ~/work refused [REDACTED]");
    assert.notMatch(text, /Old\.failure|9fQ2xLr|anna|private message/);
  }).pipe(Effect.provide(layer)),
);
