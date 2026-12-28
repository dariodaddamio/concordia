import { FeedbackSendInput } from "@concordia/contracts";
import { feedbackBody } from "@concordia/shared/feedback";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  composeFeedbackReport,
  emptyFeedbackDraft,
  encodeFeedbackFiles,
  outgoingFeedback,
  readableFeedback,
  type FeedbackDraft,
} from "./feedback.logic";

const id = "11111111-2222-4333-8444-555555555555";
const secret = ["ghp", "_9fQ2xLr7TzVb4KmW8sHd3NcY6pJg1RtE5uAa"].join("");

const decodeSendInput = Schema.decodeSync(FeedbackSendInput);

const draft: FeedbackDraft = {
  ...emptyFeedbackDraft(id),
  text: "The answer in @Fix the login is cut off.",
  mentions: [
    {
      token: "@Fix the login",
      mention: { kind: "chat", title: "Fix the login", id: "thread-1" },
      messages: "Person:\nhello",
    },
    { token: "@src/gone.ts", mention: { kind: "file", path: "src/gone.ts" } },
  ],
  pictures: [{ id: "a", file: new File(["x"], "shot.jpeg", { type: "image/jpeg" }) }],
  report: "Concordia 1.0.0",
};

describe("outgoingFeedback", () => {
  it("shows every word that is sent, and sends nothing that is not shown", async () => {
    const outgoing = outgoingFeedback(draft);
    const files = await encodeFeedbackFiles(outgoing.files);
    const shown = readableFeedback(
      outgoing,
      feedbackBody(outgoing, (name) => name),
    );
    for (const { name, data } of files) {
      expect(shown).toContain(name);
      if (name.endsWith(".txt")) {
        expect(shown).toContain(Buffer.from(data, "base64").toString("utf8"));
      }
    }
    expect(files.map(({ name }) => name)).toEqual([
      "picture-1.jpg",
      "chat-1.txt",
      "what-happened.txt",
    ]);
    decodeSendInput({
      id,
      text: outgoing.text,
      mentions: outgoing.mentions,
      files,
      visibility: "private",
    });
  });

  it("drops a mention with its words, and a chat's messages with its tick", () => {
    expect(outgoingFeedback(draft).mentions).toHaveLength(1);
    const without = outgoingFeedback({ ...draft, text: "The answer is cut off." });
    expect(without.mentions).toEqual([]);
    expect(without.files.map(({ name }) => name)).not.toContain("chat-1.txt");
  });
});

it("the report keeps secrets, names and written text out", () => {
  const report = composeFeedbackReport({
    now: 0,
    version: "1.0.0",
    desktop: true,
    system: "Windows",
    page: "/settings/about",
    error: `Error: GET https://box.example.test/ws?wsTicket=${secret} for anna@mail.example.test`,
    errors: [
      {
        at: 0,
        text: `Error: C:\\Users\\Anna\\work\\app.ts with ${secret}\n    at run (app.js:1:2)`,
      },
    ],
    servers: [null],
  });
  expect(report).not.toMatch(/9fQ2xLr|anna/i);
  expect(report).toContain("Page: /settings/about");
  expect(report).toContain("at run (app.js:1:2)");
});
