import { expect } from "e2e";

import { test, WEB } from "./concordia.ts";

test(
  "Quoted thread search finds the same title with an accent inside a word",
  WEB,
  async ({ concordia, app, screen }) => {
    const project = await concordia.project("demo");
    await concordia.open("/");
    await screen.getByRole("button", "New chat in demo", { exact: true }).first().waitFor();
    const composed = "Open résumé";
    const decomposed = "Open re\u0301sume\u0301";
    await concordia.thread({ project, title: decomposed, messages: ["Start"] });
    const thread = await concordia.thread({ project, title: composed, messages: ["Start"] });
    await concordia.open(thread);

    await screen.getByRole("combobox", "Search chats").fill(`"${decomposed}"`);
    const results = screen.getByRole("listbox", "Chat search results");
    await results.getByText(composed, { exact: true }).waitFor();
    await app.screenshot("quoted-title-results");
    await expect(results.getByText(decomposed, { exact: true })).toBeVisible();
  },
);
