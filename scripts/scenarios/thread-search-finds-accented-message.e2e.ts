import { expect } from "e2e";

import { test, WEB } from "./concordia.ts";

test(
  "Thread search finds an accented message by a short unaccented word",
  WEB,
  async ({ concordia, app, screen }) => {
    const project = await concordia.project("demo");
    const thread = await concordia.thread({ project, title: "Weekly notes", messages: ["Start"] });
    await concordia.open(thread);

    // Search reads what the user wrote; messages the CLI sends count as an agent's.
    const composer = screen.getByRole("textbox");
    await composer.pressSequentially("École fermée à Lyon");
    await composer.press("Enter");
    await expect(concordia.reply("second fixture turn complete", { exact: false })).toBeVisible();

    await screen.getByRole("combobox", "Search chats").fill("fermée ec");
    await expect(screen.getByRole("listbox", "Chat search results")).toContainText("École fermée");
    await app.screenshot("search");
  },
);
