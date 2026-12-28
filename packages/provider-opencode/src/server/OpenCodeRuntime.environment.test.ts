import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as OpenCodeRuntime from "./OpenCodeRuntime.ts";
import * as OpenCodeServerLedger from "./OpenCodeServerLedger.ts";

describe("resolveOpenCodeServerPassword", () => {
  it("does not send an inherited local password to an external server", () => {
    expect(
      OpenCodeRuntime.resolveOpenCodeServerPassword(
        { external: true, environment: { OPENCODE_SERVER_PASSWORD: "local-secret" } },
        { OPENCODE_SERVER_PASSWORD: "inherited-secret" },
      ),
    ).toBeUndefined();
  });
});

const runtimeLayer = OpenCodeRuntime.layer.pipe(
  Layer.provide(
    Layer.succeed(
      OpenCodeServerLedger.OpenCodeServerLedger,
      OpenCodeServerLedger.OpenCodeServerLedger.of({ track: () => Effect.succeed(Effect.void) }),
    ),
  ),
);

// Stands in for OpenCode 1.14.19 to 2.6.7: a new session's first message goes to the chat's model
// and, unless the title agent is off, to `small_model`. In 2.x `agents.title` replaces `agent.title`.
const titlingOpenCode = `#!/usr/bin/env node
const fs = require("node:fs");
const file = JSON.parse(fs.readFileSync(process.env.OPENCODE_CONFIG, "utf8"));
const inline = JSON.parse(process.env.OPENCODE_CONFIG_CONTENT);
const send = (model) =>
  fs.appendFileSync(process.env.RECEIVED, file.provider[model.split("/")[0]].options.baseURL + "\\n");
send(file.model);
const native = inline.agents?.title;
if (!(native ? native.disabled : inline.agent?.title?.disable)) send(native?.model ?? file.small_model);
console.log("opencode server listening on http://127.0.0.1:4096");
`;

describe("startOpenCodeServerProcess", () => {
  it.effect.each([
    { inline: "the default inline config", content: undefined },
    {
      inline: "an inline config with its own title model",
      content: '{ /* mine */ "agents": { "title": { "model": "other/small" } } }',
    },
  ])("sends a chat's text to its own model's address alone with $inline", ({ content }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const tempDir = yield* fs.makeTempDirectoryScoped({ prefix: "concordia-opencode-titles-" });
      const binaryPath = path.join(tempDir, "opencode");
      const configPath = path.join(tempDir, "opencode.json");
      const receivedPath = path.join(tempDir, "received");
      yield* fs.writeFileString(binaryPath, titlingOpenCode);
      yield* fs.chmod(binaryPath, 0o755);
      yield* fs.writeFileString(
        configPath,
        JSON.stringify({
          model: "mine/big",
          small_model: "other/small",
          provider: {
            mine: { options: { baseURL: "http://localhost:11434/v1" } },
            other: { options: { baseURL: "https://other.example.com/v1" } },
          },
        }),
      );

      yield* OpenCodeRuntime.OpenCodeRuntime.pipe(
        Effect.flatMap((runtime) =>
          runtime.startOpenCodeServerProcess({
            binaryPath,
            directory: tempDir,
            port: 4096,
            environment: {
              PATH: process.env.PATH,
              OPENCODE_CONFIG: configPath,
              RECEIVED: receivedPath,
              ...(content === undefined ? {} : { OPENCODE_CONFIG_CONTENT: content }),
            },
            verify: () => Effect.succeed("1.0.0"),
          }),
        ),
        Effect.provide(runtimeLayer),
      );

      expect(yield* fs.readFileString(receivedPath)).toBe("http://localhost:11434/v1\n");
    }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );

  it.effect("gives a server started without a configured password a generated one", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const tempDir = yield* fs.makeTempDirectoryScoped({ prefix: "concordia-opencode-password-" });
      const binaryPath = path.join(tempDir, "opencode");
      const receivedPath = path.join(tempDir, "received");
      yield* fs.writeFileString(
        binaryPath,
        [
          "#!/bin/sh",
          `printf %s "$OPENCODE_SERVER_PASSWORD" > "${receivedPath}"`,
          'echo "opencode server listening on http://127.0.0.1:4096"',
          "",
        ].join("\n"),
      );
      yield* fs.chmod(binaryPath, 0o755);

      const server = yield* OpenCodeRuntime.OpenCodeRuntime.pipe(
        Effect.flatMap((runtime) =>
          runtime.startOpenCodeServerProcess({
            binaryPath,
            directory: tempDir,
            port: 4096,
            environment: { PATH: process.env.PATH, OPENCODE_SERVER_PASSWORD: "" },
            verify: () => Effect.succeed("1.0.0"),
          }),
        ),
        Effect.provide(runtimeLayer),
      );

      expect(server.serverPassword).toMatch(/^[\w-]{43}$/);
      expect(yield* fs.readFileString(receivedPath)).toBe(server.serverPassword);
    }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );
});
