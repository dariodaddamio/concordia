import { expect } from "e2e";

import { pickFile } from "./file-picker.ts";
import { test, WEB } from "./concordia.ts";

test("Semicolon CSV keeps commas in names", WEB, async ({ concordia, app, browser, screen }) => {
  const project = await concordia.project("demo", {
    "people.csv": "Last, first;Role\nDoe, Jane;Engineer\nRoe, Rick;Designer\nPrince;Artist\n",
  });
  const thread = await concordia.thread({ project, title: "Check people", messages: ["Start"] });
  await concordia.open(thread);
  await concordia.reply("fixture turn complete", { exact: false }).waitFor();
  await browser.keyboard.press("Control+p");
  await pickFile(screen, "people.csv");

  const name = screen.getByText(/^Doe(?:, Jane)?$/);
  await name.waitFor();
  await app.screenshot("people-table");
  await expect(name).toHaveText("Doe, Jane");
});
