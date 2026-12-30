import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as ElectronShell from "../electron/ElectronShell.ts";

/** Electron names the shortcut it makes for notifications after its own executable. */
const ELECTRON_SHORTCUT_NAME = "Electron";

const samePath = (left: string, right: string) => left.toLowerCase() === right.toLowerCase();

/**
 * Gives an unpackaged Windows build its name and icon in the taskbar. Windows takes both from a
 * Start menu shortcut with the app's AppUserModelID, and the one Electron makes has no icon.
 * A shortcut with another ID or target belongs to something else and stays as it is.
 */
export const ensureStartMenuShortcut = Effect.fn("desktop.ensureStartMenuShortcut")(
  function* (app: {
    readonly appDataDirectory: string;
    readonly appUserModelId: string;
    readonly executablePath: string;
    readonly iconPath: string;
    readonly name: string;
  }) {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const shell = yield* ElectronShell.ElectronShell;
    const programs = path.join(
      app.appDataDirectory,
      "Microsoft",
      "Windows",
      "Start Menu",
      "Programs",
    );
    const read = Effect.fnUntraced(function* (name: string) {
      const file = path.join(programs, `${name}.lnk`);
      if (!(yield* fileSystem.exists(file))) return { file, state: "missing" as const };
      const link = Option.getOrUndefined(yield* shell.readShortcutLink(file));
      const own =
        link?.appUserModelId === app.appUserModelId && samePath(link.target, app.executablePath);
      return own ? { file, state: "own" as const, link } : { file, state: "foreign" as const };
    });

    const named = yield* read(app.name);
    if (named.state === "foreign") return;
    if (named.state === "missing" || !samePath(named.link.icon ?? "", app.iconPath)) {
      const written = yield* shell.writeShortcutLink(
        named.file,
        named.state === "missing" ? "create" : "update",
        {
          target: app.executablePath,
          appUserModelId: app.appUserModelId,
          description: app.name,
          icon: app.iconPath,
          iconIndex: 0,
        },
      );
      if (!written) {
        yield* Effect.logWarning("could not write the Start menu shortcut");
        return;
      }
    }

    const electrons = yield* read(ELECTRON_SHORTCUT_NAME);
    if (electrons.state === "own") yield* fileSystem.remove(electrons.file, { force: true });
  },
  Effect.ignore({ log: true }),
);
