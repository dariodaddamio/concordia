import { expect } from "e2e";

import { run } from "./shell.ts";
import { runPromise, test, WEB } from "./concordia.ts";

test(
  "The composer branch picker keeps a local branch with the same name as a remote ref",
  WEB,
  async ({ concordia, app, browser, screen }) => {
    const project = await concordia.project("demo");
    const git = (...args: string[]) => runPromise(run("git", args, { cwd: project }));
    await git("remote", "add", "origin", ".");
    await git("branch", "origin/topic");
    await git("update-ref", "refs/remotes/origin/topic", "HEAD");

    await concordia.open("/");
    await browser
      .locator('[data-slot="combobox-trigger"][aria-label^="Branch:"]:visible')
      .first()
      .click();
    await screen.getByRole("option", "main current").waitFor();

    await app.screenshot("branch-picker-colliding-refs");
    await expect(screen.getByRole("option", /^origin\/\s*topic$/)).toBeVisible();
  },
);
