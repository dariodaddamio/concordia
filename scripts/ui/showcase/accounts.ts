// The accounts of the `showcase` state: Claude and Codex as the app knows them, with stand-in
// programs behind them.
import { writeFakeCli } from "@concordia/provider-testing/fakeCli";
import * as HostProcess from "@concordia/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import {
  SHOWCASE_ACCOUNTS,
  type ShowcaseAccount,
  type ShowcaseChat,
  showcaseCloud,
} from "./chats.ts";

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/** Where the stand-ins read their chats and leave what they do, such as `<pid>.activity`. */
export const showcaseHome = (home: string) =>
  Effect.map(Path.Path, (path) => path.join(home, "showcase"));

/** The settings that name the accounts, in place of the ones a new install has. */
export const showcaseSettings = Effect.fn("uiShowcase.settings")(function* (
  home: string,
  chats: ReadonlyArray<ShowcaseChat>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const folder = yield* showcaseHome(home);
  const now = yield* DateTime.now;
  const platform = yield* HostProcess.Platform;
  yield* fs.makeDirectory(folder, { recursive: true });
  yield* fs.writeFileString(
    path.join(folder, "chats.json"),
    encodeJson({ accounts: SHOWCASE_ACCOUNTS, chats }),
  );
  const names = Object.keys(SHOWCASE_ACCOUNTS) as ReadonlyArray<ShowcaseAccount>;
  const instances = yield* Effect.forEach(names, (name) =>
    Effect.gen(function* () {
      const { driver, displayName } = SHOWCASE_ACCOUNTS[name];
      const program = driver === "codex" ? "codex" : "claude";
      const homePath = path.join(folder, name);
      yield* fs.makeDirectory(homePath);
      yield* fs.writeFileString(
        path.join(folder, `${name}.cloud.json`),
        encodeJson(showcaseCloud(name, now)),
      );
      const standIn = yield* path.toFileUrl(path.join(import.meta.dirname, `${program}.mjs`));
      const directory = path.join(homePath, "bin");
      const launcher = writeFakeCli({
        directory,
        name: program,
        env: { SHOWCASE_HOME: folder, SHOWCASE_ACCOUNT: name },
        source: `await import(${encodeJson(standIn.href)});`,
      });
      // The Agent SDK starts the program without a shell, which cannot run a .cmd file. It starts a
      // script path with Node itself.
      const binaryPath =
        platform === "win32" && driver === "claudeAgent"
          ? path.join(directory, `${program}-stub.mjs`)
          : launcher;
      const config = {
        binaryPath,
        homePath,
        ...(driver === "codex" ? { setupMode: "existing" } : {}),
      };
      return [
        name,
        { driver, displayName, enabled: true, usageAccess: "allowed", config },
      ] as const;
    }),
  );
  return {
    defaultModelSelection: { instanceId: "claudeWork", model: "claude-opus-5-6" },
    providerInstances: Object.fromEntries(instances),
    accountSwitchOrder: { claudeAgent: ["claudePersonal", "claudeWork"], codex: ["codex"] },
  };
});
