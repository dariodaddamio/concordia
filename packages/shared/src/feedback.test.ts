import { describe, expect, it } from "vite-plus/test";

import {
  feedbackBody,
  feedbackFileUrl,
  feedbackTitle,
  newFeedbackIssueUrl,
  parseFeedbackRepository,
} from "./feedback.ts";

const target = { host: "github.com", repository: "owner/beta" };

describe("feedback", () => {
  it.each([
    ["The board is empty. It was full before.", "The board is empty"],
    ["Version 1.2 is slow\nand more", "Version 1.2 is slow"],
    ["Why does it stop? I did nothing.", "Why does it stop?"],
    ["盤が空です。前はありました。", "盤が空です。"],
    [`${"word ".repeat(30)}end`, `${"word ".repeat(15)}word…`],
  ])("makes the title of %j", (text, title) => {
    expect(feedbackTitle(text)).toBe(title);
  });

  it("notifies nobody and names a mentioned chat without its messages", () => {
    const body = feedbackBody(
      {
        text: "@anna the chat stops",
        mentions: [
          { kind: "chat", title: "Fix [login] for @bob", id: "thread-1" },
          { kind: "file", path: "src/app.ts" },
        ],
        files: [{ name: "picture-1.png" }, { name: "what-happened.txt" }],
      },
      (name) => feedbackFileUrl(target, "id", name),
    );
    expect(body).not.toMatch(/@[a-z]/);
    expect(body).toContain("(`thread-1`)");
    expect(body).toContain(
      "![picture-1.png](https://github.com/owner/beta/blob/feedback-files/feedback/id/picture-1.png?raw=true)",
    );
  });

  it("keeps the prefilled address short enough to open", () => {
    const url = newFeedbackIssueUrl(
      target,
      { text: "ä".repeat(20_000), mentions: [] },
      "line\n".repeat(5_000),
    );
    expect(url.length).toBeLessThanOrEqual(7_500);
    expect(new URL(url).searchParams.get("template")).toBe("feedback.yml");
  });

  it("accepts only a repository name", () => {
    expect(parseFeedbackRepository("owner/beta")).toEqual(target);
    expect(parseFeedbackRepository("ghe.example.test/owner/beta")?.host).toBe("ghe.example.test");
    expect(parseFeedbackRepository("owner/..")).toBeNull();
    expect(parseFeedbackRepository("owner/beta/issues?x=")).toBeNull();
  });
});
