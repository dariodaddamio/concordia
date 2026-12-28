import * as HostProcess from "@concordia/shared/HostProcess";
import { windowsSystem32Path } from "@concordia/shared/windowsSystem";
import * as Effect from "effect/Effect";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

/** Without this entry or a Start menu shortcut, Windows signs notifications with "Electron". */
export const registerNotificationSender = Effect.fn("desktop.registerNotificationSender")(
  function* (sender: {
    readonly appUserModelId: string;
    readonly name: string;
    readonly iconPath: string | null;
  }) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const reg = windowsSystem32Path(yield* HostProcess.Environment, "reg.exe");
    const key = `HKCU\\Software\\Classes\\AppUserModelId\\${sender.appUserModelId}`;
    const values = [
      ["DisplayName", sender.name],
      ...(sender.iconPath === null ? [] : [["IconUri", sender.iconPath] as const]),
    ] as const;
    for (const [name, value] of values) {
      const handle = yield* spawner.spawn(
        ChildProcess.make(reg, ["add", key, "/v", name, "/t", "REG_SZ", "/d", value, "/f"], {
          stdin: "ignore",
          stdout: "ignore",
          stderr: "ignore",
          windowsHide: true,
        }),
      );
      yield* handle.exitCode;
    }
  },
  Effect.scoped,
  Effect.timeout("5 seconds"),
  Effect.ignore({ log: true }),
);
