import { expect } from "e2e";

import { test, WEB } from "./concordia.ts";

test(
  "Going back from Pull Requests reveals the reopened thread in the sidebar",
  WEB,
  async ({ concordia, app, browser, screen }) => {
    const project = await concordia.project("first-project");
    await concordia.project("other-project");
    const thread = await concordia.thread({
      project,
      title: "First project conversation",
      messages: ["Resume earlier work"],
    });
    await concordia.open(thread);

    const threadRow = browser.locator(`[data-sidebar-row$=":${thread.threadId}"]`);
    await threadRow.waitFor({ timeout: 120_000 });
    await screen.getByRole("button", "Pull requests", { exact: true }).click();
    await screen.getByRole("button", "Back", { exact: true }).waitFor();
    // The sidebar offers Back before the page has loaded; only a page that was open is left again.
    await screen.getByRole("heading", "Pull requests", { exact: true }).waitFor();

    await screen.getByRole("combobox", "Projects", { exact: true }).click();
    await screen.getByRole("option", "other-project", { exact: true }).click();
    await screen.getByRole("combobox", "Projects: other-project").waitFor();
    await threadRow.waitFor({ state: "hidden" });

    await browser.back();
    await screen.getByText("Resume earlier work", { exact: true }).waitFor();
    await app.screenshot("thread-reopened-from-pull-requests");
    await expect(threadRow).toBeVisible();
  },
);
