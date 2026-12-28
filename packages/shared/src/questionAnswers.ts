import type {
  OrchestrationV2UserInputQuestion,
  UserInputAttachmentAnswerPayload,
} from "@concordia/contracts";
import { composerContextProviderTextForDisplay } from "./composerContextReferences.ts";
import { entryById } from "./reviewCard.ts";

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** What the agent reads in place of an answer. Clients show their own copy for it. */
export const SKIPPED_QUESTION_ANSWER =
  "Skipped: the user left this question open on purpose and did not answer it.";

const ATTACHMENT_LINES =
  /(?:^|\n\n)(?:Attached \w+ "(?:[^"\\]|\\.)*": "(?:[^"\\]|\\.)*"(?: \(text extracted to: "(?:[^"\\]|\\.)*"\))?(?:\n|$))+$/u;

/** An answer as the user typed it, without the file paths the server adds for the agent. */
export const withoutAttachmentLines = (answer: string): string =>
  answer.replace(ATTACHMENT_LINES, "");

type AnsweredQuestion = Pick<OrchestrationV2UserInputQuestion, "id" | "options">;

export function getQuestionAnswerText(
  value: unknown,
  question?: Pick<AnsweredQuestion, "options">,
): string {
  if (typeof value === "string") {
    // Options with an explicit value were submitted as that value, not their label.
    const option = question?.options.find((candidate) => candidate.value === value);
    // Answers holding context chips are stored in provider form.
    return option ? option.label : composerContextProviderTextForDisplay(value);
  }
  if (Array.isArray(value)) {
    return value
      .map((entry) => getQuestionAnswerText(entry, question))
      .filter(Boolean)
      .join(", ");
  }
  const nested = record(value);
  return nested ? getQuestionAnswerText(nested.answers, question) : "";
}

/** Each answered question as an answered question card shows it. */
export function questionAnswerEntries(
  answer: UserInputAttachmentAnswerPayload,
  questions: readonly OrchestrationV2UserInputQuestion[] | undefined,
) {
  const ids = new Set([
    ...Object.keys(answer.questionTextById ?? {}),
    ...Object.keys(answer.answers),
    ...Object.keys(answer.attachmentsByQuestionId),
  ]);
  return Array.from(ids, (id) => {
    const question = questions?.find((candidate) => candidate.id === id);
    const value = entryById(answer.answers, id);
    const attachments = entryById(answer.attachmentsByQuestionId, id) ?? [];
    // The card shows the attachments themselves.
    const strip = (entry: unknown) =>
      typeof entry === "string" && attachments.length > 0 ? withoutAttachmentLines(entry) : entry;
    const shown = Array.isArray(value) ? value.map(strip) : strip(value);
    return {
      id,
      question: entryById(answer.questionTextById, id) || question?.question,
      text: value === SKIPPED_QUESTION_ANSWER ? "" : getQuestionAnswerText(shown, question),
      skipped: value === SKIPPED_QUESTION_ANSWER,
      // Shown as translated copy, not as the answer's own text.
      noneSelected: Boolean(
        question?.multiSelect && !question.required && Array.isArray(value) && value.length === 0,
      ),
      attachments,
    };
  });
}
