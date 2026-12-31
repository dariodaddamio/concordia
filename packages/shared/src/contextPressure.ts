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
/**
 * What a session must gain before the limit in tokens moves it again. A move writes about this much
 * anew, so an earlier one costs more than it saves.
 */
const FRESH_SESSION_GROWTH_TOKENS = 50_000;
const URGENT_WINDOW_SHARE = 0.92;
const URGENT_COMPACTION_SHARE = 1.035;

type ContextUsage = {
  readonly usedTokens: number;
  readonly maxTokens?: ThreadTokenUsageSnapshot["maxTokens"] | null;
  readonly autoCompactThreshold?: ThreadTokenUsageSnapshot["autoCompactThreshold"] | null;
};

type FreshSessionStart = {
  /** The setting `freshSessionPercent`. */
  readonly percent: number;
  /** The setting `freshSessionTokenLimit`; null when it is off or the server has none. */
  readonly tokenLimit: number | null;
  readonly driver: ProviderDriverKind | null | undefined;
  /** From `tokensAfterMove`: large instructions and a large map may not end the session at once. */
  readonly movedTokens?: number | undefined;
};

/** Where the next message starts a fresh session, or undefined when no limit is known. */
export function freshSessionTokens(
  usage: Omit<ContextUsage, "usedTokens">,
  start: FreshSessionStart,
): number | undefined {
  const { maxTokens, autoCompactThreshold } = usage;
  const compactsAt =
    autoCompactThreshold ??
    (start.driver === "codex" && maxTokens != null
      ? maxTokens * CODEX_COMPACTION_WINDOW_SHARE
      : undefined);
  const tokens = Math.min(
    maxTokens == null ? Infinity : (maxTokens * start.percent) / 100,
    start.tokenLimit == null
      ? Infinity
      : Math.max(start.tokenLimit, (start.movedTokens ?? 0) + FRESH_SESSION_GROWTH_TOKENS),
    compactsAt === undefined ? Infinity : compactsAt * FRESH_SESSION_COMPACTION_SHARE,
  );
  return tokens === Infinity ? undefined : tokens;
}

/**
 * Whether the next message starts a fresh session: early enough for one more turn, and before a
 * provider compacts by itself.
 */
export function contextIsFull(
  usage: ContextUsage | null | undefined,
  start: FreshSessionStart,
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

/**
 * What the session in use held after its first turn, when the chat moved to it from another one.
 * Undefined for a chat's first session, and when the loaded history starts later than the move.
 * Some providers report no size for a turn: theirs is known only until the second one.
 */
export function tokensAfterMove(
  projection: {
    readonly attempts: ReadonlyArray<
      Pick<OrchestrationV2RunAttempt, "id" | "nativeThreadId" | "rootNodeId">
    >;
    readonly providerTurns: ReadonlyArray<
      Pick<
        OrchestrationV2ProviderTurn,
        "providerThreadId" | "runAttemptId" | "nodeId" | "ordinal" | "tokenUsage"
      >
    >;
  },
  providerThread:
    | Pick<OrchestrationV2ProviderThread, "id" | "nativeThreadRef" | "contextUsage">
    | null
    | undefined,
): number | undefined {
  const nativeId = providerThread?.nativeThreadRef?.nativeId;
  if (
    nativeId == null ||
    !projection.attempts.some(
      (attempt) => attempt.nativeThreadId !== undefined && attempt.nativeThreadId !== nativeId,
    )
  )
    return undefined;
  const attempts = new Map(projection.attempts.map((attempt) => [attempt.id, attempt]));
  let first: (typeof projection.providerTurns)[number] | undefined;
  let turns = 0;
  for (const turn of projection.providerTurns) {
    if (turn.providerThreadId !== providerThread!.id || turn.runAttemptId === null) continue;
    const attempt = attempts.get(turn.runAttemptId);
    if (attempt?.nativeThreadId !== nativeId || attempt.rootNodeId !== turn.nodeId) continue;
    turns += 1;
    if (first === undefined || turn.ordinal < first.ordinal) first = turn;
  }
  return (
    first?.tokenUsage?.usedTokens ??
    (turns === 1 ? providerThread!.contextUsage?.usedTokens : undefined)
  );
}
