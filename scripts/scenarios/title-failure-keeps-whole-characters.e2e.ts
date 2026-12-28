import { expect } from "e2e";

import { withFailingTitleModel } from "./failing-title-model.ts";
import { test, WEB } from "./concordia.ts";

const PREFIX = "Codex CLI command failed: ";
const KEPT = `${PREFIX}${"The title model refused this request. ".repeat(10)}`.slice(0, 298);
// The emoji's two UTF-16 units straddle unit 299, where the server cuts the failure message.
const FAILURE = `${KEPT.slice(PREFIX.length)}😀 and the rest of the error`;

test(
  "A long title regeneration failure ends without a broken character",
  WEB,
  ({ concordia, app, browser, screen }) =>
    withFailingTitleModel(FAILURE, async () => {
      const project = await concordia.project("demo");
      const thread = await concordia.thread({
        project,
        title: "Earlier work",
        messages: ["first"],
      });
      await concordia.open(thread);

      await screen.getByRole("button", "Chat actions for Earlier work").tap();
      await screen.getByRole("menuitem", "Regenerate title").tap();
      await expect(screen.getByText("Failed to regenerate chat title")).toBeVisible();
      // Read the toast once: it closes by itself, and its four-line clamp hides the cut.
      const message = await browser.locator('[data-slot="toast-description"]').textContent();
      await app.screenshot("regenerate-failed");
      expect(message).toBe(`${KEPT}…`);
    }),
);
