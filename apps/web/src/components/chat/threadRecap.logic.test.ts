import { MessageId, type OrchestrationV2ThreadRecap } from "@concordia/contracts";
import { expect, it } from "vite-plus/test";

import {
  replyOpening,
  replyPoint,
  threadRecapLines,
  threadRecapResults,
} from "./threadRecap.logic";

it.each([
  ["## Export\n\nBoth **date formats** work now. The tests pass.", "Both date formats work now."],
  ["Done. The export reads `ISO` dates.", "Done. The export reads ISO dates."],
  ["`★ Insight ─────`\nIndexes come last\n`─────────────`", "Indexes come last"],
  ["Done.", "Done."],
  [`The new key is \`ghp_${"aBD3eF5gH7jK".repeat(3)}\`. Keep it.`, "The new key is •••."],
  [
    "<details><summary>Log</summary>\n\n**Two** rows &amp; `<b>` are fixed.</details>",
    "Log Two rows & <b> are fixed.",
  ],
  ["<!-- note -->\n***\n- [x] ~~Old~~ rows are gone now.", "Old rows are gone now."],
  [
    `The import works ${"again and ".repeat(37)}[the page](https://example.com/${"a".repeat(80)}`,
    `The import works ${"again and ".repeat(37)}the`,
  ],
])("reads what came out from the start of %j", (text, opening) => {
  expect(replyOpening(text)).toBe(opening);
});

it.each([
  [
    "That's on me. Anyone would get lost.\n\n**We're parking the video. It isn't urgent:** more.",
    "We're parking the video.",
  ],
  [
    "You asked who undid it. **It was Lock, not the app.** I told it so.",
    "It was Lock, not the app.",
  ],
  ["The import works now.\n\n**What changed**\n- Rows", "The import works now."],
  [
    "The import works now.\n\nIt took a while.\n\n**One more thing is open.**",
    "The import works now.",
  ],
  [
    "**All 24 folders are gone:** done.\n\n**Only the restart waits.**",
    "All 24 folders are gone: done.",
  ],
])("takes the point of %j", (text, point) => {
  expect(replyPoint(text)).toBe(point);
});

it("counts turns only when it cannot list all of them", () => {
  const recap = (count: number): OrchestrationV2ThreadRecap => ({
    finished: {
      count,
      messageId: null,
      results: [{ messageId: MessageId.make("reply"), opening: "Empty rows are skipped." }],
    },
    tasks: null,
    failed: null,
    commits: { count: 0, subject: null, sha: null, messageId: null },
    pullRequests: [],
    files: { count: 0, runId: null },
  });
  const kinds = (count: number) =>
    threadRecapLines(
      recap(count),
      null,
      "2026-12-01T10:00:00.000Z",
      threadRecapResults(recap(count)).length,
    ).map((line) => line.kind);
  expect(kinds(1)).toEqual([]);
  expect(kinds(30)).toEqual(["finished"]);
});
