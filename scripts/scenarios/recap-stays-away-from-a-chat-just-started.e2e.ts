// oxlint-disable effecttsgo/global-timers -- These callbacks run in the browser page.
/// <reference lib="dom" />
import { expect } from "e2e";

import { test, WEB } from "./concordia.ts";

test(
  "The recap stays away from a chat the user just started and never left",
  WEB,
  async ({ concordia, app, browser, screen }) => {
    await concordia.project("demo");
    // A turn can end before the server answers what the app asked when the turn began.
    await browser.addInitScript(() => {
      const send = WebSocket.prototype.send;
      const held: Array<() => void> = [];
      WebSocket.prototype.send = function (data) {
        const text =
          typeof data === "string" ? data : new TextDecoder().decode(data as ArrayBuffer);
        if (text.includes("getThreadRecap")) held.push(() => send.call(this, data));
        else send.call(this, data);
      };
      addEventListener("scenario-answer", () => {
        for (const ask of held.splice(0)) ask();
      });
    });
    await concordia.open();
    await screen.getByRole("textbox").fill("Give me a short tour");
    await screen.getByRole("textbox").press("Enter");
    const stop = screen.getByRole("button", "Stop generation");
    await expect(stop).toBeVisible();
    await expect(stop).toBeHidden({ timeout: 120_000 });
    await browser.evaluate(async () => {
      dispatchEvent(new Event("scenario-answer"));
      await new Promise((resolve) => setTimeout(resolve, 3000));
      return true;
    });
    await app.screenshot("just-started");
    await expect(screen.getByRole("region", /^What happened since/)).toBeHidden();
  },
);
