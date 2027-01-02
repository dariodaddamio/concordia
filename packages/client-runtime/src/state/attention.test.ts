import {
  EnvironmentId,
  MessageId,
  type OrchestrationV2ThreadShell,
  ProviderInstanceId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@concordia/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { deriveAnsweredEntries, deriveAttentionList, withoutFailedAnswers } from "./attention.ts";
import { deriveFinishedWork, finishedWorkMarks } from "./finishedWork.ts";
import { type PendingSubagentRequest, presentThreadShell } from "./models.ts";
import { v2ThreadShell } from "./orchestrationV2TestFixtures.ts";

const NOW = Date.parse("2026-06-20T12:00:00.000Z");
const at = (minutesAgo: number) => DateTime.makeUnsafe(NOW - minutesAgo * 60_000);

const thread = (
  id: string,
  shell: Partial<OrchestrationV2ThreadShell>,
  environment = "local",
  subagentRequest: PendingSubagentRequest | null = null,
) =>
  presentThreadShell(
    EnvironmentId.make(environment),
    { ...v2ThreadShell, id: ThreadId.make(id), title: id, ...shell },
    subagentRequest,
  );

const asks = (minutesAgo: number, kind: "user_input" | "command" = "user_input") => ({
  status: "running" as const,
  activityRunStatus: "running" as const,
  latestRunId: RunId.make("run"),
  pendingRuntimeRequest: {
    id: RuntimeRequestId.make(`request-${minutesAgo}`),
    kind,
    createdAt: at(minutesAgo),
  },
});
const failed = (minutesAgo: number) => ({
  status: "failed" as const,
  latestRunId: RunId.make("run"),
  latestRunCompletedAt: at(minutesAgo),
  lastError: "Boom",
});
const childOf = (parent: string) => ({
  lineage: {
    rootThreadId: ThreadId.make(parent),
    parentThreadId: ThreadId.make(parent),
    relationshipToParent: "subagent" as const,
  },
});

const list = (threads: ReadonlyArray<ReturnType<typeof thread>>) =>
  deriveAttentionList(threads, NOW).items.map((item) => `${item.kind} ${item.title}`);

describe("deriveAttentionList", () => {
  it("lists every machine's waits, longest first, with failures after them", () => {
    expect(
      list([
        thread("broken", failed(90)),
        thread("quiet", {}),
        thread("new question", asks(1)),
        thread("old approval", asks(30, "command"), "remote"),
        thread("limited", { ...failed(10), lastErrorClass: "usage_limit" }),
        thread("flagged", {
          attentionFlags: [
            { id: "flag", text: "Renew the card", createdAt: DateTime.formatIso(at(5)) },
          ],
        }),
      ]),
    ).toEqual([
      "approval old approval",
      "limit limited",
      "flag flagged",
      "question new question",
      "failed broken",
    ]);
  });

  it("drops a failure once a later run works or succeeds, or the chat is settled", () => {
    expect(
      list([
        thread("retrying", { ...failed(5), status: "running", activityRunStatus: "running" }),
        thread("recovered", { ...failed(5), status: "completed", lastError: null }),
        thread("settled", { ...failed(5), settledOverride: "settled", settledAt: at(1) }),
        thread("archived", { ...failed(5), archivedAt: at(1) }),
      ]),
    ).toEqual([]);
  });

  it("leaves a subagent's question to its coordinator until that thread asks for the user", () => {
    const child = thread("child", { ...asks(5), ...childOf("parent") });
    expect(list([thread("parent", asks(9)), child])).toEqual(["question parent"]);
    expect(list([thread("parent", {}, "local", "user_input"), child])).toEqual(["question child"]);
    const approval = thread("child", { ...asks(5, "command"), ...childOf("parent") });
    expect(list([thread("parent", {}), approval])).toEqual(["approval child"]);
    expect(list([thread("child", { ...failed(5), ...childOf("parent") })])).toEqual([]);
    // A task that waits for its account tells nobody else, so it is in the list.
    const limited = { ...failed(5), lastErrorClass: "usage_limit" as const, ...childOf("parent") };
    const recovery = {
      runId: RunId.make("run"),
      resetAt: "2026-06-20T18:00:00.000Z",
      autoResume: true,
    };
    expect(list([thread("child", limited)])).toEqual([]);
    expect(list([thread("child", { ...limited, limitRecovery: recovery })])).toEqual([
      "limit child",
    ]);
  });

  it("says when the first free account takes a waiting chat over", () => {
    const wait = {
      runId: RunId.make("run"),
      instanceId: ProviderInstanceId.make("spare"),
      label: "Spare",
      availableAt: "2026-06-20T13:00:00.000Z",
      resume: true,
    };
    const limited = {
      ...failed(5),
      lastErrorClass: "usage_limit" as const,
      usageLimitResetAt: "2026-06-20T18:00:00.000Z",
    };
    const itemFor = (accountRouting: OrchestrationV2ThreadShell["accountRouting"]) =>
      deriveAttentionList([thread("limited", { ...limited, accountRouting })], NOW).items[0];
    expect(itemFor({ wait })).toMatchObject({
      label: "Spare",
      until: wait.availableAt,
      autoResume: true,
    });
    const own = { label: null, until: limited.usageLimitResetAt, autoResume: false };
    expect(itemFor({ stay: true, wait })).toMatchObject(own);
    expect(itemFor({ wait: { ...wait, runId: RunId.make("earlier") } })).toMatchObject(own);
  });

  it("holds a snoozed chat back until it wakes", () => {
    const wake = DateTime.makeUnsafe(NOW + 60_000);
    const snoozed = thread("snoozed", { ...asks(5), snoozedAt: at(1), snoozedUntil: wake });
    expect(deriveAttentionList([snoozed], NOW)).toEqual({ items: [], nextWakeAt: NOW + 60_000 });
    expect(deriveAttentionList([snoozed], NOW + 60_000).items).toHaveLength(1);
  });
});

describe("deriveAnsweredEntries", () => {
  const answered = (state: "working" | "failed") => ({
    answeredItems: [
      {
        requestId: RuntimeRequestId.make("request"),
        kind: "decide" as const,
        prompt: "Which color?",
        answeredAt: DateTime.formatIso(at(5)),
        state,
      },
    ],
  });

  it("names a failed chat once, by its answer, and only until the chat is settled", () => {
    const rows = (threads: ReadonlyArray<ReturnType<typeof thread>>) => {
      const entries = deriveAnsweredEntries(threads);
      return [
        ...entries.map(({ title, item }) => `${item.state} ${title}`),
        ...withoutFailedAnswers(deriveAttentionList(threads, NOW).items, entries).map(
          ({ kind, title }) => `${kind} row ${title}`,
        ),
      ];
    };
    expect(
      rows([
        thread("works", answered("working")),
        thread("answer failed", { ...failed(1), ...answered("failed") }),
        thread("other failed", failed(1)),
        thread("settled", {
          ...failed(1),
          ...answered("failed"),
          settledOverride: "settled",
          settledAt: at(0),
        }),
      ]),
    ).toEqual(["failed answer failed", "working works", "failed row other failed"]);
  });
});

describe("deriveFinishedWork", () => {
  const done = (minutesAgo: number): Partial<OrchestrationV2ThreadShell> => ({
    status: "completed",
    latestRunId: RunId.make("run"),
    finishedWork: {
      result: {
        finishedAt: DateTime.formatIso(at(minutesAgo)),
        messageId: MessageId.make("reply"),
        opening: "Done",
      },
    },
  });
  const shows = (key: string): Partial<OrchestrationV2ThreadShell> => ({
    ...done(5),
    finishedWork: {
      shown: [
        {
          key,
          turnItemId: TurnItemId.make("call"),
          showId: "page",
          itemId: "1",
          kind: "page",
          shownAt: DateTime.formatIso(at(5)),
        },
      ],
    },
  });
  const titles = (threads: ReadonlyArray<ReturnType<typeof thread>>) =>
    deriveFinishedWork(threads, NOW).chats.map((chat) => chat.title);

  it("lists what is done on every machine, newest first, and nothing put away or at work", () => {
    expect(
      titles([
        thread("older", done(9)),
        thread("newer", done(2), "remote"),
        thread("seen", {}),
        thread("at work", { ...done(1), status: "running", activityRunStatus: "running" }),
        thread("settled", { ...done(1), settledOverride: "settled", settledAt: at(0) }),
        thread("archived", { ...done(1), archivedAt: at(0) }),
        thread("asleep", {
          ...done(1),
          snoozedAt: at(0),
          snoozedUntil: DateTime.makeUnsafe(NOW + 60_000),
        }),
      ]),
    ).toEqual(["newer", "older"]);
  });

  it("puts what a linked machine's task showed under the chat that asked, and marks it there", () => {
    const task = thread(
      "task",
      {
        ...shows("shown:task"),
        delegatedFrom: {
          environmentId: EnvironmentId.make("local"),
          threadId: ThreadId.make("chat"),
          title: "chat",
        },
      },
      "remote",
    );
    const { chats } = deriveFinishedWork([thread("chat", done(5)), task], NOW);
    expect(chats.map((chat) => [chat.title, chat.shown.length])).toEqual([["chat", 1]]);
    expect(
      finishedWorkMarks(chats).map(({ ref, keys, resultAt }) => [
        ref.environmentId,
        keys,
        resultAt !== null,
      ]),
    ).toEqual([
      ["local", [], true],
      ["remote", ["shown:task"], false],
    ]);
  });
});
