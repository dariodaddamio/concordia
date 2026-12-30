import {
  isListedThreadLineage,
  isProviderAvailable,
  type OrchestrationV2Run,
  type OrchestrationV2RunAttempt,
  type OrchestrationV2TurnItem,
  type ProviderThreadId,
  type ServerProvider,
  startsFreshAfterBreak,
  type ThreadId,
} from "@concordia/contracts";
import { latestNativeContextUsage } from "@concordia/provider-core/server/handoffBudget";
import { type HandoffBrief, handoffBriefLines } from "@concordia/provider-core/server/handoffBrief";
import { handoffBriefChat } from "@concordia/provider-core/server/handoffBriefChat";
import { usageProbeTime } from "@concordia/provider-core/server/usageLimits";
import { resumeCompactionAvailableAtMs } from "@concordia/shared/claudeCompaction";
import { contextIsNearlyFull } from "@concordia/shared/contextPressure";
import { derivePendingBackgroundWork } from "@concordia/shared/orchestrationV2PendingBackgroundWork";
import { resolveProjectSettings } from "@concordia/shared/projectSettings";
import { redactKeys } from "@concordia/shared/redactText";
import { exhaustedUsageWindow } from "@concordia/shared/usageLimits";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { withoutWebhookUrlToken } from "../scheduledTasks/webhookUrlToken.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import {
  contextBoundaryOrdinal,
  isScheduledFreshRun,
  scheduledRunTaskId,
} from "./contextBoundary.ts";
import { readInheritedHandoffItems, visibleConversationItems } from "./ContextHandoffService.ts";
import * as HandoffBriefs from "./HandoffBriefs.ts";
import { readAnswers } from "./HandoffMapState.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

/** Points of the context window before a fresh session starts. */
const NEARLY_FULL_POINTS = 10;
const NEAR_LIMIT_PERCENT = 90;
const TURNS_BETWEEN_BRIEFS = 5;
/** The map alone holds a chat shorter than this, about word for word. */
const MIN_CHAT_CHARS = 24_000;
/** How old an account's usage may be, because extra usage can be turned on at any time. */
const USAGE_MAX_AGE_MS = 5 * 60_000;
const USAGE_READ_TIMEOUT = "30 seconds";
/** Before a quiet chat's next message would start fresh: reading the usage and writing fit in. */
const QUIET_LEAD_MS = 5 * 60_000;
/** Until the usage of a turn is stored, and after a start until the accounts are known. */
const FIRST_LOOK_MS = 60_000;
/** A chat left on Friday evening is still known on Monday morning. */
const RESTART_LOOKBACK = "3 days";
const BRIEFS_AFTER_RESTART = 5;
const ENDED: ReadonlySet<OrchestrationV2Run["status"]> = new Set(["completed", "interrupted"]);
/** Many chats can pass the same limit at once. */
const WRITERS = 2;

const canRun = (provider: ServerProvider) =>
  provider.enabled &&
  provider.installed &&
  isProviderAvailable(provider) &&
  provider.auth.status === "authenticated";

/** Whether a schedule or the provider's own background work started a turn, and nobody wrote. */
const startedItself = (
  run: OrchestrationV2Run,
  prompts: ReadonlyArray<OrchestrationV2TurnItem>,
): boolean =>
  scheduledRunTaskId(run, prompts) !== undefined ||
  prompts.some(
    (item) =>
      item.type === "user_message" && item.runId === run.id && item.creationSource === "provider",
  );

/** The first turn that ran in the same native session as `run`. */
const firstTurnOfSession = (
  run: OrchestrationV2Run,
  runs: ReadonlyArray<OrchestrationV2Run>,
  attempts: ReadonlyArray<OrchestrationV2RunAttempt>,
): number | undefined => {
  const sessions = new Map(attempts.map(({ id, nativeThreadId }) => [id, nativeThreadId]));
  const sessionOf = ({ activeAttemptId }: OrchestrationV2Run) =>
    activeAttemptId === null ? undefined : sessions.get(activeAttemptId);
  const session = sessionOf(run);
  return session === undefined
    ? undefined
    : runs.find((source) => sessionOf(source) === session)?.ordinal;
};

/** The model is told to write no key. This holds when it does. */
const withoutKeys = (brief: HandoffBrief): HandoffBrief => ({
  rules: brief.rules.map(redactKeys),
  decisions: brief.decisions.map(redactKeys),
  work: brief.work.map(redactKeys),
  done: brief.done.map(redactKeys),
  where: brief.where.map(redactKeys),
  how: brief.how.map(redactKeys),
});

/**
 * Lets a model note what the next session needs, shortly before the chat moves to
 * one: after a turn that nearly fills it, or when it has been quiet for a while. Nothing ever waits for it: a switch takes the brief that is stored by then, or none.
 */
export const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const briefs = yield* HandoffBriefs.HandoffBriefs;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const registry = yield* ProviderRegistry.ProviderRegistry;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const fileSystem = yield* FileSystem.FileSystem;
  const config = yield* ServerConfig.ServerConfig;
  const path = yield* Path.Path;
  const scheduler = yield* Scheduler.Scheduler;
  const writers = yield* Semaphore.make(WRITERS);
  /** The first turn that may try again. Lost with a restart, which costs one more try at most. */
  const nextTry = new Map<ThreadId, number>();
  const writingNow = new Set<ThreadId>();

  /** The session a chat is in and how much it holds, from the numbers its provider reported. */
  const readSession = Effect.fn("HandoffBriefService.readSession")(function* (
    threadId: ThreadId,
    providerThreadId: ProviderThreadId,
  ) {
    const records = yield* projections.getThreadRecords(
      threadId,
      ["runs", "attempts", "providerThreads", "providerTurns"],
      { providerThreadIds: [providerThreadId], providerTurnThreadIds: [providerThreadId] },
    );
    const session = records.providerThreads.find(({ id }) => id === providerThreadId);
    if (session === undefined) return undefined;
    const measured = latestNativeContextUsage(records, session);
    return {
      session,
      measured,
      runs: records.runs,
      usage:
        measured === undefined
          ? session.contextUsage
          : { ...session.contextUsage, ...measured.usage },
    };
  });

  /** Whether the chat will soon go on elsewhere: its context or its account is nearly used up. */
  const switchIsNear = Effect.fn("HandoffBriefService.switchIsNear")(function* (
    threadId: ThreadId,
    run: OrchestrationV2Run,
  ) {
    const settings = yield* serverSettings.getSettings;
    const providers = yield* registry.getProviders;
    const account = providers.find(({ instanceId }) => instanceId === run.providerInstanceId);
    const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
    if (
      exhaustedUsageWindow(account, nowMs, run.modelSelection.model, NEAR_LIMIT_PERCENT) !==
        undefined &&
      providers.some((other) => other !== account && canRun(other))
    )
      return true;
    if (!settings.freshSessionWhenFull || run.providerThreadId === null) return false;
    const current = yield* readSession(threadId, run.providerThreadId);
    return (
      current !== undefined &&
      contextIsNearlyFull(
        current.usage,
        { percent: settings.freshSessionPercent, driver: current.session.driver },
        NEARLY_FULL_POINTS,
      )
    );
  });

  /**
   * When a chat that stays quiet from here should get its brief: shortly before its next message
   * would start a fresh session. Undefined when that will not happen. It mirrors what
   * `ProviderTurnStartService` asks after a break.
   */
  const quietBriefDue = Effect.fn("HandoffBriefService.quietBriefDue")(function* (
    threadId: ThreadId,
  ) {
    const settings = yield* serverSettings.getSettings;
    if (!settings.handoffBrief) return undefined;
    const thread = yield* projections.getThread(threadId);
    if (
      thread.deletedAt !== null ||
      thread.archivedAt !== null ||
      thread.settledAt !== null ||
      thread.settledOverride === "settled" ||
      !isListedThreadLineage(thread.lineage) ||
      thread.activeProviderThreadId === null ||
      !startsFreshAfterBreak(settings, thread.providerInstanceId)
    )
      return undefined;
    const current = yield* readSession(threadId, thread.activeProviderThreadId);
    if (current === undefined || current.session.goal?.status === "active") return undefined;
    // A queued message that was taken back leaves a cancelled run that never started.
    const run = current.runs.findLast(
      (candidate) => candidate.status !== "cancelled" || candidate.startedAt !== null,
    );
    if (run === undefined || !ENDED.has(run.status) || run.completedAt === null) return undefined;
    const usedAt = current.measured?.reportedAt ?? DateTime.formatIso(run.completedAt);
    const freshAt = resumeCompactionAvailableAtMs({
      provider: current.session.driver,
      usedTokens: current.usage?.usedTokens,
      updatedAt: usedAt,
      promptCacheTtlMs: current.measured?.promptCacheTtlMs,
    });
    if (freshAt === null) return undefined;
    const { runtimeRequests, turnItems } = yield* projections.getThreadRecords(
      threadId,
      ["runtimeRequests", "turnItems"],
      {
        runtimeRequestStatuses: ["pending"],
        turnItemStatuses: ["pending", "running", "waiting"],
      },
    );
    const waits =
      runtimeRequests.length > 0 ||
      derivePendingBackgroundWork({
        latestRun: run,
        runs: current.runs,
        providerThreads: [current.session],
        turnItems,
        activeProviderThreadId: current.session.id,
      }).length > 0;
    if (waits) return undefined;
    const lead = Math.min(QUIET_LEAD_MS, (freshAt - Date.parse(usedAt)) / 2);
    return { run, dueMs: freshAt - lead };
  });

  const write = Effect.fn("HandoffBriefService.write")(function* (
    threadId: ThreadId,
    run: OrchestrationV2Run,
    /** Why the chat will leave its session. */
    reason: "full" | "quiet",
  ) {
    const thread = yield* projections.getThread(threadId);
    if (thread.deletedAt !== null || thread.archivedAt !== null) return false;
    if (reason === "full" && !(yield* switchIsNear(threadId, run))) return false;

    const { runs, attempts, turnItems } = yield* projections.getThreadRecords(
      threadId,
      ["runs", "attempts", "turnItems"],
      { turnItemTypes: ["user_message"] },
    );
    if (isScheduledFreshRun(run, turnItems)) return false;
    const boundary = contextBoundaryOrdinal({ runs, turnItems });
    const covered = runs.filter(
      (source) =>
        source.ordinal >= boundary &&
        source.ordinal <= run.ordinal &&
        source.status !== "rolled_back" &&
        source.startedAt !== null,
    );
    const previous = yield* briefs.latest(threadId, {
      from: Math.max(1, boundary),
      to: run.ordinal,
    });
    const newTurns = covered.filter(
      (source) =>
        source.ordinal > (previous?.throughTurn ?? 0) &&
        // A schedule that wakes the chat all day long must not pay for a brief each time.
        (reason === "full" || !startedItself(source, turnItems)),
    );
    if (previous !== undefined && newTurns.length < TURNS_BETWEEN_BRIEFS) return false;

    // The same history a handoff of this chat would cover.
    const items = [
      ...(boundary === 0 ? yield* readInheritedHandoffItems(projections, thread) : []),
      ...(boundary === 0 && thread.historyOrigin === "v1_import"
        ? yield* projections.getHandoffItems(threadId, [null])
        : []),
      ...visibleConversationItems(
        { runs: covered, attempts },
        yield* projections.getHandoffItems(
          threadId,
          covered.map(({ id }) => id),
        ),
      ),
    ];
    const answers = yield* readAnswers(
      projections,
      covered.map(({ id }) => ({ threadId, runId: id })),
    );
    const chat = handoffBriefChat({
      items,
      runs,
      sessionFrom: firstTurnOfSession(run, covered, attempts),
      answers,
      redact: withoutWebhookUrlToken,
    });
    if (chat.length < MIN_CHAT_CHARS) return false;

    const settings = resolveProjectSettings(
      yield* serverSettings.getSettings,
      thread.projectId,
    ).settings;
    const chosen = settings.textGenerationModelSelection;
    const writer = chosen?.instanceId ?? run.providerInstanceId;
    const account = (yield* registry.getProviders).find(({ instanceId }) => instanceId === writer);
    const readAt = Date.parse((account && usageProbeTime(account)) ?? "") || 0;
    if (DateTime.toEpochMillis(yield* DateTime.now) - readAt > USAGE_MAX_AGE_MS)
      yield* registry
        .refreshUsageLimits(writer, { fresh: true })
        .pipe(Effect.timeoutOption(USAGE_READ_TIMEOUT));

    // An empty folder, so that no project's rules join the text.
    const cwd = path.join(config.providerStatusCacheDir, "handoff-brief");
    yield* fileSystem.makeDirectory(cwd, { recursive: true });
    const { brief, modelSelection } = yield* textGeneration.generateHandoffBrief({
      cwd,
      chat,
      ...(previous === undefined
        ? {}
        : {
            previous: {
              text: handoffBriefLines(previous.parts).join("\n"),
              throughTurn: previous.throughTurn,
            },
          }),
      modelSelection: chosen,
      // The account this turn ran on already has the chat; a later pick may not.
      chatModelSelection: run.modelSelection,
      projectId: thread.projectId,
    });
    const model = (yield* registry.getProviders)
      .find(({ instanceId }) => instanceId === modelSelection.instanceId)
      ?.models.find(({ slug }) => slug === modelSelection.model)?.name;
    yield* briefs.save({
      threadId,
      throughRun: run,
      model: model ?? modelSelection.model,
      parts: withoutKeys(brief),
    });
    return true;
  });

  /** Writes a brief when one is due, and says whether it did. A failure is logged and ends here. */
  const writeWhenDue = Effect.fn("HandoffBriefService.writeWhenDue")(
    function* (threadId: ThreadId, run: OrchestrationV2Run, reason: "full" | "quiet") {
      if (!(yield* serverSettings.getSettings).handoffBrief) return false;
      if (run.ordinal < (nextTry.get(threadId) ?? 0) || writingNow.has(threadId)) return false;
      writingNow.add(threadId);
      return yield* writers
        .withPermit(
          write(threadId, run, reason).pipe(
            Effect.tapErrorTag("TextGenerationError", (error) =>
              Effect.sync(() =>
                nextTry.set(
                  threadId,
                  // An account that cannot write it now will not be able to one turn later either.
                  run.ordinal + (TextGeneration.wasNotSent(error) ? TURNS_BETWEEN_BRIEFS : 2),
                ),
              ),
            ),
          ),
        )
        .pipe(Effect.ensuring(Effect.sync(() => writingNow.delete(threadId))));
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catch((error) =>
          (error._tag === "TextGenerationError" && TextGeneration.wasNotSent(error)
            ? Effect.logDebug("no handoff brief", { threadId, reason: error.detail })
            : Effect.logWarning("handoff brief failed", { threadId, cause: error })
          ).pipe(Effect.as(false)),
        ),
      ),
  );

  /** Chats whose last turn ended, and when to look at each again. */
  const quiet = new Map<ThreadId, number>();

  /** The run a quiet chat should get its brief for now; one that is not due yet waits on. */
  const takeDue = Effect.fn("HandoffBriefService.takeDue")(
    function* (threadId: ThreadId) {
      quiet.delete(threadId);
      const due = yield* quietBriefDue(threadId);
      if (due === undefined) return undefined;
      if (due.dueMs <= DateTime.toEpochMillis(yield* DateTime.now)) return due.run;
      // A turn that ended meanwhile has its own look.
      if (!quiet.has(threadId)) quiet.set(threadId, due.dueMs);
      return undefined;
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catch((cause) =>
          Effect.logWarning("quiet chat not checked for a brief", { threadId, cause }).pipe(
            Effect.as(undefined),
          ),
        ),
      ),
  );

  /** Writes the briefs of chats that have been quiet for long enough. */
  const checkQuiet = Effect.fn("HandoffBriefService.checkQuiet")(function* () {
    const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
    const now = [...quiet].filter(([, atMs]) => atMs <= nowMs);
    yield* Effect.forEach(
      now,
      ([threadId]) =>
        takeDue(threadId).pipe(
          Effect.flatMap((run) =>
            run === undefined ? Effect.void : writeWhenDue(threadId, run, "quiet"),
          ),
        ),
      { concurrency: WRITERS, discard: true },
    );
  });

  /**
   * Chats that were quiet over a restart. One whose moment passed while the server was off gets its
   * brief now, as it would have; only a few, because a long list would cost a lot at once.
   */
  const checkAfterRestart = Effect.fn("HandoffBriefService.checkAfterRestart")(
    function* () {
      if (!(yield* serverSettings.getSettings).handoffBrief) return;
      const since = DateTime.subtractDuration(yield* DateTime.now, RESTART_LOOKBACK);
      let written = 0;
      for (const threadId of yield* briefs.recentChats(since)) {
        const run = yield* takeDue(threadId);
        if (run === undefined || run.completedAt === null) continue;
        if (DateTime.isLessThan(run.completedAt, since)) continue;
        if (written < BRIEFS_AFTER_RESTART && (yield* writeWhenDue(threadId, run, "quiet")))
          written++;
      }
    },
    Effect.catch((cause) => Effect.logWarning("quiet chats not read after a restart", { cause })),
  );

  const start = Effect.fn("HandoffBriefService.start")(function* () {
    // A turn that ends while a brief is still being written waits for the next one.
    const writing = yield* FiberMap.make<ThreadId>();
    yield* forkParked(
      Stream.runForEach(
        orchestrator.streamDomainEvents,
        Effect.fnUntraced(function* (event) {
          if (event.type !== "run.updated" || !ENDED.has(event.payload.status)) return;
          const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
          quiet.set(event.threadId, nowMs + FIRST_LOOK_MS);
          if (event.payload.status === "completed")
            yield* FiberMap.run(
              writing,
              event.threadId,
              writeWhenDue(event.threadId, event.payload, "full"),
              { onlyIfMissing: true },
            );
        }),
      ),
    );
    // One clock for all chats instead of a timer each: a timer stands still while the computer
    // sleeps, and a chat often goes quiet because its owner closed the lid.
    let restartedAt: number | undefined = DateTime.toEpochMillis(yield* DateTime.now);
    yield* scheduler.register(
      "handoff-briefs",
      Effect.gen(function* () {
        const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
        if (restartedAt !== undefined && nowMs >= restartedAt + FIRST_LOOK_MS) {
          restartedAt = undefined;
          yield* checkAfterRestart();
        }
        yield* checkQuiet();
      }),
    );
  });
  return { start, writeWhenDue, checkQuiet, checkAfterRestart };
});
