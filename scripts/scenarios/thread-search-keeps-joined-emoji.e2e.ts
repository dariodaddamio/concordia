import { expect } from "e2e";

import { test, WEB } from "./concordia.ts";

test(
  "Thread search starts snippets with a whole emoji",
  WEB,
  async ({ concordia, app, screen }) => {
    const project = await concordia.project("demo");
    const thread = await concordia.thread({ project, title: "Weekly notes", messages: ["Start"] });
    await concordia.open(thread);

    const composer = screen.getByRole("textbox");
    await composer.fill(`x${"👩‍💻".repeat(6)}--needlesample`);
    await composer.press("Enter");
    await concordia.reply("second fixture turn complete", { exact: false }).waitFor();

    await screen.getByRole("combobox", "Search chats").fill("needlesample");
    const results = screen.getByRole("listbox", "Chat search results");
    await results.getByText("needlesample", { exact: true }).waitFor();
    await app.screenshot("thread-search-snippet");
    await expect(results).toContainText(`…${"👩‍💻".repeat(4)}--needlesample`);
  },
);
