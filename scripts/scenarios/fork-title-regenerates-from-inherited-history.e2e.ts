import { expect } from "e2e";

import { withFailingTitleModel } from "./failing-title-model.ts";
import { test, WEB } from "./concordia.ts";

// The title model is a Codex command that always fails, so reaching it is the fixed behavior;
// the bug refused first with "This thread has no messages to title yet."
test(
  "Regenerate title on a fresh fork reaches the title model with the inherited history",
  WEB,
  ({ concordia, app, screen }) =>
    withFailingTitleModel("The scenario has no title model.", async () => {
      const project = await concordia.project("demo");
      const thread = await concordia.thread({
        project,
        title: "Earlier work",
        messages: ["first"],
      });
      await concordia.open(thread);

      await expect(concordia.reply("first fixture turn complete", { exact: false })).toBeVisible();
      await screen.getByRole("button", "Fork from this response").first().tap();
      const forkActions = screen.getByRole("button", "Chat actions for Earlier work fork");
      await expect(forkActions).toBeVisible();

      await forkActions.tap();
      await screen.getByRole("menuitem", "Regenerate title").tap();
      await expect(screen.getByText("Failed to regenerate chat title")).toBeVisible();
      await app.screenshot("regenerate-result");
      await expect(screen.getByText("Codex CLI command", { exact: false })).toBeVisible();
    }),
);
