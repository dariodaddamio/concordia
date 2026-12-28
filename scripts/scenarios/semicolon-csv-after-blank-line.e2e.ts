import { expect } from "e2e";

import { pickFile } from "./file-picker.ts";
import { test, WEB } from "./concordia.ts";

test(
  "Semicolon CSV after a blank line uses the first nonblank line as the header",
  WEB,
  async ({ concordia, app, browser, screen }) => {
    const project = await concordia.project("demo", {
      "inventory.csv": "\r\nItem;Price\r\nBolt;3\r\n",
    });
    const thread = await concordia.thread({
      project,
      title: "Check inventory",
      messages: ["Start"],
    });
    await concordia.open(thread);
    await concordia.reply("fixture turn complete", { exact: false }).waitFor();
    await browser.keyboard.press("Control+p");
    await pickFile(screen, "inventory.csv");

    const bolt = screen.getByText(/^Bolt(?:;3)?$/);
    await bolt.waitFor();
    await app.screenshot("inventory-table");
    await expect(bolt).toHaveText("Bolt");
    await expect(screen.getByRole("columnheader", "Item", { exact: true })).toBeVisible();
    await expect(screen.getByRole("columnheader", "Price", { exact: true })).toBeVisible();
  },
);
