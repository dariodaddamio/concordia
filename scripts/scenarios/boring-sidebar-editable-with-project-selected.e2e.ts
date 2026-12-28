import { expect } from "e2e";

import { test, WEB } from "./concordia.ts";

test(
  "Boring sidebar switches keep working on Look while a project is selected",
  WEB,
  async ({ concordia, app, browser, screen }) => {
    await concordia.project("demo");
    await concordia.open("/settings/look#boring-sidebar");

    await screen.getByRole("switch", "Boring sidebar (group by project)").check();
    await expect(screen.getByRole("switch", "Two-line folder rows")).toBeVisible();

    await screen.getByRole("button", "Project scope: All projects").tap();
    await screen.getByRole("menuitemradio").filter({ hasText: "demo" }).tap();
    await concordia.open("/settings/look#boring-sidebar");
    await app.screenshot("project-selected");

    // The page saves device preferences for this device, whatever project other pages show.
    await expect(
      browser.locator('[inert] [aria-label="Boring sidebar (group by project)"]'),
    ).toHaveCount(0);
    await screen.getByRole("switch", "Boring sidebar (group by project)").uncheck();
    await expect(screen.getByRole("switch", "Two-line folder rows")).toHaveCount(0);
  },
);
