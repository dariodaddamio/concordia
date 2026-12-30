import * as NodePath from "@effect/platform-node/NodePath";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Electron from "electron";

import * as ElectronShell from "../electron/ElectronShell.ts";
import { ensureStartMenuShortcut } from "./windowsStartMenuShortcut.ts";

const PROGRAMS = String.raw`C:\Users\sam\AppData\Roaming\Microsoft\Windows\Start Menu\Programs`;
const app = {
  appDataDirectory: String.raw`C:\Users\sam\AppData\Roaming`,
  appUserModelId: "app.dev",
  executablePath: String.raw`C:\repo\electron.exe`,
  iconPath: String.raw`C:\repo\dev.ico`,
  name: "Concordia (Dev)",
};
const electrons = { target: app.executablePath, appUserModelId: app.appUserModelId };
const ours = { ...electrons, description: app.name, icon: app.iconPath, iconIndex: 0 };

type Shortcuts = Record<string, Electron.ShortcutDetails | "unreadable">;

/** What the Start menu holds afterwards. */
const run = Effect.fnUntraced(function* (before: Shortcuts, writes = true) {
  const files = new Map<string, Shortcuts[string]>(
    Object.entries(before).map(([name, link]) => [`${PROGRAMS}\\${name}.lnk`, link]),
  );
  yield* ensureStartMenuShortcut(app).pipe(
    Effect.provide(
      Layer.mergeAll(
        NodePath.layerWin32,
        FileSystem.layerNoop({
          exists: (path) => Effect.succeed(files.has(path)),
          remove: (path) => Effect.sync(() => void files.delete(path)),
        }),
        Layer.succeed(ElectronShell.ElectronShell, {
          openExternal: () => Effect.die("opens nothing"),
          openSystemSettings: () => Effect.die("opens nothing"),
          copyText: () => Effect.die("copies nothing"),
          showItemInFolder: () => Effect.die("shows nothing"),
          readShortcutLink: (path) =>
            Effect.sync(() => {
              const link = files.get(path);
              return link === undefined || link === "unreadable"
                ? Option.none()
                : Option.some(link);
            }),
          writeShortcutLink: (path, operation, details) =>
            Effect.sync(() => {
              if (!writes) return false;
              const old = files.get(path);
              files.set(path, {
                ...(operation === "update" && typeof old === "object" ? old : {}),
                ...details,
              });
              return true;
            }),
        } satisfies ElectronShell.ElectronShell["Service"]),
      ),
    ),
  );
  return Object.fromEntries(
    [...files].map(([path, link]) => [path.slice(PROGRAMS.length + 1, -".lnk".length), link]),
  );
});

describe("ensureStartMenuShortcut", () => {
  const otherId = { ...electrons, appUserModelId: "another.app" };
  const otherTarget = { ...electrons, target: String.raw`C:\another\electron.exe` };

  it.effect.each<{ name: string; before: Shortcuts; after: Shortcuts }>([
    { name: "makes the shortcut", before: {}, after: { [app.name]: ours } },
    {
      name: "takes the place of Electron's own",
      before: { Electron: electrons },
      after: { [app.name]: ours },
    },
    {
      name: "adds the icon and keeps the rest",
      before: { [app.name]: { ...electrons, args: "--kept" } },
      after: { [app.name]: { ...ours, args: "--kept" } },
    },
    {
      name: "leaves Electron's shortcut of another app",
      before: { Electron: otherId },
      after: { Electron: otherId, [app.name]: ours },
    },
    {
      name: "leaves Electron's shortcut of another copy",
      before: { Electron: otherTarget },
      after: { Electron: otherTarget, [app.name]: ours },
    },
    ...[otherId, otherTarget, "unreadable" as const].map((foreign) => ({
      name: "leaves a shortcut that has the name but is not ours",
      before: { [app.name]: foreign, Electron: electrons },
      after: { [app.name]: foreign, Electron: electrons },
    })),
  ])("$name", ({ before, after }) =>
    Effect.map(run(before), (result) => assert.deepEqual(result, after)),
  );

  it.effect("keeps Electron's shortcut when its own could not be written", () =>
    Effect.map(run({ Electron: electrons }, false), (result) =>
      assert.deepEqual(result, { Electron: electrons }),
    ),
  );
});
