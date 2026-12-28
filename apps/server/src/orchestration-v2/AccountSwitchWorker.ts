import {
  CommandId,
  isCompactionCommandMessage,
  type OrchestrationV2DomainEvent,
  type ProviderInstanceId,
} from "@concordia/contracts";
import { usageProbeTime } from "@concordia/provider-core/server/usageLimits";
import { accountSwitchEnabled, selectionOnAccount } from "@concordia/shared/accountSwitch";
import { routineSpan } from "@concordia/shared/observability";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as DueHint from "../scheduling/DueHint.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import { type AccountsNow, decideAccountSwitch, handoffFits } from "./accountSwitch.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import { runsOfTurn } from "./RestartBackgroundNote.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";
import { MAX_OVERDUE_ARM_MS, UNKNOWN_RESET_HOLD_MS } from "./usageLimitRecovery.ts";

const affectsAccounts = (event: OrchestrationV2DomainEvent) =>
  event.type.startsWith("thread.") ||
  event.type === "run.created" ||
  event.type === "run.updated" ||
  event.type === "runtime-request.updated" ||
  (event.type === "turn-item.updated" && event.payload.type === "error");

/** A turn ended on an error, so a chat may be able to go on under another account. */
const endsOnError = (event: OrchestrationV2DomainEvent) =>
  (event.type === "run.updated" && event.payload.status === "failed") ||
  (event.type === "turn-item.updated" &&
    event.payload.type === "error" &&
    event.payload.failure.class === "usage_limit");

const idle = { acted: false, recheckAtMs: null };

/** How old an account's usage may be before it is read again for a chat that would move there. */
const USAGE_MAX_AGE_MS = 5 * 60_000;
const USAGE_READ_TIMEOUT = "30 seconds";

const makeSweep = Effect.gen(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const settings = yield* ServerSettings.ServerSettingsService;
  const registry = yield* ProviderRegistry.ProviderRegistry;
  const due = DueHint.make();
  yield* forkParked(
    Stream.runForEach(orchestrator.streamDomainEvents, (event) =>
      affectsAccounts(event) ? due.invalidate : Effect.void,
    ),
  );
  yield* forkParked(Stream.runForEach(settings.streamChanges, () => due.invalidate));
  yield* forkParked(Stream.runForEach(registry.streamChanges, () => due.invalidate));

  const switchAccount = Effect.fn("AccountSwitchWorker.switchAccount")(function* (
    /** Shared by the chats of one look, so an account they would all move to is read once. */
    look: { accounts: AccountsNow; readonly reread: Set<ProviderInstanceId> },
    candidate: ProjectionStore.AccountSwitchCandidate,
  ) {
    const { thread, run, failure } = candidate;
    const { reread } = look;
    const refused = new Set<ProviderInstanceId>();
    for (;;) {
      const { accounts } = look;
      const decision = decideAccountSwitch(accounts, candidate, refused);
      if (decision.type === "none") return idle;
      const messages = yield* projections.getMessagesById(thread.id, [run.userMessageId]);
      const message = messages.get(run.userMessageId);
      // Nothing is unfinished in a chat that only compacted its context.
      if (message !== undefined && isCompactionCommandMessage(message)) return idle;
      const { wait: current, latest } = thread.accountRouting ?? {};
      if (decision.type === "wait") {
        const { wait } = decision;
        const unchanged =
          current?.runId === wait.runId &&
          current.instanceId === wait.instanceId &&
          current.label === wait.label &&
          current.role === wait.role &&
          current.resume === wait.resume &&
          current.availableAt === wait.availableAt;
        if (!unchanged) {
          yield* threads.dispatch({
            type: "thread.account-wait",
            commandId: CommandId.make(`account-wait:${run.id}:${accounts.nowMs}`),
            threadId: thread.id,
            wait,
          });
        }
        return { acted: false, recheckAtMs: wait.resume ? decision.recheckAtMs : null };
      }
      const target = accounts.providers.find(
        (provider) => provider.instanceId === decision.modelSelection.instanceId,
      );
      const byHand = thread.accountRouting?.choice?.runId === run.id;
      // Someone may have turned on extra usage since the last reading, and that costs money.
      if (target !== undefined && target.instanceId !== run.providerInstanceId && !byHand) {
        const { instanceId, usageLimits } = target;
        // A running chat refreshes the windows, but only a full check reads what they cost.
        const readAt = Date.parse(usageProbeTime(target) ?? "") || 0;
        const stale = accounts.nowMs - readAt > USAGE_MAX_AGE_MS;
        if (stale && !reread.has(instanceId)) {
          reread.add(instanceId);
          yield* registry
            .refreshUsageLimits(instanceId, { fresh: true })
            .pipe(Effect.timeoutOption(USAGE_READ_TIMEOUT));
          look.accounts = { ...accounts, providers: yield* registry.getProviders };
          continue;
        }
        // The read can also time out or join another one, and then the old answer still stands.
        if (stale || (reread.has(instanceId) && usageLimits?.failedCheckAt !== undefined)) {
          refused.add(instanceId);
          continue;
        }
      }
      if (decision.toModel !== undefined && target !== undefined) {
        const turn = runsOfTurn(
          run,
          (yield* projections.getThreadRecords(thread.id, ["runs"], {})).runs,
        );
        const { turnItems } = yield* projections.getThreadRecords(thread.id, ["turnItems"], {
          turnItemTypes: ["user_message"],
          turnItemRunIds: turn.map((source) => source.id),
        });
        const sent = turnItems.flatMap((item) => (item.type === "user_message" ? [item] : []));
        if (!handoffFits(sent, target, decision.modelSelection.model)) {
          refused.add(decision.modelSelection.instanceId);
          continue;
        }
      }
      const { runs, runtimeRequests } = yield* projections.getThreadRecords(
        thread.id,
        ["runs", "runtimeRequests"],
        { runStatuses: ["queued"], runtimeRequestStatuses: ["pending"] },
      );
      // Already moved; the answer to its open question starts the turn.
      if (latest?.ofRunId === run.id && runtimeRequests.length > 0) return idle;
      const result = yield* threads
        .dispatch({
          type: "thread.account-switch",
          // A new id each time: the command checks the chat itself, and a refused id stays refused.
          commandId: CommandId.make(
            `account-switch:${run.id}:${decision.modelSelection.instanceId}:${accounts.nowMs}`,
          ),
          threadId: thread.id,
          ofRunId: run.id,
          modelSelection: decision.modelSelection,
          fromLabel: decision.fromLabel,
          toLabel: decision.toLabel,
          resetAt: failure.resetAt ?? null,
          usedInstanceIds: decision.usedInstanceIds,
          ...(decision.toModel === undefined ? {} : { toModel: decision.toModel }),
          ...(decision.runtimeMode === undefined ? {} : { runtimeMode: decision.runtimeMode }),
          queuedSelections: runs.flatMap((queued) =>
            queued.providerInstanceId !== run.providerInstanceId || target === undefined
              ? []
              : [
                  {
                    runId: queued.id,
                    modelSelection:
                      selectionOnAccount(accounts, queued.modelSelection, target) ??
                      decision.modelSelection,
                  },
                ],
          ),
        })
        .pipe(
          Effect.map(({ storedEvents }) => ({ acted: storedEvents.length > 0, recheckAtMs: null })),
          Effect.catchTags({
            // This account can no longer take the chat, so the next one in the order may.
            ThreadManagementProviderInstanceDisabledError: () => Effect.succeed(null),
            OrchestratorProviderAdapterError: () => Effect.succeed(null),
          }),
        );
      if (result !== null) return result;
      refused.add(decision.modelSelection.instanceId);
    }
  });

  const wakes = orchestrator.streamDomainEvents.pipe(
    Stream.filter(endsOnError),
    Stream.tap(() => due.invalidate),
  );

  const sweep = Effect.fn("AccountSwitchWorker.sweep", { attributes: routineSpan })(function* () {
    const now = yield* DateTime.now;
    const nowMs = DateTime.toEpochMillis(now);
    if (yield* due.isIdle(nowMs)) return;
    const readVersion = yield* due.version;
    const preferences = yield* settings.getSettings;
    let wakeAtMs = Number.POSITIVE_INFINITY;
    let acted = false;
    if (accountSwitchEnabled(preferences)) {
      const candidates = yield* projections.getAccountSwitchCandidates(
        DateTime.subtract(now, { milliseconds: MAX_OVERDUE_ARM_MS }),
      );
      if (candidates.length > 0) {
        const accounts: AccountsNow = {
          settings: preferences,
          providers: yield* registry.getProviders,
          limits: yield* projections.getActiveAccountLimits({
            now,
            unknownSince: DateTime.subtract(now, { milliseconds: UNKNOWN_RESET_HOLD_MS }),
          }),
          nowMs,
        };
        const look = { accounts, reread: new Set<ProviderInstanceId>() };
        for (const candidate of candidates) {
          const outcome = yield* switchAccount(look, candidate).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("orchestration-v2.account-switch.failed", {
                threadId: candidate.thread.id,
                cause,
              }).pipe(Effect.as({ acted: true, recheckAtMs: null })),
            ),
          );
          acted ||= outcome.acted;
          if (outcome.recheckAtMs !== null) wakeAtMs = Math.min(wakeAtMs, outcome.recheckAtMs);
        }
      }
    }
    // A sweep that acted, or failed to, looks again on the next tick.
    if (!acted) yield* due.record(readVersion, wakeAtMs, nowMs);
  });
  return { sweep, wakes };
});

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const { sweep, wakes } = yield* makeSweep;
    const scheduler = yield* Scheduler.Scheduler;
    yield* scheduler.register("account-switch", sweep(), wakes);
  }),
);
