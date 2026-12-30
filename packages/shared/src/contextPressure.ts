import type {
  ModelSelection,
  OrchestrationV2ProviderThread,
  OrchestrationV2ProviderTurn,
  OrchestrationV2RunAttempt,
  ProviderDriverKind,
  ThreadTokenUsageSnapshot,
} from "@concordia/contracts";

import { getModelSelectionStringOptionValue } from "./model.ts";

const FRESH_SESSION_COMPACTION_SHARE = 0.9;
/** Codex compacts here at the latest, cannot turn that off and does not report it. */
const CODEX_COMPACTION_WINDOW_SHARE = 0.9;
const URGENT_WINDOW_SHARE = 0.92;
const URGENT_COMPACTION_SHARE = 1.035;

type ContextUsage = {
  readonly usedTokens: number;
  readonly maxTokens?: ThreadTokenUsageSnapshot["maxTokens"] | null;
  readonly autoCompactThreshold?: ThreadTokenUsageSnapshot["autoCompactThreshold"] | null;
};

/** Where the next message starts a fresh session, or undefined when no limit is known. */
export function freshSessionTokens(
  usage: Omit<ContextUsage, "usedTokens">,
  /** `percent` is the setting `freshSessionPercent`. */
  start: { readonly percent: number; readonly driver: ProviderDriverKind | null | undefined },
): number | undefined {
  const { maxTokens, autoCompactThreshold } = usage;
  const compactsAt =
    autoCompactThreshold ??
    (start.driver === "codex" && maxTokens != null
      ? maxTokens * CODEX_COMPACTION_WINDOW_SHARE
      : undefined);
  const tokens = Math.min(
    maxTokens == null ? Infinity : (maxTokens * start.percent) / 100,
    compactsAt === undefined ? Infinity : compactsAt * FRESH_SESSION_COMPACTION_SHARE,
  );
  return tokens === Infinity ? undefined : tokens;
}

/** Whether a fresh session starts within `points` percent of the window from here. */
export function contextIsNearlyFull(
  usage: ContextUsage | null | undefined,
  start: Parameters<typeof freshSessionTokens>[1],
  points: number,
): boolean {
  const tokens = usage == null ? undefined : freshSessionTokens(usage, start);
  if (tokens === undefined) return false;
  const window = usage!.maxTokens ?? usage!.autoCompactThreshold!;
  return usage!.usedTokens >= tokens - (window * points) / 100;
}

/**
 * Whether the next message starts a fresh session: early enough for one more turn, and before a
 * provider compacts by itself.
 */
export function contextIsFull(
  usage: ContextUsage | null | undefined,
  start: Parameters<typeof freshSessionTokens>[1],
): boolean {
  const tokens = usage == null ? undefined : freshSessionTokens(usage, start);
  return tokens !== undefined && usage!.usedTokens >= tokens;
}

/**
 * Past this point another turn may not fit, so a fresh session no longer waits for work. It belongs
 * to the real window: a lower chosen start must not end work any earlier.
 */
export function contextIsUrgent(usage: ContextUsage | null | undefined): boolean {
  if (usage == null) return false;
  return (
    usage.usedTokens >=
    Math.min(
      usage.maxTokens == null ? Infinity : usage.maxTokens * URGENT_WINDOW_SHARE,
      usage.autoCompactThreshold == null
        ? Infinity
        : usage.autoCompactThreshold * URGENT_COMPACTION_SHARE,
    )
  );
}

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
