import { expect } from "e2e";

import { test, WEB } from "./concordia.ts";

test(
  "Escape closes settings after a padded font name saves",
  WEB,
  async ({ concordia, app, browser, screen }) => {
    await concordia.open("/settings/look#interface-font");

    await screen.getByRole("textbox", "Interface font family").fill("  monospace  ");
    await screen.getByRole("button", "Reset interface font to default").waitFor();
    await browser.keyboard.press("Escape");

    await app.screenshot("after-escape-from-saved-font");
    await expect(screen.getByRole("dialog", "Settings", { exact: true })).toBeHidden();
  },
);
