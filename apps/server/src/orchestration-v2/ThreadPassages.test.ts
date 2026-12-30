import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, describe, it } from "@effect/vitest";
import {
  EventId,
  MessageId,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
  ProjectId,
  ProviderInstanceId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@concordia/contracts";
import {
  handoffMapFacts,
  renderHandoffMap,
  UNKNOWN_LIVE_STATE,
} from "@concordia/provider-core/server/handoffMap";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as EventStore from "./EventStore.ts";
import { historyRedaction } from "./historyRedaction.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

const layerTest = Layer.mergeAll(
  EventStore.layer,
  ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layerDigest)),
).pipe(Layer.provideMerge(SqlitePersistence.layerMemory));

const providerInstanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId: providerInstanceId, model: "model-a" };
const at = (minute: number) => DateTime.makeUnsafe(Date.UTC(2026, 8, 27, 0, minute));
const chat = ThreadId.make("thread:chat");

const thread = (
  id: ThreadId,
  parent?: { readonly run: RunId; readonly sideChat?: true },
): OrchestrationV2DomainEvent => ({
  id: EventId.make(`created:${id}`),
  type: "thread.created",
  threadId: id,
  occurredAt: at(30),
  payload: {
    createdBy: "user",
    creationSource: "web",
    id,
    projectId: ProjectId.make("project:chat"),
    title: id,
    providerInstanceId,
    modelSelection,
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage:
      parent === undefined
        ? { parentThreadId: null, relationshipToParent: null, rootThreadId: id }
        : {
            parentThreadId: chat,
            relationshipToParent: "fork",
            rootThreadId: chat,
            ...(parent.sideChat === undefined ? {} : { sideChat: true }),
          },
    forkedFrom: parent === undefined ? null : { type: "run", threadId: chat, runId: parent.run },
    createdAt: at(30),
    updatedAt: at(30),
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
    deletedAt: null,
  },
});

const runOf = (owner: ThreadId, turn: number) => RunId.make(`run:${owner}:${turn}`);
const run = (
  owner: ThreadId,
  turn: number,
  status: OrchestrationV2Run["status"] = "completed",
  type: "run.created" | "run.updated" = "run.created",
): OrchestrationV2DomainEvent => ({
  id: EventId.make(`${type}:${owner}:${turn}:${status}`),
  threadId: owner,
  occurredAt: at(turn),
  type,
  payload: {
    id: runOf(owner, turn),
    threadId: owner,
    ordinal: turn,
    providerInstanceId,
    modelSelection,
    providerThreadId: null,
    userMessageId: MessageId.make(`message:${owner}:${turn}`),
    rootNodeId: null,
    activeAttemptId: null,
    status,
    requestedAt: at(turn),
    startedAt: at(turn),
    completedAt: status === "running" ? null : at(turn),
    checkpointId: null,
    contextHandoffId: null,
  },
});

type Said =
  | { readonly user: string; readonly from?: ThreadId }
  | { readonly agent: string }
  | { readonly command: string; readonly output: string; readonly exitCode?: number }
  | { readonly asked: string; readonly answer: string };

const itemOf = (
  owner: ThreadId,
  turn: number,
  position: number,
  said: Said,
  minute = turn,
): OrchestrationV2TurnItem => {
  const id = `${owner}:${turn}:${position}`;
  const base = {
    id: TurnItemId.make(id),
    threadId: owner,
    runId: runOf(owner, turn),
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: turn * 100 + position,
    status: "completed" as const,
    title: null,
    startedAt: at(turn),
    completedAt: at(turn),
    updatedAt: at(minute),
  };
  if ("user" in said)
    return {
      ...base,
      type: "user_message",
      messageId: MessageId.make(id),
      text: said.user,
      inputIntent: "turn_start",
      attachments: [],
      ...(said.from === undefined
        ? { createdBy: "user", creationSource: "web" }
        : { createdBy: "agent", creationSource: "mcp", senderThreadId: said.from }),
    };
  if ("agent" in said)
    return {
      ...base,
      type: "assistant_message",
      messageId: MessageId.make(id),
      text: said.agent,
      streaming: false,
    };
  if ("command" in said)
    return {
      ...base,
      type: "command_execution",
      input: said.command,
      output: said.output,
      exitCode: said.exitCode ?? 0,
    };
  return {
    ...base,
    type: "user_input_request",
    requestId: RuntimeRequestId.make(`request:${id}`),
    questions: [
      { id: "q", header: "Choice", question: said.asked, options: [], multiSelect: false },
    ],
    questionAnswer: {
      requestId: `request:${id}`,
      questionTextById: { q: said.asked },
      answers: { q: said.answer },
      attachmentsByQuestionId: {},
    },
  };
};

const commit = Effect.fn("ThreadPassagesTest.commit")(function* (
  events: ReadonlyArray<OrchestrationV2DomainEvent>,
) {
  const store = yield* EventStore.EventStoreV2;
  const projection = yield* ProjectionStore.ProjectionStoreV2;
  yield* store.append({ events });
  yield* Effect.forEach(events, projection.apply, { discard: true });
});

const putItem = (payload: OrchestrationV2TurnItem) =>
  commit([
    {
      id: EventId.make(`item:${payload.id}:${DateTime.toEpochMillis(payload.updatedAt)}`),
      threadId: payload.threadId,
      occurredAt: at(1),
      type: "turn-item.updated",
      payload,
    },
  ]);

const say = Effect.fn("ThreadPassagesTest.say")(function* (
  owner: ThreadId,
  turns: ReadonlyArray<ReadonlyArray<Said>>,
) {
  for (const [index, items] of turns.entries()) {
    yield* commit([run(owner, index + 1)]);
    for (const [position, said] of items.entries())
      yield* putItem(itemOf(owner, index + 1, position, said));
  }
});

const search = Effect.fn("ThreadPassagesTest.search")(function* (
  query: string,
  threadId = chat,
  withoutMessagesOf?: RunId,
) {
  const projection = yield* ProjectionStore.ProjectionStoreV2;
  return yield* projection.searchPassages({ threadId, query, withoutMessagesOf });
});
const textOf = (result: Effect.Success<ReturnType<typeof search>>) =>
  [...result.passages, ...result.settled].map((passage) => passage.text).join("\n");

describe("search inside a chat", () => {
  it.effect("shows a fork its parent only up to the fork point, and no turn that was undone", () =>
    Effect.gen(function* () {
      yield* commit([thread(chat)]);
      yield* say(chat, [
        [{ user: "The importer must keep zebra rows in order" }],
        [{ user: "Never sort zebra rows by date" }],
        [{ user: "After all, delete every zebra row" }],
      ]);
      const fork = ThreadId.make("thread:fork");
      const sideChat = ThreadId.make("thread:side");
      yield* commit([
        thread(fork, { run: runOf(chat, 2) }),
        thread(sideChat, { run: runOf(chat, 2), sideChat: true }),
      ]);
      yield* say(fork, [[{ user: "In the fork, zebra rows get a color" }]]);
      yield* say(sideChat, [[{ user: "Aside: what is a zebra row?" }]]);

      const forked = yield* search("zebra row", fork);
      assert.include(textOf(forked), "keep zebra rows");
      assert.include(textOf(forked), "Never sort zebra rows");
      assert.include(textOf(forked), "get a color");
      assert.notInclude(textOf(forked), "delete every zebra row");
      assert.sameMembers(
        forked.passages.map((passage) => `${passage.turn} ${passage.fromParent ?? false}`),
        ["1 false", "1 true", "2 true"],
      );
      assert.equal(textOf(yield* search("zebra row", sideChat)).match(/zebra/gu)?.length, 2);

      // The first search left its words in memory; a turn that is undone afterwards must go.
      assert.include(textOf(yield* search("zebra row")), "delete every zebra row");
      yield* commit([run(chat, 3, "rolled_back", "run.updated")]);
      const undone = textOf(yield* search("zebra row"));
      assert.notInclude(undone, "delete every zebra row");
      assert.include(undone, "Never sort zebra rows");

      // Each passage leads back to its place through the positions thread_read uses.
      const projection = yield* ProjectionStore.ProjectionStoreV2;
      for (const passage of forked.passages) {
        const { items } = yield* projection.getTimelinePage(fork, {
          afterPosition: passage.afterPosition!,
          view: "activity",
          limit: 1,
        });
        assert.include(
          items[0]?.item.type === "user_message" ? items[0].item.text : "",
          passage.text,
        );
      }
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("neither shows nor finds credentials, and a map hides the same ones", () =>
    Effect.gen(function* () {
      // Built from parts, so that no secret scanner takes these made-up values for real ones.
      const token = ["ghp", "_", "a1B2c3D4e5F6a7B8c9D0e1F2a3B4c5D6e7F8"].join("");
      yield* commit([thread(chat)]);
      const turn: ReadonlyArray<Said> = [
        { user: `Use ${token} for the release upload` },
        {
          command: `curl -H "Authorization: Bearer ${token}" https://example.com/release`,
          output: `${"release line\n".repeat(200)}DB_PASSWORD=correct-horse\nrelease uploaded`,
        },
        { command: "cat .env", output: "PLAIN=release-battery-staple", exitCode: 1 },
        { asked: "Which release key?", answer: `Take ${token}` },
        {
          agent: `The release hook is https://example.com/v1/hooks/0123456789abcdef/build/hookSecretToken`,
        },
      ];
      yield* say(chat, [turn]);
      const map = renderHandoffMap({
        facts: handoffMapFacts({
          sourceThreadId: chat,
          fromProviderInstanceId: providerInstanceId,
          items: turn.map((said, position) => itemOf(chat, 1, position, said)),
          runs: [],
          redact: historyRedaction,
          settledIn: (text) => [text],
        }),
        live: UNKNOWN_LIVE_STATE,
        budget: 64_000,
        finish: (text) => text,
      })!.text;
      assert.include(map, "for the release upload");
      const found = textOf(yield* search("release upload key hook"));
      assert.include(found, "release uploaded");
      assert.include(textOf(yield* search("env")), "[output withheld]");
      for (const secret of [token.slice(4), "correct-horse", "battery-staple", "hookSecretToken"]) {
        assert.notInclude(found, secret);
        assert.notInclude(map, secret);
        assert.notInclude(textOf(yield* search(secret)), "[REDACTED]");
      }
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect.each([
    ["German compound", "Die Datenbankmigration läuft nur nachts", "Migration Datenbank"],
    ["German umlaut typed without", "Der Schlüssel für die Übergabe liegt bereit", "SCHLUSSEL"],
    ["Chinese", "我们决定不使用红色按钮，因为看不清楚", "红色按钮"],
    ["Japanese", "請求書の書き出しはCSVだけにする", "請求書 書き出し"],
    ["Korean with an ending", "결제 서버를 다시 시작하지 마세요", "서버 결제"],
    ["Arabic without its vowel marks", "لا تَحذِف التقارير القديمة أبداً", "تحذف التقارير"],
    ["Hebrew", "אל תמחק את הדוחות הישנים", "הדוחות"],
    ["Russian ending", "Отчёты отправлять только вручную", "отчеты"],
    [
      "path by its file name",
      "See apps/shop/src/export/CustomerExport.test.ts:42",
      "customerexport.test.ts",
    ],
    ["part of a camel case name", "renamed to parseInvoiceTotal()", "invoice"],
    ["branch", "Work goes on fix/tax-rounding", "fix/tax-rounding"],
    ["name with symbols", "The parser is written in C++ and not C#", "C++"],
    ["flag", "Run it with --no-verify-ssl", "--no-verify-ssl"],
  ] as const)("finds %s", ([, text, query]) =>
    Effect.gen(function* () {
      yield* commit([thread(chat)]);
      yield* say(chat, [
        [{ user: "Bitte schau dir das Menü an / please look at the menu" }],
        [{ agent: text }],
        [{ user: "メニューを見てください 메뉴를 봐 주세요 请看菜单 انظر إلى القائمة" }],
      ]);
      const { passages } = yield* search(query);
      assert.equal(passages[0]?.text, text);
      assert.lengthOf(passages, 1);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("lists apart what the owner ruled and what is done, and who said it", () =>
    Effect.gen(function* () {
      const other = ThreadId.make("thread:other");
      yield* commit([thread(chat)]);
      yield* say(chat, [
        [{ user: "Look at the newsletter. Leave the newsletter footer as it is." }],
        [
          { user: "Send the newsletter without images", from: other },
          { agent: "The newsletter template has three parts. I rejected a newsletter carousel." },
          { command: "git push origin newsletter", output: "done" },
          { command: "cat newsletter.md", output: "Hello" },
        ],
        [{ asked: "Newsletter on Mondays?", answer: "No, on Thursdays" }],
        [{ user: "Is the newsletter footer done?" }],
      ]);
      yield* commit([
        {
          id: EventId.make("board"),
          threadId: chat,
          occurredAt: at(3),
          type: "thread.board-updated",
          payload: {
            board: { open: 0, answered: 0, decided: 2, removed: 0, last: 2, revision: 1 },
            entries: [
              { id: "D1", text: "Newsletter goes to subscribers only", run: 3 },
              { id: "D2", text: "Newsletter idea of a turn that is gone", run: 9 },
            ].map(({ id, text, run: turn }) => ({
              id,
              kind: "decision",
              text,
              createdAt: DateTime.formatIso(at(3)),
              updatedAt: DateTime.formatIso(at(3)),
              answer: { at: DateTime.formatIso(at(3)), runId: runOf(chat, turn) },
            })),
          },
        } as OrchestrationV2DomainEvent,
      ]);
      const { settled } = yield* search("newsletter", chat, runOf(chat, 4));
      assert.sameDeepMembers(
        settled.map(({ turn, by, text }) => [turn, by, text]),
        [
          [1, "user", "Look at the newsletter."],
          [1, "user", "Leave the newsletter footer as it is."],
          [2, "agent", "I rejected a newsletter carousel."],
          [2, "command, push", "git push origin newsletter (exit code 0)"],
          [3, "user, answer to a question", "Newsletter on Mondays? -> No, on Thursdays"],
          [3, "board, decided", "Newsletter goes to subscribers only"],
        ],
      );
      const { passages } = yield* search("newsletter images");
      assert.equal(passages[0]?.by, `agent in chat ${other}`);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("finds the text an item has now, and stays within its size", () =>
    Effect.gen(function* () {
      yield* commit([thread(chat)]);
      yield* say(chat, [
        [{ agent: "The walrus is on" }],
        ...Array.from({ length: 12 }, (_, turn) => [
          {
            user: `walrus ${turn} ${Array.from({ length: 200 }, (_, n) => `w${turn}x${n}`).join(" ")}`,
          },
        ]),
      ]);
      assert.include(textOf(yield* search("walrus on")), "walrus");
      yield* putItem(itemOf(chat, 1, 0, { agent: "The tortoise is on" }, 50));
      assert.equal((yield* search("tortoise")).passages[0]?.text, "The tortoise is on");
      const { passages, settled } = yield* search("walrus");
      assert.notInclude(textOf({ passages, settled }), "The walrus is on");
      assert.isAtMost(JSON.stringify(passages).length, 3_010);
      assert.isAtMost(JSON.stringify(settled).length, 1_610);
    }).pipe(Effect.provide(layerTest)),
  );
});
