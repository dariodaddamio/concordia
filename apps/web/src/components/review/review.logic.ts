import {
  type OrchestrationV2TurnItem,
  type ReviewAnswer,
  type ReviewPiece,
  type ScopedThreadRef,
  type UserInputAttachmentAnswerPayload,
} from "@concordia/contracts";
import type { ThreadUserInputQuestion } from "@concordia/client-runtime/state/thread-requests";
import { isReview, entryById } from "@concordia/shared/reviewCard";

import { type M, msg, part, plural } from "gt-react";

import type { PendingUserInput } from "../../session-logic";
import type { ReviewItemDraft } from "./reviewDrafts";

export type ReviewQuestion = Pick<
  ThreadUserInputQuestion,
  "id" | "header" | "question" | "options"
> & { readonly pieces: ReadonlyArray<ReviewPiece> };

export interface Review {
  readonly requestId: PendingUserInput["requestId"];
  readonly threadRef: ScopedThreadRef;
  readonly questions: ReadonlyArray<ReviewQuestion>;
  /** What was sent before, by question id. */
  readonly sent: UserInputAttachmentAnswerPayload | undefined;
  /** Undefined for a closed review, which only shows its record. */
  readonly pending: PendingUserInput | undefined;
}

/** Only a question marked as a review opens the window; any other keeps its question card. */
export function pendingReview(
  input: PendingUserInput,
  threadRef: ScopedThreadRef,
): Review | undefined {
  if (!isReview(input.questions)) return undefined;
  return {
    requestId: input.requestId,
    threadRef,
    questions: input.questions.map((question) => ({
      ...question,
      pieces: question.review?.pieces ?? [],
    })),
    sent: input.questionAnswer,
    pending: input,
  };
}

export function closedReview(
  item: OrchestrationV2TurnItem | undefined,
  threadRef: ScopedThreadRef,
): Review | undefined {
  if (item?.type !== "user_input_request" || !isReview(item.questions)) return undefined;
  return {
    requestId: item.requestId,
    threadRef,
    questions: item.questions.map((question) => ({
      ...question,
      multiSelect: question.multiSelect ?? false,
      pieces: question.review?.pieces ?? [],
    })),
    sent: item.questionAnswer,
    pending: undefined,
  };
}

/** `ready` is answered but not sent. */
export type ReviewItemState = "open" | "ready" | "sent";

export function reviewItemState(
  review: Review,
  questionId: string,
  draft: ReviewItemDraft | undefined,
  pictureCount: number,
): ReviewItemState {
  if (review.sent !== undefined && Object.hasOwn(review.sent.answers, questionId)) return "sent";
  return draft?.verdict ||
    draft?.comment?.trim() ||
    (draft?.pins?.length ?? 0) > 0 ||
    pictureCount > 0
    ? "ready"
    : "open";
}

/** The sent answer of an item, also when an older client or an agent wrote it as text. */
export function sentReviewAnswer(review: Review, question: ReviewQuestion): ReviewAnswer {
  const answer = entryById(review.sent?.reviewAnswers, question.id);
  if (answer !== undefined) return answer;
  const text = entryById(review.sent?.answers, question.id);
  if (typeof text !== "string" || text.trim() === "") return {};
  return question.options.some((option) => (option.value ?? option.label) === text)
    ? { verdict: text }
    : { comment: text };
}

export function draftAnswer(draft: ReviewItemDraft | undefined): ReviewAnswer {
  const comment = draft?.comment?.trim();
  return {
    ...(draft?.verdict ? { verdict: draft.verdict } : {}),
    ...(comment ? { comment } : {}),
    ...(draft?.pins?.length
      ? { pins: draft.pins.map(({ id: _id, ...pin }) => ({ ...pin, comment: pin.comment.trim() })) }
      : {}),
  };
}

/** The item to show after this one: the next open one, else none. */
export function nextOpenItem(
  states: ReadonlyArray<ReviewItemState>,
  current: number,
): number | undefined {
  const order = states.map((_, offset) => (current + offset + 1) % states.length);
  return order.find((index) => index !== current && states[index] === "open");
}

/** Only the part of a review that one chat message carried. */
export function reviewPart(review: Review, messageId: string): Review {
  const answers = review.sent?.reviewAnswers ?? {};
  const inPart = (id: string) => answers[id]?.sentIn === messageId;
  if (review.sent === undefined || !Object.keys(answers).some(inPart)) return review;
  return {
    ...review,
    sent: {
      ...review.sent,
      answers: Object.fromEntries(Object.entries(review.sent.answers).filter(([id]) => inPart(id))),
    },
  };
}

export function reviewRecordLabel(review: Review, m: M): string {
  const answered = Object.keys(review.sent?.answers ?? {}).length;
  const count = review.questions.length;
  return answered >= count
    ? m(
        msg`${plural(
          { count },
          {
            one: part`Reviewed ${{ count }} thing`,
            other: part`Reviewed ${{ count }} things`,
          },
        )}`,
      )
    : m(msg`Reviewed ${{ answered }} of ${{ count }}`);
}

/** Such as "3 Good · 1 Change it", in the order the verdicts first appear. */
export function reviewVerdictSummary(review: Review, m: M): string {
  const counts = new Map<string, number>();
  for (const question of review.questions) {
    if (!Object.hasOwn(review.sent?.answers ?? {}, question.id)) continue;
    const verdict = sentReviewAnswer(review, question).verdict ?? m(msg("Comment only"));
    counts.set(verdict, (counts.get(verdict) ?? 0) + 1);
  }
  return [...counts].map(([verdict, count]) => `${count} ${verdict}`).join(" · ");
}
