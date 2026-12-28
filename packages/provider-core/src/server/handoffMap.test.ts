import { assert, describe, it } from "@effect/vitest";
import {
  OrchestrationV2Run,
  OrchestrationV2TurnItem,
  type OrchestrationV2TurnItem as TurnItem,
  ProviderInstanceId,
  RunId,
  ScheduledTaskId,
  ThreadId,
} from "@concordia/contracts";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

import {
  handoffMapFacts,
  type HandoffMapLiveState,
  renderHandoffMap,
  sideEffectOf,
} from "./handoffMap.ts";
import { isContextOverflowMessage } from "./handoffBudget.ts";

const at = DateTime.makeUnsafe("2026-09-17T00:00:00Z");
const threadId = ThreadId.make("thread:map");
const decodeItem = Schema.decodeUnknownSync(OrchestrationV2TurnItem);
const item = (id: string, fields: Record<string, unknown>): TurnItem =>
  decodeItem({
    id: `item:${id}`,
    threadId,
    runId: null,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 1,
    status: "completed",
    title: null,
    startedAt: at,
    completedAt: at,
    updatedAt: at,
    ...fields,
  });
const user = (id: string, text: string) =>
  item(id, {
    type: "user_message",
    messageId: `message:${id}`,
    createdBy: "user",
    creationSource: "web",
    inputIntent: "turn_start",
    text,
    attachments: [],
  });
const agent = (id: string, text: string) =>
  item(id, { type: "assistant_message", messageId: `message:${id}`, text, streaming: false });
const command = (id: string, input: string, output = "", exitCode = 0) =>
  item(id, { type: "command_execution", input, output, exitCode });

const live: HandoffMapLiveState = {
  chat: "Chat",
  from: "a",
  to: "b",
  reason: "the chat moved to another account",
  tasks: { lines: [] },
  git: { missing: "it could not be read" },
  running: { lines: [] },
  ports: { lines: [] },
  openItems: { lines: [] },
  recent: { turns: [] },
};
const decodeRun = Schema.decodeUnknownSync(OrchestrationV2Run);
const run = (ordinal: number) =>
  decodeRun({
    id: `run:${ordinal}`,
    threadId,
    ordinal,
    providerInstanceId: "a",
    modelSelection: { instanceId: "a", model: "model-a" },
    providerThreadId: null,
    userMessageId: `message:${ordinal}`,
    rootNodeId: null,
    activeAttemptId: null,
    status: "completed",
    queuePosition: null,
    requestedAt: at,
    startedAt: at,
    completedAt: at,
    checkpointId: null,
    contextHandoffId: null,
  });
const render = (
  items: ReadonlyArray<TurnItem>,
  budget = 64_000,
  runs: ReadonlyArray<OrchestrationV2Run> = [],
) =>
  renderHandoffMap({
    facts: handoffMapFacts({
      sourceThreadId: threadId,
      fromProviderInstanceId: ProviderInstanceId.make("a"),
      items,
      runs,
      redact: (text) => text.replaceAll("s3cret", "[withheld]"),
    }),
    live,
    budget,
    finish: (text) => text,
  });

describe("handoff map", () => {
  it("quotes messages word for word, withholds secrets and names a missing part", () => {
    const message = "Keep\n\n  this indentation 🧪.";
    const text = render([
      user("1", message),
      command("2", "deploy --token s3cret", "token s3cret refused", 1),
      agent("3", "Done with s3cret"),
    ])!.text;
    assert.include(text, message);
    assert.notInclude(text, "s3cret");
    assert.include(text, "token [withheld] refused");
    assert.include(text, "Missing parts: Git (it could not be read).");
    assert.include(text, "- deploy, failed: deploy --token [withheld]");
  });

  it("leaves command output out unless it is the last error", () => {
    const text = render([user("1", "Go"), command("2", "pnpm test", "secret-free output")])!.text;
    assert.notInclude(text, "secret-free output");
  });

  it("shrinks to a small budget, says what was cut and keeps the messages longest", () => {
    const items = Array.from({ length: 400 }, (_, index) => [
      user(`u${index}`, `Request ${index} ${"detail ".repeat(60)}`),
      agent(`a${index}`, `Reply ${index} ${"text ".repeat(400)}`),
    ]).flat();
    const full = render(items)!;
    const small = render(items, 12_000)!;
    assert.isBelow(small.tokens, full.tokens);
    assert.isAtMost(Buffer.byteLength(small.text), 12_000);
    assert.match(small.text, /Cut to fit: .*left out/);
    assert.include(small.text, `Request 399 ${"detail ".repeat(60)}`);
    assert.isNull(render(items, 200));
  });

  it("keeps a changed requirement from the middle of a long chat in the index", () => {
    const items = Array.from({ length: 700 }, (_, index) =>
      user(
        `u${index}`,
        index === 350 ? "Use euros instead of dollars" : `Adjust the spacing of part ${index}`,
      ),
    );
    const { text } = render(items)!;
    assert.match(text, /not listed[\s\S]*Use euros instead of dollars[\s\S]*spacing of part 699/);
    assert.isAtMost(Buffer.byteLength(text), 32_000);
  });

  it("tells the last three turns once each and gives up the oldest of them first", () => {
    const message = (turn: number) => `Request ${turn} ${"word ".repeat(440)}`;
    const items = Array.from({ length: 12 }, (_, index) => index + 1).flatMap((turn) =>
      [
        turn === 11
          ? {
              ...user(`u${turn}`, "Check the nightly build"),
              scheduledTaskId: ScheduledTaskId.make("nightly"),
            }
          : user(`u${turn}`, message(turn)),
        item(`f${turn}`, { type: "file_change", fileName: `src/part-${turn}.ts` }),
        command(`c${turn}`, `git commit -m x${turn}`, `[main abcdef${turn}0] Change part ${turn}`),
        command(`p${turn}`, `git push origin part-${turn}`),
        agent(`a${turn}`, `Reply ${turn} s3cret ${"text ".repeat(500)}END${turn}`),
      ].map((entry): TurnItem => ({ ...entry, runId: RunId.make(`run:${turn}`) })),
    );
    const runs = Array.from({ length: 12 }, (_, index) => run(index + 1));
    const occurrences = (text: string, part: string) => text.split(part).length - 1;

    const short = render(items.slice(-20), 32_000, runs)!.text;
    assert.match(short, /### Turn 10\n[\s\S]*END10[\s\S]*### Turn 11\n[\s\S]*### Turn 12\n/);
    assert.include(short, "Started by the scheduled task nightly, not by the owner");
    for (const fact of ["END11", "src/part-11.ts", "commit abcdef110", "git push origin part-11"])
      assert.equal(occurrences(short, fact), 1, fact);
    assert.include(short, "- push, turn 9: git push origin part-9");
    assert.notInclude(short, "s3cret");

    // Ten long messages leave no room for the older turns.
    const full = render(items, 64_000, runs)!.text;
    assert.isAtMost(Buffer.byteLength(full), 32_000);
    for (const turn of [1, 5, 10, 12]) assert.include(full, message(turn));
    assert.include(full, "END12");
    assert.notInclude(full, "END10");
    assert.match(full, /Cut to fit: .*turn 10/);
    assert.match(full, /\[cut here: .*turn 10.*read (?:it|them) with thread_read\(/);
  });

  it("does not say a declined, stopped or running command already ran", () => {
    const text = render([
      user("1", "Ship it"),
      item("2", { type: "command_execution", input: "git push origin main", status: "cancelled" }),
      item("3", { type: "command_execution", input: "npm publish", status: "running" }),
    ])!.text;
    assert.include(text, "- push, stopped or declined: git push origin main");
    assert.include(text, "- deploy, still running then: npm publish");
  });

  it.each([
    ["git push origin main", "push"],
    ["cd app && git -C . push", "push"],
    ["bash -lc 'pnpm run deploy'", "deploy"],
    ["NODE_ENV=x npm publish", "deploy"],
    ["pnpm prisma migrate deploy", "migrate"],
    ["curl -X POST https://example.com", "send"],
    ["gh pr comment 4 --body hi", "send"],
    ["grep -rn deploy src", undefined],
    ['git commit -m "push the button"', undefined],
    ["curl https://example.com", undefined],
    ["pnpm test", undefined],
  ])("classifies %s", (input, kind) => {
    assert.equal(sideEffectOf(input), kind);
  });

  it.each([
    ["Claude stopped: the prompt exceeds the model's context window. Run /compact.", true],
    ["Codex ran out of room in the model's context window.", true],
    ["prompt is too long: 210000 tokens > 200000 maximum", true],
    ["Your input exceeds the context window of this model.", true],
    ["You exceeded your usage limit.", false],
  ])("recognizes an overflow in: %s", (message, overflow) => {
    assert.equal(isContextOverflowMessage(message), overflow);
  });
});
