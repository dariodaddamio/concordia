import { expect } from "e2e";

import { pickFile } from "./file-picker.ts";
import { test, WEB } from "./concordia.ts";

const CHAPTERS = String.raw`{\rtf1\ansi\pard Introduction\par
{\pagebb}Chapter opening\par
Closing note\par}`;

test(
  "An empty RTF formatting group does not start another page",
  WEB,
  async ({ concordia, app, screen, browser }) => {
    await concordia.project("demo", { "chapters.rtf": CHAPTERS });
    await concordia.open();
    await screen.getByRole("button", "New chat in demo", { exact: true }).tap();
    await browser.keyboard.press("Control+p");
    await pickFile(screen, "chapters.rtf");

    const document = browser.frameLocator('iframe[title^="chapters.rtf"]');
    const body = document.locator("body");
    await body.getByText("Introduction", { exact: false }).waitFor({ timeout: 120_000 });
    await app.screenshot("chapters-with-empty-formatting-group");
    await expect(body).toHaveText("Introduction Chapter opening Closing note");
  },
);
