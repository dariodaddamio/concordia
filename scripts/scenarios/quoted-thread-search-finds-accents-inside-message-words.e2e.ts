import { expect } from "e2e";

import { test, WEB } from "./concordia.ts";

test(
  "Quoted search finds messages with a decomposed accent inside a word",
  WEB,
  async ({ concordia, app, browser, screen }) => {
    const project = await concordia.project("demo");
    await concordia.open("/");
    await screen.getByRole("button", "New chat in demo", { exact: true }).first().waitFor();
    for (const [title, message] of [
      ["First notes", "résumé draft"],
      ["Second notes", "re\u0301sume\u0301 draft"],
    ] as const) {
      const thread = await concordia.thread({ project, title, messages: ["Start"] });
      await concordia.open(thread);
      await concordia.reply("first fixture turn complete").waitFor();
      const composer = screen.getByRole("textbox");
      await composer.fill(message);
      await composer.press("Enter");
      await concordia.reply("second fixture turn complete").waitFor();
    }

    await browser.keyboard.press("Control+k");
    const palette = screen.getByRole("dialog", "Command palette");
    await palette.getByRole("combobox").fill('"resume draft"');
    await palette.getByText("First notes", { exact: true }).waitFor();

    await app.screenshot("quoted-message-results");
    await expect(palette.getByText("Second notes", { exact: true })).toBeVisible();
  },
);
