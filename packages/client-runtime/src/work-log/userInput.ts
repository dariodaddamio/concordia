import {
  type MessageId,
  type OrchestrationV2TurnItem,
  type TurnItemId,
  type UserInputAttachmentAnswerPayload,
} from "@concordia/contracts";
import {
  answeredRequestText,
  questionAnswerEntries,
  questionReply,
} from "@concordia/shared/questionAnswers";
import { mSource, msg, type M } from "gt-i18n";

export function userInputRequestQuestions(item: OrchestrationV2TurnItem | undefined) {
  return item?.type === "user_input_request" ? item.questions : undefined;
}

export function getQuestionAnswerHistory(
  answer: UserInputAttachmentAnswerPayload,
  questions: ReturnType<typeof userInputRequestQuestions>,
  resolve: M = mSource,
) {
  const entries = questionAnswerEntries(answer, questions).map(
    ({ noneSelected, skipped, ...entry }) => ({
      ...entry,
      text: skipped
        ? resolve(msg({ context: "a question left open" })`Skipped`)
        : noneSelected
          ? resolve(msg("None selected"))
          : entry.text,
    }),
  );
  const preview =
    entries
      .map((entry) => entry.text)
      .filter(Boolean)
      .join(" · ") ||
    entries.flatMap((entry) => entry.attachments.map((file) => file.name)).join(", ");
  return { entries, preview: preview.replace(/\s+/g, " ").trim() };
}

/** The question card a user's message answers, for the line that names the question above it. */
export interface MessageAnswerTo {
  readonly itemId: TurnItemId;
  readonly question: string;
}

const answerCopy = (resolve: M) => ({
  skipped: resolve(msg({ context: "a question left open" })`Skipped`),
  noneSelected: resolve(msg("None selected")),
});

const oneLine = (texts: ReadonlyArray<string>) =>
  texts
    .map((text) => text.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join(" · ");

const messageAnswerTo = (item: {
  readonly id: TurnItemId;
  readonly questions: ReadonlyArray<{ readonly question: string }>;
}): MessageAnswerTo => ({
  itemId: item.id,
  question: oneLine(item.questions.map(({ question }) => question)),
});

/** A reply to a question card in the user's own words, or undefined for any other message. */
export function readMessageAnswer(
  message: { readonly messageId: MessageId; readonly text: string },
  requests: Parameters<typeof questionReply>[1],
  resolve: M = mSource,
): { readonly text: string; readonly answerTo: MessageAnswerTo } | undefined {
  const reply = questionReply(message, requests, answerCopy(resolve));
  return reply && { text: reply.text, answerTo: messageAnswerTo(reply.request) };
}

/** The same for an answer that the server has not confirmed yet, from the card it answers. */
export const readSentAnswer = (
  request: Extract<OrchestrationV2TurnItem, { type: "user_input_request" }>,
  resolve: M = mSource,
) => ({
  text: answeredRequestText(request, answerCopy(resolve)),
  answerTo: messageAnswerTo(request),
});

export function getQuestionTextPreview(answer: UserInputAttachmentAnswerPayload): string {
  return oneLine(Object.values(answer.questionTextById ?? {}));
}
