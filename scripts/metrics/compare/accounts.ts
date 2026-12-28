// Settings and folders for stand-in Codex accounts, the same for both apps.
// oxlint-disable effecttsgo/node-builtin-import -- plain files, written before an app starts.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { writeFakeCli } from "@concordia/provider-testing/fakeCli";

import { paths, type Settings, scriptedSettings } from "./app.ts";

const STAND_IN = NodePath.join(
  NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
  "codex.mjs",
);

export const ACCOUNTS = [
  { id: "codex", name: "Work", email: "work@example.invalid", used: 62, week: 41 },
  { id: "codex_second", name: "Personal", email: "personal@example.invalid", used: 18, week: 27 },
  { id: "codex_third", name: "Studio", email: "studio@example.invalid", used: 44, week: 73 },
] as const;

export const codexLog = (home: string) => paths(home).codexLog;

/** `patch` changes the first account: whether its next turn runs out, or how full its context is. */
export function accountSettings(
  home: string,
  patch: { runsOut?: boolean; tokens?: number } = {},
): Settings {
  const base = scriptedSettings(home);
  const instances = ACCOUNTS.map(({ id, name, email, used, week }, index) => {
    const folder = NodePath.join(home, "accounts", id);
    NodeFS.mkdirSync(folder, { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(folder, "account.json"),
      JSON.stringify({
        name,
        email,
        used,
        week,
        log: codexLog(home),
        ...(index === 0 ? patch : {}),
      }),
    );
    const binaryPath = writeFakeCli({
      directory: NodePath.join(paths(home).base, "bin"),
      name: "codex",
      source: `await import(${JSON.stringify(NodeURL.pathToFileURL(STAND_IN).href)});`,
    });
    return [
      id,
      {
        driver: "codex",
        displayName: name,
        enabled: true,
        config: { binaryPath, homePath: folder, setupMode: "existing" },
      },
    ] as const;
  });
  return {
    ...base,
    defaultModelSelection: { instanceId: "codex", model: "gpt-6-luna" },
    providerInstances: { ...base.providerInstances, ...Object.fromEntries(instances) },
    // Adding a second account in Concordia puts both in this order; T3 Code ignores the name.
    accountSwitchOrder: { codex: ACCOUNTS.map(({ id }) => id) },
  };
}
