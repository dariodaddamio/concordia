import { expect } from "e2e";

import { test, WEB } from "./concordia.ts";

test("A seeded thread opens by its link and shows its history", WEB, async ({ concordia, app }) => {
  const project = await concordia.project("demo");
  const thread = await concordia.thread({
    project,
    title: "Earlier work",
    messages: ["first", "second"],
  });
  await concordia.open(thread);

  await expect(concordia.reply("second fixture turn complete", { exact: false })).toBeVisible();
  await app.screenshot("thread");
});
