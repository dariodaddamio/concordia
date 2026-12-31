import { assert, describe, it } from "@effect/vitest";
import {
  OrchestrationV2Run,
  OrchestrationV2TurnItem,
  type OrchestrationV2TurnItem as TurnItem,
  ProviderInstanceId,
  RunId,
  ScheduledTaskId,
  ThreadId,
  TurnItemId,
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
const withhold = (text: string) =>
  text.replaceAll("s3cret", "[withheld]").replace(/BEGIN KEY[\s\S]*END KEY/u, "[withheld]");
const render = (
  items: ReadonlyArray<TurnItem>,
  budget = 64_000,
  runs: ReadonlyArray<OrchestrationV2Run> = [],
  board?: HandoffMapLiveState["board"],
  window?: number,
) =>
  renderHandoffMap({
    facts: handoffMapFacts({
      sourceThreadId: threadId,
      fromProviderInstanceId: ProviderInstanceId.make("a"),
      items,
      runs,
      redact: { text: withhold, command: withhold, output: (_command, output) => withhold(output) },
      settledIn: (text) => text.split("\n").filter((line) => /never|on hold/iu.test(line)),
    }),
    live: { ...live, ...(board === undefined ? {} : { board }) },
    budget,
    window,
    finish: (text) => text,
  });

describe("handoff map", () => {
  const inTurns = (turns: ReadonlyArray<ReadonlyArray<TurnItem>>) =>
    turns.flatMap((items, index) =>
      items.map((entry): TurnItem => ({ ...entry, runId: RunId.make(`run:${index + 1}`) })),
    );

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

  it("keeps a changed requirement from the middle of a long chat and counts what it leaves out", () => {
    const items = Array.from({ length: 700 }, (_, index) =>
      user(
        `u${index}`,
        index === 350 ? "Use euros instead of dollars" : `Adjust the spacing of part ${index}`,
      ),
    );
    const { text } = render(items)!;
    assert.match(text, /Use euros instead of dollars[\s\S]*spacing of part 699/);
    const left = /\[(\d+) messages left out/u.exec(text)!;
    const shown = text.match(/^\[\d+, earlier history\]/gmu)!.length;
    assert.equal(Number(left[1]) + shown, 700);
    assert.isAtMost(Buffer.byteLength(text), 32_000);
  });

  it.each([
    { window: 200_000, bytes: 32_000 },
    { window: 399_999, bytes: 32_000 },
    { window: 400_000, bytes: 64_000 },
  ])(
    "drops the oldest replies first in a map of $bytes bytes for $window tokens",
    ({ window, bytes }) => {
      const items = inTurns(
        Array.from({ length: 80 }, (_, index) => [
          user(`u${index}`, `Adjust part ${index + 1}`),
          command(`c${index}`, `pnpm test ${index}`, "output of a command"),
          agent(
            `a${index}`,
            `Reply ${index + 1}. ${"The part fits now. ".repeat(60)}END${index + 1}.`,
          ),
        ]),
      );
      const runs = Array.from({ length: 80 }, (_, index) => run(index + 1));
      const { text } = render(items, 64_000, runs, undefined, window)!;
      assert.isAtMost(Buffer.byteLength(JSON.stringify(text)), bytes);
      assert.isAbove(Buffer.byteLength(JSON.stringify(text)), bytes * 0.9);
      assert.notInclude(text, "output of a command");
      const shown = Array.from(text.matchAll(/END(\d+)\./gu), ([, turn]) => Number(turn));
      assert.deepEqual(
        shown,
        Array.from({ length: shown.length }, (_, at) => 81 - shown.length + at),
      );
      const left = /\[(\d+) older replies left out\. Read them .*thread_read\(/u.exec(text)!;
      assert.equal(Number(left[1]) + shown.length, 80);
      assert.include(text, `agent's replies: ${left[1]} older replies left out`);
      for (const { text: message } of items.filter((entry) => entry.type === "user_message"))
        assert.include(text, message);
    },
  );

  it("cuts the middle of a long paste before it leaves out a message", () => {
    const paste = (turn: number) =>
      `Read this log ${turn}\n${"a line of the log\n".repeat(1_500)}What broke in run ${turn}?`;
    const chat = (pastes: number) =>
      inTurns(
        Array.from({ length: 60 }, (_, index) => [
          user(
            `u${index}`,
            index > 1 && index < pastes + 2 ? paste(index) : `Adjust part ${index}`,
          ),
          agent(`a${index}`, `Part ${index} fits`),
        ]),
      );
    const runs = Array.from({ length: 60 }, (_, index) => run(index + 1));
    const one = render(chat(1), 64_000, runs)!.text;
    assert.notInclude(one, "messages left out");
    assert.match(
      one,
      /Read this log 2\n[\s\S]*\[cut here: [\d,]+ characters; read them with thread_read\([^\n]*"textOffset":\d+[^\n]*\n[\s\S]*What broke in run 2\?\n/u,
    );
    // Half a million characters fit in no map, and what is missing is counted.
    const many = render(chat(20), 64_000, runs, undefined, 1_000_000)!.text;
    const left = Number(/\[(\d+) messages? left out/u.exec(many)?.[1] ?? 0);
    assert.equal(many.match(/^\[\d+, turn \d+\]/gmu)!.length + left, 60);
    assert.include(many, "What broke in run 21?");
    // The newest replies say where the work stands, so neither pastes nor messages push them out.
    for (const text of [one, many])
      for (const part of [57, 58, 59])
        assert.match(text, new RegExp(`\\]\\nPart ${part} fits`, "u"));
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

    // Long messages leave no room for the older turns.
    const full = render(items, 64_000, runs)!.text;
    assert.isAtMost(Buffer.byteLength(full), 32_000);
    for (const turn of [1, 2, 9, 10, 12]) assert.include(full, message(turn));
    assert.include(full, "END12");
    assert.notInclude(full, "END10");
    assert.match(full, /Cut to fit: .*turn 10/);
    assert.match(full, /\[cut here: .*turn 10.*read (?:it|them) with thread_read\(/);
  });

  it("keeps rules, answers and holds from old turns, each once and without keys", () => {
    const rule = "Never delete the old accounts, s3cret or not";
    const items = Array.from({ length: 60 }, (_, index) => index + 1).flatMap((turn) =>
      [
        user(`u${turn}`, turn === 10 || turn === 20 ? `Go on.\n${rule}` : `Adjust part ${turn}`),
        ...(turn === 12
          ? [
              item("q12", {
                type: "user_input_request",
                requestId: "request:12",
                questions: [],
                questionAnswer: {
                  requestId: "request:12",
                  answers: { a: "Only in January" },
                  attachmentsByQuestionId: {},
                  questionTextById: { a: "When may the export move?" },
                },
              }),
            ]
          : []),
        agent(
          `a${turn}`,
          turn === 15
            ? "Done.\nBEGIN KEY\nnever-part-of-a-key\nEND KEY\nThe invoice job is on hold."
            : `Part ${turn} fits`,
        ),
      ].map((entry): TurnItem => ({ ...entry, runId: RunId.make(`run:${turn}`) })),
    );
    const { text } = render(
      items,
      32_000,
      Array.from({ length: 60 }, (_, index) => run(index + 1)),
    )!;
    assert.include(text, "[20, turn 20]\nGo on.\nNever delete the old accounts, [withheld] or not");
    assert.notMatch(text, /- t\d+ owner:/u);
    assert.notInclude(text, "never-part-of-a-key");
    assert.include(text, "- t12 agent asked: When may the export move? -> owner: Only in January");
    assert.equal(text.split("Only in January").length, 2);
    // The reply that says it stands in the map.
    assert.equal(text.split("The invoice job is on hold.").length, 2);
  });

  it("hides a key in an old answer before it shortens the answer", () => {
    const items = Array.from({ length: 5 }, (_, index) => index + 1).flatMap((turn) =>
      [
        user(`u${turn}`, `Adjust part ${turn}`),
        ...(turn === 1
          ? [
              item("q1", {
                type: "user_input_request",
                requestId: "request:1",
                questions: [],
                questionAnswer: {
                  requestId: "request:1",
                  answers: { a: `${"x".repeat(193)} s3cret and more` },
                  attachmentsByQuestionId: {},
                  questionTextById: { a: "Which key?" },
                },
              }),
            ]
          : []),
        agent(`a${turn}`, `Part ${turn} fits`),
      ].map((entry): TurnItem => ({ ...entry, runId: RunId.make(`run:${turn}`) })),
    );
    const { text } = render(
      items,
      64_000,
      Array.from({ length: 5 }, (_, index) => run(index + 1)),
    )!;
    assert.include(text, "- t1 agent asked: Which key?");
    assert.notInclude(text, "s3c");
  });

  const card = (id: string, question: string, answer?: string) =>
    item(id, {
      type: "user_input_request",
      requestId: `request:${id}`,
      status: answer === undefined ? "waiting" : "completed",
      questions: [{ id: "a", header: "Q", question, options: [] }],
      ...(answer === undefined
        ? {}
        : {
            questionAnswer: {
              requestId: `request:${id}`,
              answers: { a: answer },
              attachmentsByQuestionId: {},
              questionTextById: { a: question },
            },
          }),
    });

  it("tells every question with its answer once and what is still open", () => {
    const key = "BEGIN KEY\nabc123\ndef456\nEND KEY";
    const items = inTurns([
      [
        user("u1", `Is the old key ${key} still used?`),
        agent("a1", `I looked.\nThe old key ${key} is used by the importer.`),
      ],
      [
        user("u2", "Export the bills"),
        card("c2", "Which bank first?", "The savings bank"),
        agent("a2", "Exported. Shall I also rename the old files?"),
      ],
      [user("u3", "no, its fine"), agent("a3", "Left as they are.")],
      [user("u4", "Läuft der Export noch über den alten Server?"), agent("a4", "Nein. Er läuft.")],
      [user("u5", "請求書はどこに保存されますか"), agent("a5", "共有フォルダに保存されます。")],
      [user("u6", "why does the footer jump"), agent("a6", "I began to look")],
      [user("u7", 'Read `a ? b : c` and "is it?" in https://example.com/?q=1 aloud')],
      [
        {
          ...user("u8", "Is the build green?"),
          scheduledTaskId: ScheduledTaskId.make("nightly"),
        } as TurnItem,
        agent("a8", "It is green."),
      ],
      [user("u9", "Go on"), card("c9", "Delete the backups?"), agent("a9", "Waiting.")],
      ...Array.from({ length: 3 }, (_, index) => [
        user(`u1${index}`, `Adjust part ${index}`),
        agent(`a1${index}`, `Part ${index} fits`),
      ]),
    ]);
    const runs = Array.from({ length: 12 }, (_, index) => ({
      ...run(index + 1),
      ...(index === 5 ? { status: "interrupted" as const } : {}),
    }));
    const { text } = render(items, 64_000, runs, {
      entries: [
        { id: "b1", kind: "decision", turn: 3, text: "Bills stay as CSV", open: false },
        { id: "b2", kind: "question", turn: 2, text: "Who signs?", open: true },
      ],
      omitted: 0,
    })!;
    const [open, answered] = text
      .slice(text.indexOf("### Open"), text.indexOf("## What was settled"))
      .split("### Answered") as [string, string];
    assert.match(open, /t9 agent asked: Delete the backups\? \[no answer\]/u);
    assert.include(open, "- t6 owner asked: why does the footer jump [turn interrupted]");
    assert.include(open, "Who signs?");
    assert.include(answered, "- t2 agent asked: Which bank first? -> owner: The savings bank");
    assert.include(
      answered,
      "- t2 agent asked in its reply: Shall I also rename the old files? -> owner's next message: no, its fine",
    );
    assert.include(
      answered,
      "- t4 owner asked: Läuft der Export noch über den alten Server? -> reply: Nein. Er läuft.",
    );
    assert.include(
      answered,
      "- t5 owner asked: 請求書はどこに保存されますか -> reply: 共有フォルダに保存されます。",
    );
    assert.include(answered, "-> reply: I looked. The old key [withheld] is used by the importer.");
    assert.notMatch(open + answered, /t[78] owner asked/u);
    for (const once of ["The savings bank", "no, its fine", "Bills stay as CSV"])
      assert.equal(text.split(once).length, 2, once);
    assert.notMatch(text, /abc123|def456/u);
    // Every message of the owner stands in a short chat.
    for (const entry of items)
      if (entry.type === "user_message" && entry.scheduledTaskId === undefined)
        assert.include(text, withhold(entry.text));
    assert.notInclude(text, "messages left out");
  });

  it("tells a repeated question once, with the newest reply", () => {
    const { text } = render(
      inTurns([
        [user("u1", "Is the export done?"), agent("a1", "The export runs.")],
        [user("u2", "Go on"), agent("a2", "I did.")],
        [user("u3", "is the export done now??"), agent("a3", "The export is done.")],
        ...Array.from({ length: 3 }, (_, index) => [
          user(`v${index}`, `Adjust part ${index}`),
          agent(`w${index}`, `Part ${index} fits`),
        ]),
      ]),
      64_000,
      Array.from({ length: 6 }, (_, index) => run(index + 1)),
    )!;
    assert.include(
      text,
      "- t3 (first t1) owner asked: is the export done now?? -> reply: The export is done.",
    );
    assert.equal(text.split("owner asked").length, 2);
  });

  it("answers an old question of the owner beyond the replies it reads for the rest", () => {
    const items = inTurns(
      Array.from({ length: 260 }, (_, index) => [
        user(`u${index}`, index === 3 ? "Which bank pays first?" : `Adjust part ${index}`),
        agent(
          `a${index}`,
          index === 3
            ? "## Which bank pays first\n| Which bank | pays |\n|---|---|\nThe savings bank pays first."
            : `Part ${index} fits`,
        ),
      ]),
    );
    const runs = Array.from({ length: 260 }, (_, index) => run(index + 1));
    assert.include(
      render(items, 64_000, runs)!.text,
      "- t4 owner asked: Which bank pays first? -> reply: The savings bank pays first.",
    );
  });

  it("keeps an early refusal and stays within its size in a long chat", () => {
    const items = inTurns(
      Array.from({ length: 300 }, (_, index) => [
        user(
          `u${index}`,
          index === 4
            ? "Never send the newsletter without me"
            : index % 3 === 0
              ? "eta?"
              : `Could you adjust the spacing of part ${index} so that it fits the others?`,
        ),
        ...(index % 5 === 0
          ? [card(`c${index}`, `Which size for ${index}?`, "Large ".repeat(40))]
          : []),
        agent(`a${index}`, `Part ${index} fits. ${"The spacing is even now. ".repeat(60)}`),
      ]),
    );
    const runs = Array.from({ length: 300 }, (_, index) => run(index + 1));
    for (const budget of [64_000, 12_000, 5_000]) {
      const { text } = render(items, budget, runs)!;
      assert.include(text, "[5, turn 5] Never send the newsletter without me");
      assert.isAtMost(Buffer.byteLength(JSON.stringify(text)), Math.min(budget, 32_000));
    }
  });

  it("still renders what an older version stored", () => {
    const place = { turn: 1, threadId, itemId: TurnItemId.make("item:u1") };
    const message = { ...place, text: "Use CSV", length: 7 };
    const { text } = renderHandoffMap({
      facts: {
        sourceThreadId: threadId,
        fromProviderInstanceId: ProviderInstanceId.make("a"),
        turnCount: 1,
        firstMessages: [message],
        lastMessages: [],
        messageCount: 1,
        lastReply: null,
        lastError: null,
        settled: [{ turn: 1, by: "answer", text: "Which bank? -> The savings bank" }],
        index: [{ ...place, request: "Use CSV", reply: "Done", files: 0, commands: 0 }],
        files: [],
        fileCount: 0,
        doNotRepeat: [],
        doNotRepeatCount: 0,
      },
      live,
      budget: 32_000,
      finish: (map) => map,
    })!;
    assert.include(text, "[1, turn 1] Use CSV");
    assert.include(text, "- t1 owner's answer: Which bank? -> The savings bank");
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
    ["cat > notes.md <<'E'\nnpm publish\nE", undefined],
    ["cat > notes.md <<E\ntext\nE\ngit push", "push"],
    ["ssh host bash <<E\nnpm run deploy\nE", "deploy"],
    ["pnpm test", undefined],
    ["npm publish --dry-run", undefined],
    ["cd app && grep -rn deploy src", undefined],
    ['cd app && git commit -m "deploy notes"', undefined],
    ["cd app && npm publish", "deploy"],
    ["cat <<<yes\nnpm publish", "deploy"],
    ['echo "done; deploy next" >> notes.md', undefined],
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
