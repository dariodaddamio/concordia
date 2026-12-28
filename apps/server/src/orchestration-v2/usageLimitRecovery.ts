import { CommandId, MessageId, type OrchestrationV2Command } from "@concordia/contracts";
import * as DateTime from "effect/DateTime";
import type * as ProjectionStore from "./ProjectionStore.ts";

export const MAX_OVERDUE_ARM_MS = 24 * 60 * 60 * 1000;
/** A limit without a reported reset keeps its account out for this long. */
export const UNKNOWN_RESET_HOLD_MS = 60 * 60 * 1_000;

const MINUTE_MS = 60_000;
/** Longer than any window a provider sells, so a later reset is a wrong one. */
const MAX_RESET_AHEAD_MS = 35 * 24 * 60 * MINUTE_MS;
/** The wait after each try that found the limit still there. After the last one a person decides. */
const RETRY_WAITS_MS = [0, 5, 15, 60, 180, 360].map((minutes) => minutes * MINUTE_MS);

/**
 * When a chat stopped by a limit goes on by itself, or null once every retry was used. `known` is
 * false when the provider named no usable reset, so the time is only a next try.
 */
export function limitResumePlan(input: {
  readonly resetAt: string | null | undefined;
  readonly limitedAtMs: number;
  readonly attempt: number;
}): { readonly atMs: number; readonly known: boolean } | null {
  const wait = RETRY_WAITS_MS[input.attempt];
  if (wait === undefined) return null;
  const resetMs = input.resetAt == null ? Number.NaN : Date.parse(input.resetAt);
  const known = resetMs > input.limitedAtMs && resetMs - input.limitedAtMs <= MAX_RESET_AHEAD_MS;
  return known
    ? { atMs: Math.max(resetMs, input.limitedAtMs + wait), known }
    : {
        atMs: input.limitedAtMs + Math.max(UNKNOWN_RESET_HOLD_MS * 2 ** input.attempt, wait),
        known,
      };
}

export function limitRecoveryCommand(
  thread: ProjectionStore.ProjectionLimitRecoveryCandidate,
  autoResumeSetting: boolean,
  nowMs: number,
  snooze = false,
): OrchestrationV2Command | null {
  if (
    thread.status !== "failed" ||
    thread.lastErrorClass !== "usage_limit" ||
    !thread.latestRunId ||
    thread.archivedAt !== null ||
    thread.settledOverride === "settled" ||
    thread.pendingRuntimeRequest !== null
  )
    return null;
  // A turn that never started owes its first try, whatever the setting says about later ones.
  const autoResume = autoResumeSetting || thread.heldLaunch === true;
  const recovery = thread.limitRecovery;
  if (recovery?.runId !== thread.latestRunId) {
    const attempt = thread.limitAttempt ?? 0;
    const limitedAtMs = DateTime.toEpochMillis(thread.latestRunCompletedAt ?? thread.updatedAt);
    const plan = limitResumePlan({ resetAt: thread.usageLimitResetAt, limitedAtMs, attempt });
    const atMs = plan?.atMs ?? limitedAtMs;
    if (nowMs - atMs > MAX_OVERDUE_ARM_MS) return null;
    const snoozes = snooze && plan?.known === true && atMs > nowMs;
    if (!autoResume && !snoozes) return null;
    return {
      type: "thread.metadata.update",
      commandId: CommandId.make(`limit-arm:${thread.id}:${thread.latestRunId}:${atMs}`),
      threadId: thread.id,
      limitRecovery: {
        runId: thread.latestRunId,
        resetAt: DateTime.formatIso(DateTime.makeUnsafe(atMs)),
        autoResume: autoResume && plan !== null,
        snooze: snoozes,
        automatic: true,
        ...(attempt === 0 ? {} : { attempt }),
        ...(plan === null ? { gaveUp: true } : {}),
      },
    };
  }
  const resetMs = Date.parse(recovery.resetAt);
  if (
    recovery.automatic === true &&
    recovery.gaveUp !== true &&
    recovery.autoResume !== autoResume &&
    nowMs - resetMs <= MAX_OVERDUE_ARM_MS
  )
    return {
      type: "thread.metadata.update",
      commandId: CommandId.make(
        `limit-setting:${thread.id}:${thread.latestRunId}:${autoResume}:${nowMs}`,
      ),
      threadId: thread.id,
      limitRecovery: {
        runId: recovery.runId,
        resetAt: recovery.resetAt,
        autoResume,
        automatic: true,
      },
    };
  if (
    !recovery.autoResume ||
    !(resetMs <= nowMs) ||
    (thread.snoozedUntil != null && DateTime.toEpochMillis(thread.snoozedUntil) > nowMs)
  )
    return null;
  const identity = `${thread.id}:${thread.latestRunId}:${resetMs}`;
  const deliveryIdentity = `${identity}:${recovery.requestId ?? "legacy"}`;
  return {
    type: "message.dispatch",
    commandId: CommandId.make(`limit-resume:${deliveryIdentity}`),
    messageId: MessageId.make(`limit-resume:${deliveryIdentity}`),
    threadId: thread.id,
    usageLimitContinuationOfRunId: thread.latestRunId,
    ...(recovery.requestId === undefined
      ? {}
      : { usageLimitRecoveryRequestId: recovery.requestId }),
    text: "Continue where you left off.",
    attachments: [],
    dispatchMode: { type: "start_immediately" },
    createdBy: "agent",
    creationSource: "server",
  };
}
