import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";

import * as DesktopState from "../../app/DesktopState.ts";
import * as ElectronApp from "../../electron/ElectronApp.ts";
import { QUIT_GUARD_CHANNEL } from "../channels.ts";
import { makeIpcMethod } from "../DesktopIpc.ts";

export const setQuitGuard = makeIpcMethod({
  channel: QUIT_GUARD_CHANNEL,
  payload: Schema.Literals(["on", "off", "open", "quit"]),
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.setQuitGuard")(function* (guard) {
    const { quitGuard } = yield* DesktopState.DesktopState;
    yield* Ref.set(quitGuard, guard === "quit" ? "off" : guard);
    if (guard === "quit") yield* (yield* ElectronApp.ElectronApp).quit;
  }),
});
