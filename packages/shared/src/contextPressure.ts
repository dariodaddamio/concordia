import type {
  ModelSelection,
  OrchestrationV2ProviderThread,
  OrchestrationV2ProviderTurn,
  OrchestrationV2RunAttempt,
  ThreadTokenUsageSnapshot,
} from "@concordia/contracts";

import { getModelSelectionStringOptionValue } from "./model.ts";

const FRESH_SESSION_WINDOW_SHARE = 0.8;
const FRESH_SESSION_COMPACTION_SHARE = 0.9;

type ContextUsage = {
  readonly usedTokens: number;
  readonly maxTokens?: ThreadTokenUsageSnapshot["maxTokens"] | null;
  readonly autoCompactThreshold?: ThreadTokenUsageSnapshot["autoCompactThreshold"] | null;
};

/**
 * How close a session is to needing a fresh one: 1 is nearly full, early enough for one more turn
 * and for a provider that compacts by itself. Zero when the provider reports no limit.
 */
export function contextPressure(usage: ContextUsage | null | undefined): number {
  if (usage == null) return 0;
  const limit = Math.min(
    usage.maxTokens == null ? Infinity : usage.maxTokens * FRESH_SESSION_WINDOW_SHARE,
    usage.autoCompactThreshold == null
      ? Infinity
      : usage.autoCompactThreshold * FRESH_SESSION_COMPACTION_SHARE,
  );
  return usage.usedTokens / limit;
}

/** Past this pressure another turn may not fit, so a fresh session no longer waits for work. */
export const CONTEXT_PRESSURE_URGENT = 1.15;

/** Undefined when the window is unknown or smaller than what was used, as after a model change. */
export function contextUsedPercent(usage: ContextUsage | null | undefined): number | undefined {
  if (usage?.maxTokens == null || usage.maxTokens <= 0 || usage.usedTokens > usage.maxTokens)
    return undefined;
  return Math.round((usage.usedTokens / usage.maxTokens) * 100);
}

/** Effort or speed leave the window as it is, so a prompt that did not fit still does not. */
export const sameContextWindow = (left: ModelSelection, right: ModelSelection): boolean =>
  left.instanceId === right.instanceId &&
  left.model === right.model &&
  getModelSelectionStringOptionValue(left, "contextWindow") ===
    getModelSelectionStringOptionValue(right, "contextWindow");

/**
 * Whether an attempt ran in the session its provider thread goes on with. The row outlives a move
 * to a fresh session, and `error` marks a session that the next turn replaces. An attempt without
 * a recorded session counts as current.
 */
export function attemptInCurrentSession(
  attempt: Pick<OrchestrationV2RunAttempt, "nativeThreadId"> | undefined,
  providerThread:
    | Pick<OrchestrationV2ProviderThread, "nativeThreadRef" | "status">
    | null
    | undefined,
): boolean {
  return (
    attempt?.nativeThreadId === undefined ||
    providerThread == null ||
    (providerThread.status !== "error" &&
      attempt.nativeThreadId === providerThread.nativeThreadRef?.nativeId)
  );
}

/** Turns whose reported size describes a session that is still in use. */
export function turnsInCurrentSession<
  Turn extends Pick<OrchestrationV2ProviderTurn, "providerThreadId" | "runAttemptId">,
>(
  turns: ReadonlyArray<Turn>,
  projection: {
    readonly attempts: ReadonlyArray<Pick<OrchestrationV2RunAttempt, "id" | "nativeThreadId">>;
    readonly providerThreads: ReadonlyArray<
      Pick<OrchestrationV2ProviderThread, "id" | "nativeThreadRef" | "status">
    >;
  },
): ReadonlyArray<Turn> {
  const attempts = new Map(projection.attempts.map((attempt) => [attempt.id, attempt]));
  const providerThreads = new Map(projection.providerThreads.map((thread) => [thread.id, thread]));
  return turns.filter(
    (turn) =>
      turn.runAttemptId === null ||
      attemptInCurrentSession(
        attempts.get(turn.runAttemptId),
        providerThreads.get(turn.providerThreadId),
      ),
  );
}
