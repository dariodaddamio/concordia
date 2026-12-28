import type {
  OrchestrationV2PrepareAgentInput,
  ProviderSessionId,
  ThreadId,
} from "@concordia/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";

import * as HostResources from "../resourceTelemetry/HostResources.ts";
import { ThreadWorktreeRestore } from "../workspace/restoreMissingWorktree.ts";
import { conversationProviderThread } from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderSessionManager from "./ProviderSessionManager.ts";
import * as RuntimePolicy from "./RuntimePolicy.ts";

/** Agents are about 250 MB each, so this bounds what typing without sending can take. */
const MAX_UNUSED_AGENTS = 3;
const MIN_AVAILABLE_MEMORY_BYTES = 2 * 1024 ** 3;
const MIN_AVAILABLE_MEMORY_SHARE = 0.1;

const LIVE_RUN_STATUSES: ReadonlySet<string> = new Set([
  "queued",
  "preparing",
  "starting",
  "running",
  "waiting",
]);

/**
 * Starts a chat's agent while its next message is being typed. Agents and schedules have no use
 * for it: they send at once.
 */
export class EarlyAgentStart extends Context.Service<
  EarlyAgentStart,
  {
    /**
     * Starts the agent the described message would run in, or keeps a running one from going idle.
     * Returns once that is decided. Never fails: a message sent without it starts its own agent.
     */
    readonly prepare: (input: OrchestrationV2PrepareAgentInput) => Effect.Effect<void>;
  }
>()("concordia/orchestration-v2/EarlyAgentStart") {}

const make = Effect.gen(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const adapters = yield* ProviderAdapterRegistry.ProviderAdapterRegistryV2;
  const sessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
  const runtimePolicy = yield* RuntimePolicy.RuntimePolicyV2;
  const worktreeRestore = yield* ThreadWorktreeRestore;
  const hostResources = yield* HostResources.HostResources;
  const layerScope = yield* Effect.scope;
  // One decision at a time, so two chats cannot both take the last place.
  const deciding = yield* Semaphore.make(1);
  const starting = new Set<ProviderSessionId>();
  /** Agents started here that no message has reached, with the chat's runs at the time. */
  const unused = new Map<
    ProviderSessionId,
    { readonly threadId: ThreadId; readonly runCount: number }
  >();

  /** What the message would start, or undefined when it would not simply resume this chat. */
  const plan = Effect.fn("EarlyAgentStart.plan")(function* (
    input: OrchestrationV2PrepareAgentInput,
  ) {
    const adapter = yield* adapters.get(input.modelSelection.instanceId);
    if (adapter.startsBeforeMessage !== true) return;
    const shell = yield* projections.getThreadShell(input.threadId);
    if (
      shell === null ||
      shell.archivedAt !== null ||
      shell.deletedAt !== null ||
      shell.pendingRuntimeRequest !== null ||
      // Waiting for an account.
      shell.lastErrorClass === "usage_limit" ||
      shell.limitRecovery?.autoResume === true ||
      // The message may go back to the chat's first account instead.
      (shell.accountRouting?.home !== undefined &&
        shell.accountRouting.latest?.toInstanceId === input.modelSelection.instanceId)
    )
      return;
    const records = yield* projections.getThreadRecords(
      input.threadId,
      ["runs", "providerThreads", "providerSessions", "providerTurns", "contextTransfers"],
      { runningProviderTurnsOnly: true, contextTransferStatuses: ["pending"] },
    );
    if (
      records.runs.some((run) => LIVE_RUN_STATUSES.has(run.status)) ||
      records.contextTransfers.some((transfer) => transfer.targetThreadId === input.threadId)
    )
      return;
    const { turnItems } = records.runs.some((run) => run.freshContext === true)
      ? yield* projections.getThreadRecords(input.threadId, ["turnItems"], {
          turnItemTypes: ["user_message"],
        })
      : { turnItems: [] };
    const providerThread = conversationProviderThread({ ...records, turnItems });
    if (
      providerThread === undefined ||
      providerThread.providerSessionId === null ||
      providerThread.nativeThreadRef?.nativeId == null ||
      providerThread.status === "error" ||
      providerThread.driver !== adapter.driver ||
      // Another account gets a session of its own, which only the message creates.
      providerThread.providerInstanceId !== input.modelSelection.instanceId ||
      // Its start has to stop that turn in the process that ran it, not in a new one.
      records.providerTurns.some((turn) => turn.providerThreadId === providerThread.id)
    )
      return;
    const thread = {
      ...records.thread,
      runtimeMode: input.runtimeMode,
      interactionMode: input.interactionMode,
    };
    if ((yield* worktreeRestore.pendingSetup(thread)) !== undefined) return;
    return {
      thread,
      providerThread,
      providerSessionId: providerThread.providerSessionId,
      nativeThreadId: providerThread.nativeThreadRef.nativeId,
      session: records.providerSessions.find(
        (session) => session.id === providerThread.providerSessionId,
      ),
      runCount: records.runs.length,
    };
  });

  const dropUsed = Effect.fn("EarlyAgentStart.dropUsed")(function* () {
    for (const [sessionId, { threadId, runCount }] of unused) {
      if (starting.has(sessionId)) continue;
      const waiting =
        (yield* sessions.isLive(sessionId)) &&
        (yield* projections.getThreadRecords(threadId, ["runs"])).runs.length === runCount;
      if (!waiting) unused.delete(sessionId);
    }
  });

  const memoryIsPlentiful = hostResources.read.pipe(
    Effect.map(
      ({ availableMemoryBytes, totalMemoryBytes }) =>
        availableMemoryBytes >=
        Math.max(MIN_AVAILABLE_MEMORY_BYTES, totalMemoryBytes * MIN_AVAILABLE_MEMORY_SHARE),
    ),
  );

  const start = Effect.fn("EarlyAgentStart.start")(function* (
    input: OrchestrationV2PrepareAgentInput,
    planned: NonNullable<Effect.Success<ReturnType<typeof plan>>>,
  ) {
    const { thread, providerThread, providerSessionId, session, nativeThreadId } = planned;
    const policy = yield* runtimePolicy.resolve({ thread, modelSelection: input.modelSelection });
    // The same request turn start makes, so a message sent meanwhile waits for this session.
    const runtime = yield* sessions.open({
      threadId: input.threadId,
      providerSessionId,
      modelSelection: input.modelSelection,
      runtimePolicy: policy,
      expectedDriver: providerThread.driver,
      ...(session === undefined ? {} : { resumeFromSession: session }),
      initialNativeThreadId: nativeThreadId,
      ...(providerThread.nativeMetadata?.itemIdentityVersion === undefined
        ? {}
        : {
            initialProviderItemIdentityVersion: providerThread.nativeMetadata.itemIdentityVersion,
          }),
    });
    yield* (
      runtime.prepareProcess?.({
        appThread: thread,
        threadId: input.threadId,
        providerThread,
        modelSelection: input.modelSelection,
        runtimePolicy: policy,
      }) ?? Effect.void
    );
  });

  // The message reports what is wrong with an agent, so here it is only worth a debug line.
  const silently = <A, E, R>(threadId: ThreadId, effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.asVoid,
      Effect.catchCause((cause) =>
        Effect.logDebug("orchestration-v2.early-agent-start-failed", { threadId, cause }),
      ),
    );

  const decide = Effect.fn("EarlyAgentStart.decide")(function* (
    input: OrchestrationV2PrepareAgentInput,
  ) {
    const planned = yield* plan(input);
    if (planned === undefined || starting.has(planned.providerSessionId)) return;
    const { providerSessionId, runCount } = planned;
    if (yield* sessions.isLive(providerSessionId)) {
      yield* sessions.get(providerSessionId);
      return;
    }
    yield* dropUsed();
    if (unused.size >= MAX_UNUSED_AGENTS || !(yield* memoryIsPlentiful)) return;
    unused.set(providerSessionId, { threadId: input.threadId, runCount });
    starting.add(providerSessionId);
    yield* silently(input.threadId, start(input, planned)).pipe(
      Effect.ensuring(Effect.sync(() => starting.delete(providerSessionId))),
      Effect.forkIn(layerScope, { startImmediately: true }),
    );
  });

  return EarlyAgentStart.of({
    prepare: Effect.fn("EarlyAgentStart.prepare")((input) =>
      deciding.withPermits(1)(silently(input.threadId, decide(input))),
    ),
  });
});

export const layer = Layer.effect(EarlyAgentStart, make);
