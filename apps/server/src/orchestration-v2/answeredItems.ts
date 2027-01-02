import {
  IsoDateTime,
  OrchestrationV2Actor,
  type OrchestrationV2AnsweredItem,
  type OrchestrationV2AppThread,
  OrchestrationV2Run,
  OrchestrationV2TurnItemJson,
  RunId,
  RuntimeRequestId,
} from "@concordia/contracts";
import { answerProgress } from "@concordia/shared/answerProgress";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { questionsDetail } from "./attention.ts";

/** Answers a shell reads per chat, newest first, and the turns that can hold them. */
export const MAX_ANSWERED_ROWS = 12;
export const MAX_ANSWERED_RUNS = 40;

const { id, ordinal, status, userMessageId } = OrchestrationV2Run.fields;
const continuationOf = Schema.optional(RunId);
const time = Schema.NullOr(Schema.DateTimeUtcFromString);
const Answer = Schema.Struct({
  requestId: RuntimeRequestId,
  answeredAt: IsoDateTime,
  channel: Schema.NullOr(Schema.String),
  message: Schema.NullOr(
    Schema.Struct({
      runId: Schema.NullOr(RunId),
      createdBy: Schema.NullOr(OrchestrationV2Actor),
      unread: Schema.Boolean,
    }),
  ),
  item: Schema.NullOr(OrchestrationV2TurnItemJson),
});
const AnswerRunRow = Schema.Struct({
  id,
  ordinal,
  status,
  userMessageId,
  startedAt: time,
  completedAt: time,
  restartContinuationOfRunId: continuationOf,
  manualContinuationOfRunId: continuationOf,
  usageLimitContinuationOfRunId: continuationOf,
});
const decodeRows = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      answers: Schema.Array(Schema.Unknown),
      runs: Schema.Array(Schema.Unknown),
    }),
  ),
);
const decodeAnswer = Schema.decodeUnknownOption(Answer);
const decodeRun = Schema.decodeUnknownOption(AnswerRunRow);

/** Leaves out a record that cannot be read: the whole chat list is read at once. */
export const decodeAnsweredRows = (json: string) =>
  decodeRows(json).pipe(
    Effect.map(({ answers, runs }) => ({
      answers: answers.flatMap((row) => Option.toArray(decodeAnswer(row))),
      runs: runs.flatMap((row) => Option.toArray(decodeRun(row))),
    })),
  );

/**
 * The user's answers whose turn goes on or ended without the user seeing it. A failed one stays
 * for as long as nothing came after it. Nothing is stored for this, so a restart cannot lose it.
 */
export function answeredItems(
  {
    answers,
    runs,
  }: {
    readonly answers: ReadonlyArray<typeof Answer.Type>;
    readonly runs: ReadonlyArray<typeof AnswerRunRow.Type>;
  },
  thread: Pick<OrchestrationV2AppThread, "lastVisitedAt" | "lineage" | "delegatedFrom">,
): ReadonlyArray<OrchestrationV2AnsweredItem> {
  const inOrder = runs.toSorted((left, right) => left.ordinal - right.ordinal);
  const seenAt = thread.lastVisitedAt?.epochMilliseconds ?? Infinity;
  const ofAgent =
    thread.lineage.relationshipToParent === "subagent" || thread.delegatedFrom != null;
  return answers.flatMap(({ requestId, answeredAt, channel, message, item }) => {
    if (item?.type !== "user_input_request" || item.questionAnswer === undefined) return [];
    // A waiting tool call takes the answer itself and leaves no message that says who wrote it.
    if (message === null ? ofAgent : message.createdBy === "agent") return [];
    const progress = answerProgress(
      message !== null ? message.runId : channel === "pending" ? null : item.runId,
      inOrder,
      message?.unread === true,
    );
    if (progress === undefined) return [];
    const { state, endedAt } = progress;
    if (endedAt !== null && state !== "failed" && endedAt.epochMilliseconds <= seenAt) return [];
    const { prompt, step } = questionsDetail(item.questions);
    return {
      requestId,
      kind: step?.kind ?? ("decide" as const),
      prompt: prompt ?? "Question",
      answeredAt,
      state,
      ...(endedAt === null ? {} : { endedAt: DateTime.formatIso(endedAt) }),
    };
  });
}
