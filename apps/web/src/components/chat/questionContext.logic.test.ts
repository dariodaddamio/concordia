import {
  MessageId,
  NodeId,
  ProviderInstanceId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2TurnItem,
} from "@concordia/contracts";
import { textDigest } from "@concordia/shared/textDigest";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { clarificationReplies, selectQuestionContext } from "./questionContext.logic";

type Input = Parameters<typeof selectQuestionContext>[0];
type Projection = NonNullable<Input["projection"]>;

const requestId = RuntimeRequestId.make("request");
const chat = ThreadId.make("chat");
const runId = RunId.make("run");
const loaded: Input["history"] = { hasMoreHistory: false, loading: false, error: null };
const long = "The migration drops two columns. ".repeat(12).trim();

const at = (minute: number) =>
  DateTime.makeUnsafe(Date.parse("2026-12-20T23:00:00.000Z") + minute * 60_000);

interface Row {
  readonly minute: number;
  /** Its place in the chat, when that is not its minute. */
  readonly ordinal?: number;
  readonly from: "owner" | "agent" | "otherAgent" | "sent";
  readonly text: string;
  readonly threadId?: ThreadId;
  readonly runId?: RunId;
  /** When its text last changed, when that is not when it was written. */
  readonly changed?: number;
  /** The message came with the snapshot, but its row did not. */
  readonly rowMissing?: true;
}

const idOf = (text: string) => MessageId.make(`message ${text.trim()}`);

const message = (row: Row): OrchestrationV2ConversationMessage => ({
  id: idOf(row.text),
  threadId: row.threadId ?? chat,
  runId: row.runId ?? runId,
  nodeId: null,
  role: row.from === "agent" ? "assistant" : "user",
  createdBy: row.from === "owner" ? "user" : "agent",
  creationSource: row.from === "agent" ? "provider" : "web",
  text: row.text,
  attachments: [],
  streaming: false,
  createdAt: at(row.minute),
  updatedAt: at(row.changed ?? row.minute),
});

/** A chat whose agent asks at minute 30, by default. A row's ordinal is its minute. */
function ask(
  rows: ReadonlyArray<Row>,
  history: Partial<Input["history"]> = {},
  projection: Partial<Projection> = {},
  asked: {
    readonly minute?: number;
    readonly ordinal?: number;
    /** The message, and what it said when the agent asked. */
    readonly recorded?: ReadonlyArray<readonly [text: string, written: string]>;
  } = {},
) {
  const { minute: askedMinute = 30, ordinal: askedOrdinal = 30 } = asked;
  const base = {
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    status: "completed" as const,
    title: null,
    completedAt: null,
  };
  const turnItems = rows.flatMap((row): OrchestrationV2TurnItem[] => {
    if (row.rowMissing) return [];
    const { id: messageId, threadId, runId, text, createdAt } = message(row);
    const item = {
      ...base,
      id: TurnItemId.make(messageId),
      threadId,
      runId,
      ordinal: row.ordinal ?? row.minute,
      startedAt: createdAt,
      updatedAt: createdAt,
      messageId,
      text,
    };
    if (row.from === "sent") {
      return [
        {
          ...item,
          completedAt: createdAt,
          type: "dynamic_tool",
          toolName: "mcp__concordia__send_to_user",
          input: null,
          output: { sentMessage: text },
        },
      ];
    }
    return row.from === "agent"
      ? [{ ...item, type: "assistant_message", streaming: false }]
      : [
          {
            ...item,
            type: "user_message",
            createdBy: row.from === "owner" ? "user" : "agent",
            creationSource: "web",
            inputIntent: "turn_start",
            attachments: [],
          },
        ];
  });
  turnItems.push({
    ...base,
    id: TurnItemId.make("question"),
    threadId: chat,
    runId,
    ordinal: askedOrdinal,
    status: "waiting",
    startedAt: at(askedMinute),
    updatedAt: at(askedMinute),
    type: "user_input_request",
    requestId,
    questions: [],
    ...(asked.recorded === undefined
      ? {}
      : {
          precedingMessages: asked.recorded.map(([text, written]) => ({
            messageId: idOf(text),
            end: written.length,
            digest: textDigest(written),
          })),
        }),
  });
  return selectQuestionContext({
    projection: {
      messages: rows.filter((row) => row.from !== "sent").map(message),
      runs: [],
      turnItems,
      visibleTurnItems: [],
      ...projection,
    },
    history: { ...loaded, ...history },
    question: { requestId, createdAt: DateTime.formatIso(at(askedMinute)) },
  });
}

const texts = (context: ReturnType<typeof ask>) =>
  context._tag === "messages" ? context.messages.map(({ text }) => text) : context._tag;

const run = (
  id: RunId,
  status: OrchestrationV2ThreadProjection["runs"][number]["status"],
  prompt: string,
  startedAt: DateTime.Utc | null = at(0),
): OrchestrationV2ThreadProjection["runs"][number] => ({
  id,
  threadId: chat,
  ordinal: 1,
  providerInstanceId: ProviderInstanceId.make("codex"),
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
  providerThreadId: null,
  userMessageId: idOf(prompt),
  rootNodeId: NodeId.make("root"),
  activeAttemptId: null,
  status,
  requestedAt: at(0),
  startedAt,
  completedAt: null,
  contextHandoffId: null,
  checkpointId: null,
});

const owner = (minute: number, text = "Clean up the database"): Row => ({
  minute,
  from: "owner",
  text,
});
const agent = (minute: number, text: string): Row => ({ minute, from: "agent", text });

describe("messages", () => {
  it("gives the last message with its id and time", () => {
    expect(ask([owner(0), agent(10, "Older"), agent(20, long)])).toEqual({
      _tag: "messages",
      messages: [{ id: idOf(long), text: long, createdAt: "2026-12-20T23:20:00.000Z" }],
    });
    expect(
      texts(
        ask(
          [owner(0), agent(10, "Older"), { minute: 20, from: "sent", text: long }],
          {},
          {},
          { recorded: [["Older", "Older"]] },
        ),
      ),
    ).toEqual([long]);
  });

  it.each([
    [
      "joins a short message to the one before it",
      [agent(10, long), agent(20, "Ready.")],
      [long, "Ready."],
    ],
    [
      "keeps joining until there is enough text",
      [agent(5, "Too old"), agent(10, long), agent(15, "One."), agent(20, "Two.")],
      [long, "One.", "Two."],
    ],
    [
      "stops at the owner's last message",
      [agent(10, long), owner(15, "Go on"), agent(20, "Ready.")],
      ["Ready."],
    ],
    [
      "does not stop at a message another agent sent",
      [agent(10, long), { ...owner(15, "Task finished"), from: "otherAgent" }, agent(20, "Ready.")],
      [long, "Ready."],
    ],
    ["ignores a message after the question", [agent(20, long), agent(40, "Meanwhile")], [long]],
    ["skips a message without text", [agent(10, long), agent(20, " \n")], [long]],
    [
      "reads only the chat that asked",
      [agent(10, long), { ...agent(20, "From the side chat"), threadId: ThreadId.make("side") }],
      [long],
    ],
  ] satisfies ReadonlyArray<readonly [string, ReadonlyArray<Row>, ReadonlyArray<string>]>)(
    "%s",
    (_name, rows, expected) => {
      expect(texts(ask([owner(0), ...rows]))).toEqual(expected);
    },
  );

  it("tells by its place whether a message of the question's own millisecond came after it", () => {
    const between = "The second question is about the rollout. ".repeat(10).trim();
    const rows = [
      owner(0),
      { ...agent(29, long), ordinal: 29 },
      { ...agent(30, between), ordinal: 31 },
    ];
    expect(texts(ask(rows, {}, {}, { ordinal: 30 }))).toEqual([long]);
    // Its place is before the second question, but its last change need not be.
    expect(texts(ask(rows, {}, {}, { ordinal: 32 }))).toBe("unresolved");
  });

  it("does not guess where a message without a place and with the question's time belongs", () => {
    const placeless: Row = { ...agent(30, "Same millisecond"), rowMissing: true };
    expect(texts(ask([owner(0), agent(10, long), placeless]))).toBe("unresolved");
    expect(texts(ask([owner(0), agent(10, long), placeless], { hasMoreHistory: true }))).toBe(
      "notLoaded",
    );
  });

  it("keeps the text the agent had written when it asked", () => {
    const grown = "Ready. Meanwhile I found a third column.";
    const rows = [owner(0), agent(10, long), { ...agent(20, grown), changed: 40 }];
    const recorded = [
      [long, long],
      [grown, "Ready."],
    ] as const;
    expect(texts(ask(rows, {}, {}, { recorded }))).toEqual([long, "Ready."]);
    // Rows do not matter once the server wrote down which messages it was.
    expect(texts(ask(rows, { hasMoreHistory: true }, {}, { recorded }))).toEqual([long, "Ready."]);
    expect(texts(ask(rows, {}, {}, { recorded: [] }))).toBe("none");
    const missing = [["Not here", "Not here"]] as const;
    expect(texts(ask(rows, { hasMoreHistory: true }, {}, { recorded: missing }))).toBe("notLoaded");
    expect(texts(ask(rows, {}, {}, { recorded: missing }))).toBe("unresolved");
  });

  it.each([
    ["an append", "Drop both columns. Then deploy.", ["Drop both columns."]],
    ["a shorter rewrite", "Keep both.", "unresolved"],
    ["a rewrite of the same length", "Keep both columns.", "unresolved"],
    ["a longer rewrite", "Keep both columns and add a third.", "unresolved"],
  ])("tells whether %s after the question left its text alone", (_name, now, expected) => {
    const rows = [owner(0), { ...agent(20, now), changed: 40 }];
    expect(texts(ask(rows, {}, {}, { recorded: [[now, "Drop both columns."]] }))).toEqual(expected);
  });

  it("leaves out an earlier message that was rewritten after the question", () => {
    const rows = [owner(0), agent(10, "Rewritten since."), agent(20, "Ready.")];
    const recorded = [
      ["Rewritten since.", "The first text."],
      ["Ready.", "Ready."],
    ] as const;
    expect(texts(ask(rows, {}, {}, { recorded }))).toEqual(["Ready."]);
  });

  it("claims no text that changed after a question without a record", () => {
    const grown = { ...agent(20, "Ready. And more."), changed: 40 };
    expect(texts(ask([owner(0), agent(10, long), grown], { hasMoreHistory: true }))).toBe(
      "unresolved",
    );
    // An append in the question's own millisecond can be from before or after it.
    const tied = { ...agent(20, "Ready. And more."), changed: 30 };
    expect(texts(ask([owner(0), agent(10, long), tied]))).toBe("unresolved");
    const last = agent(25, "Shall I?");
    expect(texts(ask([owner(0), grown, last]))).toEqual(["Shall I?"]);
  });

  it("does not stop at a message that still waits in the queue", () => {
    const queued: Row = {
      ...owner(20, "Then deploy"),
      runId: RunId.make("queued"),
      rowMissing: true,
    };
    const rows = [owner(0), agent(10, long), queued];
    const runs = [run(RunId.make("queued"), "queued", "Then deploy", null)];
    expect(texts(ask(rows, {}, { runs }))).toEqual([long]);
  });

  it("leaves out what an undone run wrote", () => {
    const undone = RunId.make("undone");
    const rows = [owner(0), agent(10, long), { ...agent(20, "Undone"), runId: undone }];
    const runs = [run(undone, "rolled_back", "Undone prompt")];
    expect(texts(ask(rows, {}, { runs }))).toEqual([long]);
  });
});

describe("states", () => {
  const gaps = [{ seamItemId: "seam", ordinal: 25, afterOrdinal: 0, cursor: "cursor" }];

  it("is none when the agent wrote nothing since the owner's message", () => {
    expect(texts(ask([agent(5, long), owner(10)], { hasMoreHistory: true }))).toBe("none");
    expect(texts(ask([]))).toBe("none");
  });

  it.each([
    [{ hasMoreHistory: true }, { _tag: "notLoaded" }],
    [{ hasMoreHistory: true, loading: true }, { _tag: "loading" }],
    [{ hasMoreHistory: true, error: "Could not load history." }, { _tag: "failed" }],
    [{ gaps }, { _tag: "notLoaded", gapSeamItemId: "seam" }],
    [{ gaps, loading: true }, { _tag: "loading" }],
    [
      { gaps, error: "Could not load history." },
      { _tag: "failed", gapSeamItemId: "seam" },
    ],
  ] satisfies ReadonlyArray<readonly [Partial<Input["history"]>, unknown]>)(
    "reports rows that are not loaded: %o",
    (history, expected) => {
      expect(ask("gaps" in history ? [owner(0)] : [], history)).toEqual(expected);
    },
  );

  it("is loading before the chat arrives", () => {
    const question = { requestId, createdAt: DateTime.formatIso(at(30)) };
    expect(selectQuestionContext({ projection: null, history: loaded, question })).toEqual({
      _tag: "loading",
    });
  });

  it("does not offer an older message from above the skipped rows", () => {
    expect(texts(ask([agent(0, long)], { gaps }))).toBe("notLoaded");
  });

  it("trusts the last reply the server sent for the open run, even without its row", () => {
    const rows: Row[] = [{ ...agent(20, "Ready."), rowMissing: true }];
    const open = { runs: [run(runId, "waiting", "Clean up the database")] };
    expect(texts(ask([owner(0), ...rows], { gaps }, open))).toEqual(["Ready."]);
    expect(texts(ask([owner(0)], { gaps }, open))).toBe("none");
    // A later reply is the last one now, so the one before the question can be missing.
    expect(texts(ask([owner(0), agent(40, "Later")], { gaps }, open))).toBe("notLoaded");
  });
});

const sentItem = (row: Row): OrchestrationV2TurnItem => ({
  id: TurnItemId.make(row.text),
  threadId: chat,
  runId,
  nodeId: null,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal: row.minute,
  status: "completed",
  title: null,
  startedAt: at(row.minute),
  completedAt: at(row.changed ?? row.minute),
  updatedAt: at(row.changed ?? row.minute),
  type: "dynamic_tool",
  toolName: "mcp__concordia__send_to_user",
  input: null,
  output: { sentMessage: row.text },
});

it("finds the reply to a question back however the agent sent it", () => {
  const window = (anchor?: { readonly messageId: string; readonly end: number }) => ({
    after: DateTime.toEpochMillis(at(10)),
    before: DateTime.toEpochMillis(at(20)),
    ...(anchor === undefined ? {} : { anchor }),
  });
  const replies = (rows: ReadonlyArray<Row>, anchor?: { messageId: string; end: number }) =>
    clarificationReplies(
      {
        messages: rows.filter(({ from }) => from !== "sent").map(message),
        turnItems: rows.filter(({ from }) => from === "sent").map(sentItem),
      },
      window(anchor),
    );
  const before = agent(5, "I compared both ways.");
  const lead: Row = agent(11, "I look at it.");
  const outro: Row = agent(14, "I show you the card again.");
  const all = [lead.text, long, outro.text];
  expect(replies([before, lead, { minute: 12, from: "sent", text: long }, outro])).toEqual(all);
  expect(replies([before, lead, agent(12, long), outro])).toEqual(all);
  const short: Row = { minute: 13, from: "sent", text: "Yes, it is free." };
  expect(replies([agent(12, long), short])).toEqual([long, short.text]);
  // Two sent at once: the short one can arrive first.
  const slow: Row = { minute: 12, changed: 14, from: "sent", text: long };
  expect(replies([slow, short])).toEqual([long, short.text]);
  expect(replies([agent(11, short.text), agent(12, long), short])).toEqual([long, short.text]);
  // The agent went on writing in the message that was open when the question came.
  const open = { ...agent(5, `Two ways. ${long}`), changed: 12 };
  expect(replies([open], { messageId: idOf(open.text), end: 9 })).toEqual([long]);
  expect(replies([before])).toEqual([]);
});
