import { expect } from "e2e";

import { pickFile } from "./file-picker.ts";
import { test, WEB } from "./concordia.ts";

test(
  "An explicitly opened HTML report in a dot-prefixed folder renders its contents",
  WEB,
  async ({ concordia, app, screen, browser }) => {
    const project = await concordia.project("demo", {
      ".reports/report.html": "<!doctype html><html><body><h1>Quarterly report</h1></body></html>",
    });
    const thread = await concordia.thread({ project, title: "Review report", messages: ["Start"] });
    await concordia.open(thread);
    await expect(concordia.reply("fixture turn complete", { exact: false })).toBeVisible();

    await browser.keyboard.press("Control+p");
    await pickFile(screen, "report.html");

    const document = browser.frameLocator('iframe[title=".reports/report.html"]');
    try {
      await expect(document.locator("body")).toContainText("Quarterly report");
    } finally {
      await app.screenshot("report-preview");
    }
  },
);
