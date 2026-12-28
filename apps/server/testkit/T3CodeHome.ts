import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import {
  type ChatAttachment,
  CommandId,
  EventId,
  MessageId,
  type OrchestrationV2AppThread,
  type OrchestrationV2DomainEvent,
  ProjectId,
  ProviderThreadId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@concordia/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as EventSink from "../src/orchestration-v2/EventSink.ts";
import * as EventStore from "../src/orchestration-v2/EventStore.ts";
import * as ProjectionStore from "../src/orchestration-v2/ProjectionStore.ts";
import * as SqlitePersistence from "../src/persistence/Sqlite.ts";
import {
  makeMessage,
  makeProviderThread,
  makeRun,
  makeThread,
  messageUpdatedEvent,
  providerThreadUpdatedEvent,
  runEvent,
  TEST_PROVIDER_DRIVER,
  threadCreatedEvent,
  turnItemUpdatedEvent,
} from "./PersistenceFixtures.ts";

const at = DateTime.makeUnsafe("2026-11-20T09:00:00.000Z");

/** The database of a T3 Code that has it open, written by this repository's own code. */
export const layerDatabase = (stateDir: string) => {
  const stores = Layer.mergeAll(
    EventStore.layer,
    ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layerDigest)),
  ).pipe(Layer.provideMerge(SqlitePersistence.layerFromPath(`${stateDir}/statev2.sqlite`)));
  return EventSink.layer.pipe(Layer.provideMerge(stores));
};

export const addProject = Effect.fn("T3CodeHome.addProject")(function* (
  id: string,
  title: string,
  workspaceRoot: string,
) {
  const sink = yield* EventSink.EventSinkV2;
  const iso = DateTime.formatIso(at);
  const projectId = ProjectId.make(id);
  yield* sink.commitProjectCommand({
    commandId: CommandId.make(`command:${id}`),
    projectId,
    commandType: "project.create",
    acceptedAt: at,
    event: {
      eventId: EventId.make(`event:${id}`),
      type: "project.created",
      aggregateKind: "project",
      aggregateId: projectId,
      occurredAt: iso,
      commandId: null,
      causationEventId: null,
      correlationId: null,
      metadata: {},
      payload: {
        projectId,
        title,
        workspaceRoot,
        defaultModelSelection: null,
        scripts: [],
        createdAt: iso,
        updatedAt: iso,
      },
    },
  });
  return projectId;
});

/** One chat with a finished turn per pair of texts. */
export const addChat = Effect.fn("T3CodeHome.addChat")(function* (input: {
  readonly id: string;
  readonly projectId: ProjectId;
  readonly title: string;
  readonly turns: ReadonlyArray<readonly [user: string, agent: string]>;
  readonly attachments?: ReadonlyArray<ChatAttachment>;
  readonly thread?: Partial<OrchestrationV2AppThread>;
  readonly lastRun?: "running" | "queued" | "completed";
  /** The provider's own id for the conversation, which a later turn resumes. */
  readonly nativeId?: string;
}) {
  const sink = yield* EventSink.EventSinkV2;
  const threadId = ThreadId.make(input.id);
  const providerThreadId = ProviderThreadId.make(`provider-thread:${input.id}`);
  const events: Array<OrchestrationV2DomainEvent> = [
    threadCreatedEvent(
      `event:${input.id}`,
      makeThread(threadId, at, {
        projectId: input.projectId,
        title: input.title,
        activeProviderThreadId: providerThreadId,
        ...input.thread,
      }),
    ),
    providerThreadUpdatedEvent(
      `event:${input.id}:provider-thread`,
      makeProviderThread(threadId, providerThreadId, at, {
        nativeThreadRef: {
          driver: TEST_PROVIDER_DRIVER,
          nativeId: input.nativeId ?? `native:${input.id}`,
          strength: "strong",
        },
        lastRunOrdinal: input.turns.length,
      }),
    ),
  ];
  for (const [index, [user, agent]] of input.turns.entries()) {
    const runId = RunId.make(`run:${input.id}:${index + 1}`);
    const last = index === input.turns.length - 1;
    const status = last ? (input.lastRun ?? "completed") : "completed";
    const now = DateTime.add(at, { minutes: index });
    const userMessageId = MessageId.make(`message:${runId}`);
    const agentMessageId = MessageId.make(`message:${runId}:agent`);
    const attachments = index === 0 ? (input.attachments ?? []) : [];
    const item = {
      threadId,
      runId,
      nodeId: null,
      providerThreadId,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      status: "completed" as const,
      title: null,
      startedAt: now,
      completedAt: now,
      updatedAt: now,
    };
    events.push(
      runEvent(
        `event:${runId}`,
        "run.created",
        makeRun(threadId, runId, now, { ordinal: index + 1, providerThreadId, status }),
      ),
      messageUpdatedEvent(
        `event:${userMessageId}`,
        makeMessage(threadId, userMessageId, now, { runId, role: "user", text: user, attachments }),
      ),
      turnItemUpdatedEvent(`event:item:${userMessageId}`, {
        ...item,
        id: TurnItemId.make(`item:${userMessageId}`),
        ordinal: index * 2 + 1,
        type: "user_message",
        createdBy: "user",
        creationSource: "web",
        messageId: userMessageId,
        inputIntent: "turn_start",
        text: user,
        attachments,
      }),
      messageUpdatedEvent(
        `event:${agentMessageId}`,
        makeMessage(threadId, agentMessageId, now, { runId, text: agent }),
      ),
      turnItemUpdatedEvent(`event:item:${agentMessageId}`, {
        ...item,
        id: TurnItemId.make(`item:${agentMessageId}`),
        ordinal: index * 2 + 2,
        type: "assistant_message",
        messageId: agentMessageId,
        text: agent,
        streaming: false,
      }),
    );
  }
  yield* sink.write({ events });
  return threadId;
});

export const finishRun = Effect.fn("T3CodeHome.finishRun")(function* (
  chatId: string,
  turn: number,
) {
  const sink = yield* EventSink.EventSinkV2;
  const threadId = ThreadId.make(chatId);
  const runId = RunId.make(`run:${chatId}:${turn}`);
  yield* sink.write({
    events: [
      runEvent(
        `event:${runId}:finished`,
        "run.updated",
        makeRun(threadId, runId, at, {
          ordinal: turn,
          providerThreadId: ProviderThreadId.make(`provider-thread:${chatId}`),
        }),
      ),
    ],
  });
});

export const T3_CODE_SECRET = "sk-fixture-never-copy-me";

/** The files beside the database. */
export const writeFiles = Effect.fn("T3CodeHome.writeFiles")(function* (
  stateDir: string,
  files: Readonly<Record<string, string>>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  for (const [name, contents] of Object.entries(files)) {
    const file = path.join(stateDir, name);
    yield* fs.makeDirectory(path.dirname(file), { recursive: true });
    yield* fs.writeFileString(file, contents);
  }
});
