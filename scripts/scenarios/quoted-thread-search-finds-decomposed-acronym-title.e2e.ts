import { expect } from "e2e";

import { test, WEB } from "./concordia.ts";

test(
  "Quoted thread search finds an acronym before an accented title word",
  WEB,
  async ({ concordia, app, screen }) => {
    const project = await concordia.project("demo");
    const composed = "Open APIÉditeur";
    const decomposed = "Open APIE\u0301diteur";
    const shouted = "Open APIE\u0301DITEUR";
    await concordia.thread({ project, title: shouted, messages: ["Start"] });
    await concordia.thread({ project, title: decomposed, messages: ["Start"] });
    const thread = await concordia.thread({ project, title: composed, messages: ["Start"] });
    await concordia.open(thread);

    await screen.getByRole("combobox", "Search chats").fill('"open api"');
    const results = screen.getByRole("listbox", "Chat search results");
    await results.getByText(composed, { exact: true }).waitFor();
    await app.screenshot("quoted-acronym-title-results");
    await expect(results.getByText(decomposed, { exact: true })).toBeVisible();
    await expect(results.getByText(shouted, { exact: true })).toBeHidden();
  },
);
