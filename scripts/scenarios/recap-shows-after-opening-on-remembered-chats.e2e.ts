// oxlint-disable effecttsgo/global-timers -- These callbacks run in the browser page.
/// <reference lib="dom" />
import { expect } from "e2e";

import { CONCORDIA_HOME } from "../e2e.config.ts";
import { makeState, runPromise, test, WEB } from "./concordia.ts";

test(
  "The recap tells what happened when the app opens on remembered chats before the server answers",
  WEB,
  async ({ concordia, app, browser, screen }) => {
    const project = await concordia.project("demo");
    const thread = await concordia.thread({ project, title: "Away chat", messages: ["Start"] });
    await browser.addInitScript(() => {
      if (!location.protocol.startsWith("http")) return;
      if (localStorage.getItem("scenario-slow-server") === null) return;
      const send = WebSocket.prototype.send;
      WebSocket.prototype.send = function (data) {
        setTimeout(() => send.call(this, data), Math.max(0, 6000 - performance.now()));
      };
      const { fetch } = window;
      window.fetch = async (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        if (url.includes("/api/orchestration")) {
          await new Promise((resolve) =>
            setTimeout(resolve, Math.max(0, 6000 - performance.now())),
          );
        }
        return fetch(input, init);
      };
    });
    await concordia.open(thread);
    await expect(screen.getByRole("textbox").last()).toBeVisible();
    await browser.evaluate(async () => {
      localStorage.setItem("scenario-slow-server", "1");
      // The app writes the chats it remembers a moment after they change.
      await new Promise((resolve) => setTimeout(resolve, 5000));
      return true;
    });

    await app.open("about:blank");
    await runPromise(
      makeState(CONCORDIA_HOME).cli(["thread", "send", thread.threadId, "More", "--wait"]),
    );
    await concordia.open(thread);
    const recap = screen.getByRole("region", /^What happened since/);
    await expect(recap).toBeVisible();
    await app.screenshot("recap");
    await expect(recap.getByText("second fixture turn complete", { exact: true })).toBeVisible();
  },
);
