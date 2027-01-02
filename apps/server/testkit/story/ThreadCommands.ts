import {
  type BoardEntryWrite,
  type ChatAttachment,
  type CommandId,
  IsoDateTime,
  type MessageId,
  type ModelSelection,
  type OrchestrationV2AccountRoutingUpdate,
  type OrchestrationV2Command,
  type OrchestrationV2IdleCompaction,
  type OrchestrationV2InternalCommand,
  type OrchestrationV2LinkedSender,
  type OrchestrationV2Notification,
  type OrchestrationV2StoredEvent,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2QuestionClarification,
  type OrchestrationV2UserInputQuestion,
  type ProjectId,
  type ProviderApprovalDecision,
  type ProviderInteractionMode,
  type ProviderUserInputAnswers,
  type RunId,
  type ScheduledTaskId,
  type RuntimeMode,
  RuntimeRequestId,
  ThreadId,
  type ProviderInstanceId,
} from "@concordia/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import type * as Orchestrator from "../../src/orchestration-v2/Orchestrator.ts";
import { clip } from "./Match.ts";
import { StepFailed } from "./Report.ts";

export interface CommandContext {
  readonly orchestrator: Orchestrator.OrchestratorV2["Service"];
  readonly defaultModel: ModelSelection;
  readonly defaultProjectId: ProjectId;
  readonly nextCommandId: (prefix: string) => CommandId;
  readonly nextMessageId: (prefix: string) => MessageId;
}

type Built = Effect.Effect<
  | OrchestrationV2Command
  | Extract<OrchestrationV2InternalCommand, { type: "later_item.put" | "later_item.withdraw" }>,
  StepFailed
>;

interface CommandBuilderBase {
  readonly _tag: "CommandBuilder";
  readonly label: string;
  readonly threadId: ThreadId;
  /** Binds a story alias to the thread this command created once it commits. */
  readonly bindAlias?: (
    stored: ReadonlyArray<OrchestrationV2StoredEvent>,
  ) => { readonly alias: ThreadId; readonly threadId: ThreadId } | undefined;
}

/**
 * The runner resolves story aliases for `threadId` (and `peerId`) before calling `build`, so
 * builders only ever see real thread ids.
 */
export type CommandBuilder =
  | (CommandBuilderBase & {
      readonly peerId?: undefined;
      readonly build: (ctx: CommandContext, threadId: ThreadId) => Built;
    })
  | (CommandBuilderBase & {
      readonly peerId: ThreadId;
      readonly build: (ctx: CommandContext, threadId: ThreadId, peerId: ThreadId) => Built;
    });

export const projectionOf = (
  orchestrator: Orchestrator.OrchestratorV2["Service"],
  threadId: ThreadId,
) =>
  orchestrator
    .getThreadProjection(threadId)
    .pipe(Effect.mapError((cause) => new StepFailed({ message: `${threadId}: ${cause.message}` })));

const laterCommand = (
  type:
    | "later_item.withdraw"
    | "thread.user-input.dismiss"
    | "thread.later-item.restore"
    | "thread.answer.resend",
  threadId: ThreadId,
  requestId: string,
): CommandBuilder => ({
  _tag: "CommandBuilder",
  label: `${type} (${requestId})`,
  threadId,
  build: (ctx, tid) =>
    Effect.succeed({
      type,
      commandId: ctx.nextCommandId("later-item"),
      threadId: tid,
      requestId: RuntimeRequestId.make(requestId),
    }),
});

const activeRunId = (projection: OrchestrationV2ThreadProjection): RunId | undefined =>
  projection.runs.findLast(
    (run) => run.status === "running" || run.status === "starting" || run.status === "waiting",
  )?.id ?? projection.runs.at(-1)?.id;

const queuedRunId = (
  projection: OrchestrationV2ThreadProjection,
  indexOrRunId: number | RunId,
): RunId | undefined =>
  typeof indexOrRunId === "number"
    ? projection.runs
        .filter((run) => run.status === "queued")
        .toSorted(
          (left, right) =>
            (left.queuePosition ?? left.ordinal) - (right.queuePosition ?? right.ordinal),
        )[indexOrRunId]?.id
    : indexOrRunId;

const orFail = <A>(value: A | undefined, message: string): Effect.Effect<A, StepFailed> =>
  value === undefined ? Effect.fail(new StepFailed({ message })) : Effect.succeed(value);

const delegatedTask = (
  projection: OrchestrationV2ThreadProjection,
  child: ThreadId | number,
  builder: string,
) =>
  orFail(
    typeof child === "number"
      ? projection.subagents[child]
      : projection.subagents.find((task) => task.childThreadId === child),
    `${builder}: no delegated task ${String(child)} on ${projection.thread.id}`,
  );

interface SendOptions {
  readonly attachments?: ReadonlyArray<ChatAttachment>;
  readonly modelSelection?: ModelSelection;
  readonly createdBy?: "user" | "agent";
  readonly creationSource?: "web" | "mcp" | "provider" | "server";
  readonly senderThreadId?: ThreadId;
  readonly linkedSender?: OrchestrationV2LinkedSender;
  readonly deliveryIntent?: "auto" | "steer" | "restart";
  readonly freshContext?: boolean;
  readonly scheduledTaskId?: ScheduledTaskId;
  readonly notification?: OrchestrationV2Notification;
  readonly explicitQueue?: true;
  readonly idleCompaction?: OrchestrationV2IdleCompaction;
  readonly keepSession?: boolean;
}

const dispatchMessage = (
  ctx: CommandContext,
  threadId: ThreadId,
  prefix: string,
  text: string,
  dispatchMode: Extract<
    OrchestrationV2Command,
    { readonly type: "message.dispatch" }
  >["dispatchMode"],
  options: SendOptions,
): Extract<OrchestrationV2Command, { readonly type: "message.dispatch" }> => ({
  type: "message.dispatch",
  commandId: ctx.nextCommandId(prefix),
  threadId,
  messageId: ctx.nextMessageId(prefix),
  text,
  attachments: [...(options.attachments ?? [])],
  ...(options.modelSelection === undefined ? {} : { modelSelection: options.modelSelection }),
  ...(options.senderThreadId === undefined ? {} : { senderThreadId: options.senderThreadId }),
  ...(options.linkedSender === undefined ? {} : { linkedSender: options.linkedSender }),
  ...(options.deliveryIntent === undefined ? {} : { deliveryIntent: options.deliveryIntent }),
  ...(options.freshContext === undefined ? {} : { freshContext: options.freshContext }),
  ...(options.scheduledTaskId === undefined ? {} : { scheduledTaskId: options.scheduledTaskId }),
  ...(options.notification === undefined ? {} : { notification: options.notification }),
  ...(options.explicitQueue === undefined ? {} : { explicitQueue: options.explicitQueue }),
  ...(options.idleCompaction === undefined ? {} : { idleCompaction: options.idleCompaction }),
  ...(options.keepSession === undefined ? {} : { keepSession: options.keepSession }),
  dispatchMode,
  createdBy: options.createdBy ?? "user",
  creationSource: options.creationSource ?? "web",
});

const quote = (text: string) => JSON.stringify(clip(text, 28));

/** Builders for `OrchestrationV2Command`s that fill ids and defaults from the story. */
export const Thread = {
  ref: (id: string): ThreadId => ThreadId.make(id.startsWith("thread:") ? id : `thread:${id}`),

  create: (
    threadId: ThreadId,
    options: {
      readonly title?: string;
      readonly modelSelection?: ModelSelection;
      readonly runtimeMode?: RuntimeMode;
      readonly interactionMode?: ProviderInteractionMode;
      readonly branch?: string;
      readonly worktreePath?: string;
    } = {},
  ): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: `thread.create (${options.title ?? threadId})`,
    threadId,
    build: (ctx, tid) =>
      Effect.succeed({
        type: "thread.create",
        commandId: ctx.nextCommandId("create"),
        threadId: tid,
        projectId: ctx.defaultProjectId,
        title: options.title ?? tid,
        modelSelection: options.modelSelection ?? ctx.defaultModel,
        runtimeMode: options.runtimeMode ?? "full-access",
        interactionMode: options.interactionMode ?? "default",
        branch: options.branch ?? null,
        worktreePath: options.worktreePath ?? null,
        createdBy: "user",
        creationSource: "web",
      }),
  }),

  send: (threadId: ThreadId, text: string, options: SendOptions = {}): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: `send ${quote(text)}`,
    threadId,
    build: (ctx, tid) =>
      Effect.succeed(
        dispatchMessage(ctx, tid, "send", text, { type: "start_immediately" }, options),
      ),
  }),

  continue: (threadId: ThreadId, options: SendOptions = {}): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: "resume last interrupted run",
    threadId,
    build: Effect.fn("Story.Thread.continue")(function* (ctx, tid) {
      const { runs } = yield* projectionOf(ctx.orchestrator, tid);
      const source = yield* orFail(
        runs.findLast((run) => run.status === "interrupted" || run.status === "failed"),
        `Thread.continue: ${tid} has no interrupted run`,
      );
      return {
        ...dispatchMessage(ctx, tid, "continue", "", { type: "start_immediately" }, options),
        manualContinuationOfRunId: source.id,
      };
    }),
  }),

  /** Continue on what a restart took. */
  startAgain: (threadId: ThreadId): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: "start again after the restart",
    threadId,
    build: Effect.fn("Story.Thread.startAgain")(function* (ctx, tid) {
      const { thread } = yield* projectionOf(ctx.orchestrator, tid);
      const loss = yield* orFail(
        thread.restartLoss ?? undefined,
        `Thread.startAgain: ${tid} lost nothing at a restart`,
      );
      return {
        ...dispatchMessage(ctx, tid, "start-again", "", { type: "start_immediately" }, {}),
        manualContinuationOfRunId: loss.runId,
      };
    }),
  }),

  queue: (threadId: ThreadId, text: string, options: SendOptions = {}): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: `queue ${quote(text)}`,
    threadId,
    build: (ctx, tid) =>
      Effect.succeed(
        dispatchMessage(ctx, tid, "queue", text, { type: "queue_after_active" }, options),
      ),
  }),

  steer: (threadId: ThreadId, text: string, options: SendOptions = {}): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: `steer ${quote(text)}`,
    threadId,
    build: Effect.fn("Story.Thread.steer")(function* (ctx, tid) {
      const runId = yield* orFail(
        activeRunId(yield* projectionOf(ctx.orchestrator, tid)),
        `Thread.steer: ${tid} has no run to steer`,
      );
      return dispatchMessage(
        ctx,
        tid,
        "steer",
        text,
        { type: "steer_active", targetRunId: runId },
        options,
      );
    }),
  }),

  restart: (threadId: ThreadId, text: string, options: SendOptions = {}): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: `restart ${quote(text)}`,
    threadId,
    build: Effect.fn("Story.Thread.restart")(function* (ctx, tid) {
      const runId = yield* orFail(
        activeRunId(yield* projectionOf(ctx.orchestrator, tid)),
        `Thread.restart: ${tid} has no run to restart`,
      );
      return dispatchMessage(
        ctx,
        tid,
        "restart",
        text,
        { type: "restart_active", targetRunId: runId },
        options,
      );
    }),
  }),

  stop: (threadId: ThreadId): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: "thread.stop",
    threadId,
    build: (ctx, tid) =>
      Effect.succeed({ type: "thread.stop", commandId: ctx.nextCommandId("stop"), threadId: tid }),
  }),

  stopSubagent: (parentThreadId: ThreadId, child: ThreadId): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: `subagent.stop (${child})`,
    threadId: parentThreadId,
    peerId: child,
    build: Effect.fn("Story.Thread.stopSubagent")(function* (ctx, tid, childTid) {
      const projection = yield* projectionOf(ctx.orchestrator, tid);
      const subagent = yield* orFail(
        projection.subagents.find((candidate) => candidate.childThreadId === childTid),
        `Thread.stopSubagent: no subagent for ${childTid} on ${tid}`,
      );
      const runId = yield* orFail(
        subagent.runId ?? activeRunId(projection),
        `Thread.stopSubagent: subagent ${subagent.id} has no run on ${tid}`,
      );
      return {
        type: "subagent.stop" as const,
        commandId: ctx.nextCommandId("stop-subagent"),
        threadId: tid,
        runId,
        subagentId: subagent.id,
      };
    }),
  }),

  interrupt: (
    threadId: ThreadId,
    options: { readonly holdQueue?: boolean } = {},
  ): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: "run.interrupt",
    threadId,
    build: Effect.fn("Story.Thread.interrupt")(function* (ctx, tid) {
      const runId = yield* orFail(
        activeRunId(yield* projectionOf(ctx.orchestrator, tid)),
        `Thread.interrupt: ${tid} has no run to interrupt`,
      );
      return {
        type: "run.interrupt" as const,
        commandId: ctx.nextCommandId("interrupt"),
        threadId: tid,
        runId,
        ...(options.holdQueue === undefined ? {} : { holdQueue: options.holdQueue }),
      };
    }),
  }),

  startQueued: (threadId: ThreadId, indexOrRunId: number | RunId = 0): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: `queued-run.start (${String(indexOrRunId)})`,
    threadId,
    build: Effect.fn("Story.Thread.startQueued")(function* (ctx, tid) {
      const runId = yield* orFail(
        queuedRunId(yield* projectionOf(ctx.orchestrator, tid), indexOrRunId),
        `Thread.startQueued: no queued run ${String(indexOrRunId)} on ${tid}`,
      );
      return {
        type: "queued-run.start" as const,
        commandId: ctx.nextCommandId("start-queued"),
        threadId: tid,
        runId,
      };
    }),
  }),

  promoteQueued: (
    threadId: ThreadId,
    indexOrRunId: number | RunId = 0,
    options: { readonly unattended?: boolean } = {},
  ): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: `queued-message.promote-to-steer (${String(indexOrRunId)})`,
    threadId,
    build: Effect.fn("Story.Thread.promoteQueued")(function* (ctx, tid) {
      const projection = yield* projectionOf(ctx.orchestrator, tid);
      const targetRunId = yield* orFail(
        activeRunId(projection),
        `Thread.promoteQueued: ${tid} has no active run`,
      );
      const queued = yield* orFail(
        queuedRunId(projection, indexOrRunId),
        `Thread.promoteQueued: no queued run ${String(indexOrRunId)} on ${tid}`,
      );
      return {
        type: "queued-message.promote-to-steer" as const,
        commandId: ctx.nextCommandId("promote-queued"),
        threadId: tid,
        queuedRunId: queued,
        targetRunId,
        ...(options.unattended === undefined ? {} : { unattended: options.unattended }),
      };
    }),
  }),

  resumeQueue: (threadId: ThreadId): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: "queue.resume",
    threadId,
    build: (ctx, tid) =>
      Effect.succeed({
        type: "queue.resume",
        commandId: ctx.nextCommandId("resume-queue"),
        threadId: tid,
      }),
  }),

  editQueued: (
    threadId: ThreadId,
    indexOrRunId: number | RunId,
    input: {
      readonly text: string;
      readonly modelSelection?: ModelSelection;
      readonly attachments?: ReadonlyArray<ChatAttachment>;
    },
  ): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: `queued-run.edit (${String(indexOrRunId)})`,
    threadId,
    build: Effect.fn("Story.Thread.editQueued")(function* (ctx, tid) {
      const runId = yield* orFail(
        queuedRunId(yield* projectionOf(ctx.orchestrator, tid), indexOrRunId),
        `Thread.editQueued: no queued run ${String(indexOrRunId)} on ${tid}`,
      );
      return {
        type: "queued-run.edit" as const,
        commandId: ctx.nextCommandId("edit-queued"),
        threadId: tid,
        runId,
        text: input.text,
        ...(input.modelSelection === undefined ? {} : { modelSelection: input.modelSelection }),
        ...(input.attachments === undefined ? {} : { attachments: [...input.attachments] }),
      };
    }),
  }),

  cancelQueued: (threadId: ThreadId, indexOrRunId: number | RunId = 0): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: `queued-run.cancel (${String(indexOrRunId)})`,
    threadId,
    build: Effect.fn("Story.Thread.cancelQueued")(function* (ctx, tid) {
      const runId = yield* orFail(
        queuedRunId(yield* projectionOf(ctx.orchestrator, tid), indexOrRunId),
        `Thread.cancelQueued: no queued run ${String(indexOrRunId)} on ${tid}`,
      );
      return {
        type: "queued-run.cancel" as const,
        commandId: ctx.nextCommandId("cancel-queued"),
        threadId: tid,
        runId,
      };
    }),
  }),

  reorderQueued: (
    threadId: ThreadId,
    indexOrRunId: number | RunId,
    beforeIndexOrRunId: number | RunId,
  ): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: `queued-run.reorder (${String(indexOrRunId)} before ${String(beforeIndexOrRunId)})`,
    threadId,
    build: Effect.fn("Story.Thread.reorderQueued")(function* (ctx, tid) {
      const projection = yield* projectionOf(ctx.orchestrator, tid);
      const runId = yield* orFail(
        queuedRunId(projection, indexOrRunId),
        `Thread.reorderQueued: no queued run ${String(indexOrRunId)} on ${tid}`,
      );
      const beforeRunId = yield* orFail(
        queuedRunId(projection, beforeIndexOrRunId),
        `Thread.reorderQueued: no queued run ${String(beforeIndexOrRunId)} on ${tid}`,
      );
      return {
        type: "queued-run.reorder" as const,
        commandId: ctx.nextCommandId("reorder-queued"),
        threadId: tid,
        runId,
        beforeRunId,
      };
    }),
  }),

  settle: (
    threadId: ThreadId,
    options: { readonly expectedLatestRunIndex?: number } = {},
  ): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: "thread.settle",
    threadId,
    build: Effect.fn("Story.Thread.settle")(function* (ctx, tid) {
      const expectedLatestRunId =
        options.expectedLatestRunIndex === undefined
          ? undefined
          : (yield* projectionOf(ctx.orchestrator, tid)).runs[options.expectedLatestRunIndex]?.id;
      return {
        type: "thread.settle" as const,
        commandId: ctx.nextCommandId("settle"),
        threadId: tid,
        ...(expectedLatestRunId === undefined ? {} : { expectedLatestRunId }),
      };
    }),
  }),

  unsettle: (threadId: ThreadId): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: "thread.unsettle",
    threadId,
    build: (ctx, tid) =>
      Effect.succeed({
        type: "thread.unsettle",
        commandId: ctx.nextCommandId("unsettle"),
        threadId: tid,
        reason: "user",
      }),
  }),

  /** `as` names the child thread so later steps can address it before its id is known. */
  delegate: (
    parentThreadId: ThreadId,
    task: string,
    options: {
      readonly as?: ThreadId;
      readonly completionWake?: "always" | "settled_only";
      readonly modelSelection?: ModelSelection;
    } = {},
  ): CommandBuilder => {
    const alias = options.as;
    return {
      _tag: "CommandBuilder",
      label: `delegated_task.request (${clip(task, 28)})`,
      threadId: parentThreadId,
      build: Effect.fn("Story.Thread.delegate")(function* (ctx, tid) {
        const parentRun = (yield* projectionOf(ctx.orchestrator, tid)).runs.at(-1);
        if (parentRun === undefined || parentRun.rootNodeId === null) {
          return yield* new StepFailed({
            message: `Thread.delegate: ${tid} has no run with a root node`,
          });
        }
        return {
          type: "delegated_task.request" as const,
          commandId: ctx.nextCommandId("delegate"),
          parentThreadId: tid,
          parentRunId: parentRun.id,
          parentNodeId: parentRun.rootNodeId,
          task,
          modelSelection: options.modelSelection ?? ctx.defaultModel,
          runtimeMode: "full-access" as const,
          interactionMode: "default" as const,
          completionWake: options.completionWake ?? "always",
          createdBy: "agent" as const,
          creationSource: "mcp" as const,
        };
      }),
      ...(alias === undefined
        ? {}
        : {
            bindAlias: (stored) => {
              for (const { event } of stored) {
                if (event.type === "subagent.updated" && event.payload.childThreadId !== null) {
                  return { alias, threadId: event.payload.childThreadId };
                }
              }
              return undefined;
            },
          }),
    };
  },

  acknowledgeDelegated: (parentThreadId: ThreadId, child: ThreadId | number = 0): CommandBuilder =>
    delegatedTaskCommand("acknowledge", parentThreadId, child, (ctx, projection, taskId) =>
      orFail(
        projection.runs.at(-1)?.id,
        `Thread.acknowledgeDelegated: ${projection.thread.id} has no run`,
      ).pipe(
        Effect.map((observedByRunId) => ({
          type: "delegated_task.completion-delivery.acknowledge" as const,
          commandId: ctx.nextCommandId("ack-delegated"),
          parentThreadId: projection.thread.id,
          taskId,
          observedByRunId,
        })),
      ),
    ),

  disposeDelegated: (parentThreadId: ThreadId, child: ThreadId | number = 0): CommandBuilder =>
    delegatedTaskCommand("dispose", parentThreadId, child, (ctx, projection, taskId) =>
      Effect.succeed({
        type: "delegated_task.completion-delivery.dispose" as const,
        commandId: ctx.nextCommandId("dispose-delegated"),
        parentThreadId: projection.thread.id,
        taskId,
      }),
    ),

  respond: (
    threadId: ThreadId,
    requestId: string,
    input: {
      readonly decision?: ProviderApprovalDecision;
      readonly answers?: ProviderUserInputAnswers;
      readonly skippedQuestionIds?: ReadonlyArray<string>;
      readonly feedback?: string;
      readonly createdBy?: "agent";
      readonly clarification?: OrchestrationV2QuestionClarification;
    },
  ): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: `runtime-request.respond (${requestId})`,
    threadId,
    build: (ctx, tid) =>
      Effect.succeed({
        type: "runtime-request.respond",
        commandId: ctx.nextCommandId("respond"),
        threadId: tid,
        requestId: RuntimeRequestId.make(requestId),
        ...input,
      }),
  }),

  /** What an agent leaves for when the user has time, from the thread's running turn. */
  putLater: (
    threadId: ThreadId,
    requestId: string,
    question: Pick<OrchestrationV2UserInputQuestion, "question"> &
      Partial<Pick<OrchestrationV2UserInputQuestion, "options" | "step" | "evidence">>,
    options: { readonly replaces?: string } = {},
  ): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: `putLater (${question.question})`,
    threadId,
    build: (ctx, tid) =>
      Effect.gen(function* () {
        const { runs } = yield* ctx.orchestrator.getThreadProjection(tid).pipe(Effect.orDie);
        const run = runs.at(-1);
        return {
          type: "later_item.put" as const,
          commandId: ctx.nextCommandId("put-later"),
          threadId: tid,
          runId: run!.id,
          rootNodeId: run!.rootNodeId!,
          requestId: RuntimeRequestId.make(requestId),
          ...(options.replaces === undefined
            ? {}
            : { replaces: RuntimeRequestId.make(options.replaces) }),
          questions: [
            {
              id: "q",
              header: "To do",
              options: [{ label: "Done", description: "You did this." }],
              ...question,
            },
          ],
        };
      }),
  }),

  withdrawLater: (threadId: ThreadId, requestId: string): CommandBuilder =>
    laterCommand("later_item.withdraw", threadId, requestId),
  dismissQuestion: (threadId: ThreadId, requestId: string): CommandBuilder =>
    laterCommand("thread.user-input.dismiss", threadId, requestId),
  resendAnswer: (threadId: ThreadId, requestId: string): CommandBuilder =>
    laterCommand("thread.answer.resend", threadId, requestId),
  restoreLater: (threadId: ThreadId, requestId: string): CommandBuilder =>
    laterCommand("thread.later-item.restore", threadId, requestId),

  /** Links a pull request to the thread, or reports it merged. */
  pullRequest: (
    threadId: ThreadId,
    number: number,
    state: "linked" | "merged",
    /** When the host says it was merged. Now by default. */
    mergedAt?: string,
  ): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: `pull request ${number} ${state}`,
    threadId,
    build: (ctx, tid) =>
      Effect.gen(function* () {
        const now = DateTime.formatIso(yield* DateTime.now);
        const key = { host: "github.com", repository: "acme/app", number };
        const common = {
          commandId: ctx.nextCommandId("pull-request"),
          threadId: tid,
          ...key,
          url: `https://github.com/acme/app/pull/${number}`,
        };
        return state === "linked"
          ? { type: "thread.pull-request.link" as const, ...common, source: "agent" as const }
          : {
              type: "thread.pull-request-link.sync" as const,
              ...common,
              stack: null,
              snapshot: {
                state: "merged" as const,
                title: "Ship it",
                headBranch: "feat/ship",
                baseBranch: "main",
                isDraft: false,
                updatedAt: now,
                syncedAt: now,
                mergedAt: mergedAt ?? now,
              },
            };
      }),
  }),

  flagAttention: (threadId: ThreadId, text: string): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: `flagAttention (${text})`,
    threadId,
    build: (ctx, tid) =>
      Effect.succeed({
        type: "thread.attention.flag",
        commandId: ctx.nextCommandId("flag-attention"),
        threadId: tid,
        text,
      }),
  }),

  /** `runId` defaults to the thread's newest run, as an agent's tool call has it. */
  writeBoard: (threadId: ThreadId, entries: ReadonlyArray<BoardEntryWrite>): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: "writeBoard",
    threadId,
    build: (ctx, tid) =>
      Effect.gen(function* () {
        const { runs } = yield* ctx.orchestrator.getThreadProjection(tid).pipe(Effect.orDie);
        const runId = runs.at(-1)?.id;
        return {
          type: "thread.board.write" as const,
          commandId: ctx.nextCommandId("write-board"),
          threadId: tid,
          entries: entries.map((entry) => ({
            ...(runId === undefined ? {} : { runId }),
            ...entry,
          })),
        };
      }),
  }),

  /** Dismisses the open flag that says `text`. */
  dismissFlag: (threadId: ThreadId, text: string): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: `dismissFlag (${text})`,
    threadId,
    build: (ctx, tid) =>
      Effect.gen(function* () {
        const { thread } = yield* ctx.orchestrator.getThreadProjection(tid).pipe(Effect.orDie);
        return {
          type: "thread.attention.dismiss" as const,
          commandId: ctx.nextCommandId("dismiss-flag"),
          threadId: tid,
          flagId: thread.attentionFlags?.find((flag) => flag.text === text)?.id ?? "missing",
        };
      }),
  }),

  setModel: (threadId: ThreadId, modelSelection: ModelSelection): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: `setModel (${modelSelection.instanceId}/${modelSelection.model})`,
    threadId,
    build: (ctx, tid) =>
      Effect.succeed({
        type: "thread.model-selection.set",
        commandId: ctx.nextCommandId("set-model"),
        threadId: tid,
        modelSelection,
      }),
  }),

  setRuntimeMode: (threadId: ThreadId, runtimeMode: RuntimeMode): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: `setRuntimeMode (${runtimeMode})`,
    threadId,
    build: (ctx, tid) =>
      Effect.succeed({
        type: "thread.runtime-mode.set",
        commandId: ctx.nextCommandId("set-runtime-mode"),
        threadId: tid,
        runtimeMode,
      }),
  }),

  switchProvider: (threadId: ThreadId, modelSelection: ModelSelection): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: `provider.switch (${modelSelection.instanceId}/${modelSelection.model})`,
    threadId,
    build: (ctx, tid) =>
      Effect.succeed({
        type: "provider.switch",
        commandId: ctx.nextCommandId("switch-provider"),
        threadId: tid,
        modelSelection,
      }),
  }),

  watchPr: (threadId: ThreadId, number: number): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: `watchPr (#${number})`,
    threadId,
    build: (ctx, tid) =>
      Effect.succeed({
        type: "thread.pull-request.watch",
        commandId: ctx.nextCommandId("watch-pr"),
        threadId: tid,
        host: "github.com",
        repository: "pingdotgg/t3code",
        number,
        watching: true,
        link: { url: `https://github.com/pingdotgg/t3code/pull/${number}`, source: "agent" },
      }),
  }),

  unwatchPr: (threadId: ThreadId, number: number): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: `unwatchPr (#${number})`,
    threadId,
    build: (ctx, tid) =>
      Effect.succeed({
        type: "thread.pull-request.watch",
        commandId: ctx.nextCommandId("unwatch-pr"),
        threadId: tid,
        host: "github.com",
        repository: "pingdotgg/t3code",
        number,
        watching: false,
        link: { url: `https://github.com/pingdotgg/t3code/pull/${number}`, source: "agent" },
      }),
  }),

  visit: (threadId: ThreadId): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: "thread.visit",
    threadId,
    build: (ctx, tid) =>
      DateTime.now.pipe(
        Effect.map((now) => ({
          type: "thread.visit" as const,
          commandId: ctx.nextCommandId("visit"),
          threadId: tid,
          visitedAt: IsoDateTime.make(DateTime.formatIso(now)),
          opened: true,
        })),
      ),
  }),

  /** Marks finished work by its keys; `visitedAt` covers the chat's result. */
  markFinishedWork: (
    threadId: ThreadId,
    input: {
      readonly seen: boolean;
      readonly keys: ReadonlyArray<string>;
      readonly visitedAt?: () => string;
    },
  ): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: `markFinishedWork (${input.seen ? "seen" : "not seen"})`,
    threadId,
    build: (ctx, tid) =>
      Effect.succeed({
        type: "thread.finished-work.mark",
        commandId: ctx.nextCommandId("mark-finished-work"),
        threadId: tid,
        seen: input.seen,
        keys: input.keys,
        ...(input.visitedAt === undefined
          ? {}
          : { visitedAt: IsoDateTime.make(input.visitedAt()) }),
      }),
  }),

  markUnread: (threadId: ThreadId): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: "thread.mark-unread",
    threadId,
    build: (ctx, tid) =>
      Effect.succeed({
        type: "thread.mark-unread",
        commandId: ctx.nextCommandId("mark-unread"),
        threadId: tid,
      }),
  }),

  archive: (threadId: ThreadId): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: "thread.archive",
    threadId,
    build: (ctx, tid) =>
      Effect.succeed({
        type: "thread.archive",
        commandId: ctx.nextCommandId("archive"),
        threadId: tid,
      }),
  }),

  unarchive: (threadId: ThreadId): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: "thread.unarchive",
    threadId,
    build: (ctx, tid) =>
      Effect.succeed({
        type: "thread.unarchive",
        commandId: ctx.nextCommandId("unarchive"),
        threadId: tid,
      }),
  }),

  delete: (
    threadId: ThreadId,
    options: { readonly onlyIfUnused?: boolean } = {},
  ): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: options.onlyIfUnused === true ? "thread.delete (onlyIfUnused)" : "thread.delete",
    threadId,
    build: (ctx, tid) =>
      Effect.succeed({
        type: "thread.delete",
        commandId: ctx.nextCommandId("delete"),
        threadId: tid,
        ...(options.onlyIfUnused === undefined ? {} : { onlyIfUnused: options.onlyIfUnused }),
      }),
  }),

  fork: (
    sourceThreadId: ThreadId,
    targetThreadId: ThreadId,
    options: { readonly title?: string; readonly sideChat?: boolean } = {},
  ): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: `${options.sideChat === true ? "sideChat" : "thread.fork"} (${sourceThreadId} → ${targetThreadId})`,
    threadId: targetThreadId,
    peerId: sourceThreadId,
    build: (ctx, target, source) =>
      Effect.succeed({
        type: "thread.fork",
        commandId: ctx.nextCommandId("fork"),
        sourceThreadId: source,
        targetThreadId: target,
        sourcePoint: { type: "latest_stable" },
        ...(options.title === undefined ? {} : { title: options.title }),
        ...(options.sideChat === undefined ? {} : { sideChat: options.sideChat }),
        createdBy: "user",
        creationSource: "web",
      }),
  }),

  mergeBack: (sourceThreadId: ThreadId, targetThreadId: ThreadId): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: `thread.merge_back (${sourceThreadId} → ${targetThreadId})`,
    threadId: targetThreadId,
    peerId: sourceThreadId,
    build: (ctx, target, source) =>
      Effect.succeed({
        type: "thread.merge_back",
        commandId: ctx.nextCommandId("merge-back"),
        sourceThreadId: source,
        targetThreadId: target,
        sourcePoint: { type: "latest_stable" },
        createdBy: "user",
        creationSource: "web",
      }),
  }),

  rollback: (
    threadId: ThreadId,
    targetOrdinal: number,
    options: { readonly restoreFiles?: boolean } = {},
  ): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: `checkpoint.rollback (ordinal ${targetOrdinal})`,
    threadId,
    build: Effect.fn("Story.Thread.rollback")(function* (ctx, tid) {
      const { checkpoints } = yield* projectionOf(ctx.orchestrator, tid);
      const checkpoint = yield* orFail(
        checkpoints.find((candidate) => candidate.ordinalWithinScope === targetOrdinal),
        `Thread.rollback: no checkpoint at ordinal ${targetOrdinal} on ${tid} (have [${checkpoints.map((c) => c.ordinalWithinScope).join(", ")}])`,
      );
      return {
        type: "checkpoint.rollback" as const,
        commandId: ctx.nextCommandId("rollback"),
        threadId: tid,
        scopeId: checkpoint.scopeId,
        checkpointId: checkpoint.id,
        ...(options.restoreFiles === undefined ? {} : { restoreFiles: options.restoreFiles }),
      };
    }),
  }),

  /** Answers "Continue then" for a chat that waits for an account. */
  resumeWait: (threadId: ThreadId, enabled: boolean): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: `continue at the reset: ${enabled}`,
    threadId,
    build: Effect.fn("Story.Thread.resumeWait")(function* (ctx, tid) {
      const { thread } = yield* projectionOf(ctx.orchestrator, tid);
      const wait = yield* orFail(
        thread.accountRouting?.wait,
        `Thread.resumeWait: ${tid} waits for no account`,
      );
      return {
        type: "thread.metadata.update",
        commandId: ctx.nextCommandId("resume-wait"),
        threadId: tid,
        accountRouting: { resumeWait: { runId: wait.runId, enabled } },
      };
    }),
  }),

  /** Picks the account by hand for a chat that waits for one. */
  goOnWith: (threadId: ThreadId, instanceId: ProviderInstanceId): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: `go on with ${instanceId}`,
    threadId,
    build: Effect.fn("Story.Thread.goOnWith")(function* (ctx, tid) {
      const { thread } = yield* projectionOf(ctx.orchestrator, tid);
      const wait = yield* orFail(
        thread.accountRouting?.wait,
        `Thread.goOnWith: ${tid} waits for no account`,
      );
      return {
        type: "thread.metadata.update",
        commandId: ctx.nextCommandId("go-on-with"),
        threadId: tid,
        accountRouting: { goOnWith: { runId: wait.runId, instanceId } },
      };
    }),
  }),

  updateMetadata: (
    threadId: ThreadId,
    fields: {
      readonly title?: string;
      readonly branch?: string | null;
      readonly worktreePath?: string | null;
      readonly expectedWorktreePath?: string | null;
      readonly expectedEmpty?: boolean;
      readonly accountRouting?: OrchestrationV2AccountRoutingUpdate;
      readonly continuation?: { readonly text: string } | "resume";
    },
  ): CommandBuilder => ({
    _tag: "CommandBuilder",
    label: "thread.metadata.update",
    threadId,
    build: Effect.fn("Story.Thread.updateMetadata")(function* (ctx, tid) {
      const { continuation, ...rest } = fields;
      const input =
        continuation === "resume"
          ? {
              resumeRunId: yield* orFail(
                activeRunId(yield* projectionOf(ctx.orchestrator, tid)),
                "thread.metadata.update: no run to resume",
              ),
            }
          : continuation;
      return {
        type: "thread.metadata.update",
        commandId: ctx.nextCommandId("metadata"),
        threadId: tid,
        ...rest,
        ...(input === undefined
          ? {}
          : { continuation: { messageId: ctx.nextMessageId("continuation"), ...input } }),
      };
    }),
  }),
};

function delegatedTaskCommand(
  action: "acknowledge" | "dispose",
  parentThreadId: ThreadId,
  child: ThreadId | number,
  build: (
    ctx: CommandContext,
    projection: OrchestrationV2ThreadProjection,
    taskId: OrchestrationV2ThreadProjection["subagents"][number]["id"],
  ) => Built,
): CommandBuilder {
  const builder = `Thread.${action}Delegated`;
  const label = `delegated_task.${action} (${String(child)})`;
  const withTask = (ctx: CommandContext, tid: ThreadId, childRef: ThreadId | number) =>
    projectionOf(ctx.orchestrator, tid).pipe(
      Effect.flatMap((projection) =>
        delegatedTask(projection, childRef, builder).pipe(
          Effect.flatMap((task) => build(ctx, projection, task.id)),
        ),
      ),
    );
  return typeof child === "number"
    ? {
        _tag: "CommandBuilder",
        label,
        threadId: parentThreadId,
        build: (ctx, tid) => withTask(ctx, tid, child),
      }
    : {
        _tag: "CommandBuilder",
        label,
        threadId: parentThreadId,
        peerId: child,
        build: (ctx, tid, childThreadId) => withTask(ctx, tid, childThreadId),
      };
}
