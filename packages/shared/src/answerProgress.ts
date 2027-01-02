import {
  decisionAnswerRequestId,
  type OrchestrationV2AnswerState,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Run,
  type RunId,
} from "@concordia/contracts";
import type * as DateTime from "effect/DateTime";

import { latestExecutedRun } from "./orchestrationV2ThreadError.ts";

/** Starts the id of a message that is sent again after it no longer fit the context. */
export const CONTEXT_OVERFLOW_RESEND_PREFIX = "message:context-overflow-resend:";

export type AnswerRun = Pick<
  OrchestrationV2Run,
  | "id"
  | "ordinal"
  | "status"
  | "startedAt"
  | "completedAt"
  | "userMessageId"
  | "restartContinuationOfRunId"
  | "manualContinuationOfRunId"
  | "usageLimitContinuationOfRunId"
>;

export interface AnswerProgress {
  readonly state: OrchestrationV2AnswerState;
  readonly endedAt: DateTime.Utc | null;
}

const goesOnWith = (run: AnswerRun): string | undefined =>
  run.restartContinuationOfRunId ??
  run.manualContinuationOfRunId ??
  run.usageLimitContinuationOfRunId ??
  (run.userMessageId.startsWith(CONTEXT_OVERFLOW_RESEND_PREFIX)
    ? run.userMessageId.slice(CONTEXT_OVERFLOW_RESEND_PREFIX.length)
    : undefined);

const SENT: AnswerProgress = { state: "sent", endedAt: null };

/**
 * How far the turn with an answer got, `runId` being the turn of the message that carries it.
 * A turn that broke off goes on in the turns that continue it. Undefined when the turn is unknown
 * or taken back, and for one that broke off before the chat moved on to something else.
 * `unread`: the running agent has not read the message yet.
 */
export function answerProgress(
  runId: RunId | null,
  runs: ReadonlyArray<AnswerRun>,
  unread: boolean,
): AnswerProgress | undefined {
  if (runId === null) return SENT;
  let run = runs.find(({ id }) => id === runId);
  for (const seen = new Set<string>(); run !== undefined && !seen.has(run.id);) {
    seen.add(run.id);
    if (run.status === "completed") break;
    const { id } = run;
    run = runs.findLast((later) => goesOnWith(later) === id) ?? run;
  }
  switch (run?.status) {
    case undefined:
    case "rolled_back":
      return undefined;
    case "queued":
      return { state: "queued", endedAt: null };
    case "preparing":
    case "starting":
      return SENT;
    case "running":
    case "waiting":
      return unread ? SENT : { state: "working", endedAt: null };
    case "completed":
      return { state: "ended", endedAt: run.completedAt };
    case "failed":
    case "interrupted":
    case "cancelled": {
      const { completedAt: endedAt, startedAt, status } = run;
      const unsent = status === "cancelled" && startedAt === null;
      const latest = latestExecutedRun(runs);
      const movedOn = unsent
        ? latest?.startedAt != null &&
          endedAt !== null &&
          latest.startedAt.epochMilliseconds >= endedAt.epochMilliseconds
        : latest !== null && latest.id !== run.id;
      if (movedOn) return undefined;
      return { state: unsent ? "unsent" : status === "failed" ? "failed" : "stopped", endedAt };
    }
  }
}

/** The answers among some messages, each request's newest one. */
export function answerMessages<
  M extends Pick<OrchestrationV2ConversationMessage, "id" | "role" | "createdBy">,
>(messages: ReadonlyArray<M>): ReadonlyMap<string, M> {
  const answers = new Map<string, M>();
  for (const message of messages) {
    const requestId = message.role === "user" ? decisionAnswerRequestId(message.id) : undefined;
    if (requestId !== undefined) answers.set(requestId, message);
  }
  return answers;
}
