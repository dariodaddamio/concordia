import { expect } from "e2e";

import { test, WEB } from "./concordia.ts";

test(
  "A long Markdown preview resolves a footnote in a tab-indented list paragraph",
  WEB,
  async ({ concordia, app, browser, screen }) => {
    const markdown = [
      "See the source[^source].",
      "",
      "Background paragraph. ".repeat(220),
      "",
      "## Sources",
      "",
      "10. Source details",
      "",
      "\t[^source]: Numbered source note.",
      "",
    ].join("\n");
    const project = await concordia.project("documentation", { "sources.md": markdown });
    const thread = await concordia.thread({
      project,
      title: "Source notes",
      messages: ['See :codex-file-citation{path="sources.md"}'],
    });
    await concordia.open(thread);
    await screen.getByRole("button", /^Agent See/).tap();
    await screen.getByRole("link", /^sources\.md/).tap();
    await screen.getByText("Background paragraph.", { exact: false }).waitFor();
    await app.screenshot("tab-indented-footnote");
    expect(await browser.locator("a[data-footnote-ref]").count()).toBe(1);
    await expect(browser.locator("section[data-footnotes]")).toContainText("Numbered source note.");
  },
);
