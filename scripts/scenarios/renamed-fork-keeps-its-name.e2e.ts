import { expect } from "e2e";

import { test, WEB } from "./concordia.ts";

test(
  "A fork renamed before its first message keeps that name",
  WEB,
  async ({ concordia, app, screen }) => {
    const project = await concordia.project("demo");
    const thread = await concordia.thread({ project, title: "Earlier work", messages: ["first"] });
    await concordia.open(thread);

    await expect(concordia.reply("first fixture turn complete", { exact: false })).toBeVisible();
    await screen.getByRole("button", "Fork from this response").first().tap();
    const forkActions = screen.getByRole("button", "Chat actions for Earlier work fork");
    await expect(forkActions).toBeVisible();

    await forkActions.tap();
    await screen.getByRole("menuitem", "Rename chat").tap();
    const title = screen.getByRole("textbox", "Chat title");
    await title.fill("Storage notes");
    await title.press("Enter");
    const renamedActions = screen.getByRole("button", "Chat actions for Storage notes");
    await expect(renamedActions).toBeVisible();

    const composer = screen.getByRole("textbox");
    await composer.pressSequentially("Try SQLite instead");
    await composer.press("Enter");
    // The fork shows its source's reply too, so the second one is the fork's own.
    await expect(
      concordia.reply("first fixture turn complete", { exact: false }).nth(1),
    ).toBeVisible();
    await app.screenshot("after-first-message");
    await expect(renamedActions).toBeVisible();
  },
);
