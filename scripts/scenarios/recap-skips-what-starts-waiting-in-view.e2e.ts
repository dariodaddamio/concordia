// oxlint-disable effecttsgo/global-timers -- These callbacks run in the browser page.
/// <reference lib="dom" />
import { CommandId, ORCHESTRATION_V2_WS_METHODS, ThreadId } from "@concordia/contracts";
import { expect } from "e2e";
import * as Effect from "effect/Effect";

import { CONCORDIA_HOME } from "../e2e.config.ts";
import { rpcClient, runPromise, test, WEB } from "./concordia.ts";

test(
  "The recap stays away when an agent flags something while the user is looking",
  WEB,
  async ({ concordia, app, browser, screen }) => {
    const project = await concordia.project("demo");
    const thread = await concordia.thread({ project, title: "Watched chat", messages: ["Start"] });
    const other = await concordia.thread({ project, title: "Other chat", messages: ["Start"] });
    const threadId = ThreadId.make(thread.threadId);
    const dispatch = (command: object) =>
      runPromise(
        Effect.gen(function* () {
          const client = yield* rpcClient(CONCORDIA_HOME, app.baseUrl ?? "");
          yield* client[ORCHESTRATION_V2_WS_METHODS.dispatchCommand](command as never);
        }).pipe(Effect.scoped),
      );

    await browser.addInitScript(() => {
      const send = WebSocket.prototype.send;
      WebSocket.prototype.send = function (data) {
        if (this.url.includes("orchestrationProtocol")) {
          addEventListener("scenario-drop-connection", () => this.close(), { once: true });
        }
        send.call(this, data);
      };
    });
    await concordia.open(thread);
    const recap = screen.getByRole("region", /^What happened since/);
    await expect(screen.getByRole("textbox").last()).toBeVisible();
    // The chat changes while the user is elsewhere, but nothing happens that a recap tells.
    await concordia.open(other);
    await expect(screen.getByRole("textbox").last()).toBeVisible();
    await dispatch({
      type: "thread.metadata.update",
      commandId: CommandId.make("scenario-rename"),
      threadId,
      title: "Renamed chat",
    });
    await concordia.open(thread);
    await expect(screen.getByText("Renamed chat").first()).toBeVisible();
    await expect(recap).toBeHidden();

    await dispatch({
      type: "thread.attention.flag",
      commandId: CommandId.make("scenario-flag"),
      threadId,
      text: "Plug in the phone",
    });
    await expect(screen.getByRole("button", "Needs attention, 1 item waits")).toBeVisible();
    await app.screenshot("flagged");
    await expect(recap).toBeHidden();

    // A connection that drops and comes back is no absence.
    await browser.evaluate(async () => {
      dispatchEvent(new Event("scenario-drop-connection"));
      await new Promise((resolve) => setTimeout(resolve, 8000));
      return true;
    });
    await app.screenshot("reconnected");
    await expect(recap).toBeHidden();
  },
);
