import * as Electron from "electron";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as HostProcess from "@concordia/shared/HostProcess";

import * as ElectronApp from "../../electron/ElectronApp.ts";
import { duringMainActivity } from "../../telemetry/MainActivity.ts";
import * as DesktopIpc from "../DesktopIpc.ts";
import { SET_NOTIFICATION_BADGE_CHANNEL } from "../channels.ts";

const NotificationBadge = Schema.Struct({
  count: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2_147_483_647 })),
  image: Schema.NullOr(
    Schema.String.check(
      Schema.isMaxLength(16_384),
      Schema.isPattern(/^data:image\/png;base64,[a-z0-9+/]+={0,2}$/i),
    ),
  ),
  label: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
});
const NOTHING: typeof NotificationBadge.Type = { count: 0, image: null };

function applyNotificationBadge(
  platform: NodeJS.Platform,
  { count, image, label = "" }: typeof NotificationBadge.Type,
): void {
  try {
    duringMainActivity("desktop.notificationBadge.apply", () => {
      if (platform === "win32") {
        const overlay = image ? Electron.nativeImage.createFromDataURL(image) : null;
        for (const window of Electron.BrowserWindow.getAllWindows()) {
          if (!window.isDestroyed()) {
            window.setOverlayIcon(overlay?.isEmpty() ? null : overlay, label);
          }
        }
      } else if (platform === "darwin" || platform === "linux") {
        Electron.app.setBadgeCount(count);
      }
    });
  } catch (error) {
    Effect.runSync(Effect.logWarning("Could not update notification badge", error));
  }
}

export const installNotificationBadge = Effect.fn("desktop.ipc.installNotificationBadge")(
  function* () {
    const ipc = yield* DesktopIpc.DesktopIpc;
    const app = yield* ElectronApp.ElectronApp;
    const platform = yield* HostProcess.Platform;
    let shown = NOTHING;
    const closeNotifications = () => {
      for (const window of Electron.BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) window.webContents.send(SET_NOTIFICATION_BADGE_CHANNEL);
      }
    };
    yield* ipc.handle(
      DesktopIpc.makeIpcMethod({
        channel: SET_NOTIFICATION_BADGE_CHANNEL,
        payload: NotificationBadge,
        result: Schema.Void,
        handler: (badge) =>
          Effect.sync(() => {
            shown = badge;
            applyNotificationBadge(platform, badge);
          }),
      }),
    );
    const clear = () => {
      applyNotificationBadge(platform, NOTHING);
      closeNotifications();
    };
    yield* app.on("browser-window-focus", closeNotifications);
    // Windows keeps the overlay per window, and a chat's own window comes later. It has no taskbar
    // button to put it on before it shows.
    yield* app.on("browser-window-created", (_event: unknown, window: Electron.BrowserWindow) => {
      window.once("show", () => applyNotificationBadge(platform, shown));
    });
    yield* app.on("before-quit", clear);
    yield* Effect.addFinalizer(() => Effect.sync(clear));
  },
);
