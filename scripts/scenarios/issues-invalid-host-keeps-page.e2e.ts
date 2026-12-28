import { expect } from "e2e";

import { test, WEB } from "./concordia.ts";

test(
  "An invalid host filter keeps the Issues page open",
  WEB,
  async ({ concordia, app, browser }) => {
    await concordia.project("demo");
    await concordia.open("/issues?host=true");

    await app.screenshot("issues-invalid-host");
    await expect(browser.locator("h1")).toHaveText("Issues");
  },
);
