import { DEFAULT_TEXT_GENERATION_MODEL } from "@concordia/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { CONCORDIA_HOME } from "../e2e.config.ts";
import { runPromise } from "./concordia.ts";

const SettingsJson = Schema.fromJsonString(
  Schema.StructWithRest(
    Schema.Struct({ providerInstances: Schema.Record(Schema.String, Schema.Unknown) }),
    [Schema.Record(Schema.String, Schema.Unknown)],
  ),
);
const decodeSettings = Schema.decodeEffect(SettingsJson);
const encodeSettings = Schema.encodeEffect(SettingsJson);

/** Runs `body` with Codex chosen to write the titles, as a command that fails with `message`. */
export async function withFailingTitleModel(message: string, body: () => Promise<void>) {
  const { fakeCodex, settingsPath, originalSettings } = await runPromise(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const fakeCodex = path.join(CONCORDIA_HOME, "bin/fake-codex");
      const settingsPath = path.join(CONCORDIA_HOME, "userdata/settings.json");
      const originalSettings = yield* fs.readFileString(settingsPath);
      const settings = yield* decodeSettings(originalSettings);
      const codex = { driver: "codex", enabled: true, config: { binaryPath: fakeCodex } };
      // The server lists the MCP servers first, to turn them off for the title.
      yield* fs.writeFileString(
        fakeCodex,
        `#!/bin/sh
case "$*" in *"mcp list"*) echo "[]"; exit 0;; esac
printf '%s\\n' '${message}' >&2
exit 1
`,
      );
      yield* fs.chmod(fakeCodex, 0o755);
      yield* fs.writeFileString(
        settingsPath,
        yield* encodeSettings({
          ...settings,
          providerInstances: { ...settings.providerInstances, codex },
          textGenerationModelSelection: {
            instanceId: "codex",
            model: DEFAULT_TEXT_GENERATION_MODEL,
          },
        }),
      );
      return { fakeCodex, settingsPath, originalSettings };
    }),
  );
  try {
    await body();
  } finally {
    await runPromise(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        yield* fs.writeFileString(settingsPath, originalSettings);
        yield* fs.remove(fakeCodex, { force: true });
      }),
    );
  }
}
