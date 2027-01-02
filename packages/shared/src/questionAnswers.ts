import {
  decisionAnswerRequestId,
  isDecisionReplyMessage,
  type MessageId,
  type OrchestrationV2TurnItem,
  type OrchestrationV2UserInputQuestion,
  type ProviderUserInputAnswers,
  type UserInputAttachmentAnswerPayload,
} from "@concordia/contracts";
import { composerContextProviderTextForDisplay } from "./composerContextReferences.ts";
import { entryById, isReview } from "./reviewCard.ts";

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

interface AnsweredOptions {
  readonly options: ReadonlyArray<{
    readonly label: string;
    readonly value?: string | undefined;
  }>;
}

/** Whether an answer is the user's own text, not an option or a skip. */
export const isTypedAnswer = (question: AnsweredOptions, entry: string) =>
  entry !== SKIPPED_QUESTION_ANSWER &&
  !question.options.some((option) => option.label === entry || option.value === entry);

/** An answer taken apart: the options that were chosen and the user's own words. */
export function readQuestionAnswer(
  question: Pick<OrchestrationV2UserInputQuestion, "options">,
  value: unknown,
): {
  readonly chosen: ReadonlyArray<OrchestrationV2UserInputQuestion["options"][number]>;
  readonly typed: string;
  readonly skipped: boolean;
} {
  const entries = (Array.isArray(value) ? value : [value]).filter(
    (entry): entry is string => typeof entry === "string",
  );
  const chosen = question.options.filter(({ label, value: own }) => entries.includes(own ?? label));
  return {
    chosen,
    typed: entries
      .filter((entry) => isTypedAnswer(question, entry))
      .map((entry) => composerContextProviderTextForDisplay(withoutAttachmentLines(entry)))
      .join("\n\n")
      .trim(),
    skipped: entries.includes(SKIPPED_QUESTION_ANSWER),
  };
}

/** What the agent reads for a question whose options were all left out. */
export const NONE_SELECTED_ANSWER = "None selected";

/** One answer as it stands below its question in the message the agent reads. */
export function formatQuestionReplyText(
  question: AnsweredOptions,
  answer: string | ReadonlyArray<string>,
): string {
  const resolve = (entry: string) =>
    question.options.find((option) => option.value === entry)?.label ?? entry;
  if (typeof answer === "string") return resolve(answer).trim();
  // Typed text gets a line of its own, so its commas do not read as more options.
  return [
    answer
      .filter((entry) => !isTypedAnswer(question, entry))
      .map(resolve)
      .join(", "),
  ]
    .concat(answer.filter((entry) => isTypedAnswer(question, entry)))
    .filter((part) => part.length > 0)
    .join("\n")
    .trim();
}

/** Whether the options only offer to send nothing, which typed text contradicts. */
export const offersOnlyEmptyAnswer = (question: AnsweredOptions): boolean =>
  question.options.length > 0 && question.options.every(({ value }) => value === "");

/**
 * The answers as an agent's own question tool takes them. Such a tool has one value for a question
 * with one choice, so an option with text beside it goes there as text, the option first.
 */
export function answersForProvider(
  questions: ReadonlyArray<
    Pick<OrchestrationV2UserInputQuestion, "id" | "options" | "multiSelect">
  >,
  answers: ProviderUserInputAnswers,
): ProviderUserInputAnswers {
  return Object.fromEntries(
    Object.entries(answers).map(([id, answer]) => {
      const question = questions.find((candidate) => candidate.id === id);
      if (!question || question.multiSelect === true) return [id, answer];
      if (!Array.isArray(answer) || answer.length < 2) return [id, answer];
      return [
        id,
        answer
          .filter((entry): entry is string => typeof entry === "string")
          .filter((entry) => entry !== "" || !offersOnlyEmptyAnswer(question))
          .map((entry) => question.options.find(({ value }) => value === entry)?.label ?? entry)
          .join("\n\n"),
      ];
    }),
  );
}

type UserInputRequest = Extract<OrchestrationV2TurnItem, { type: "user_input_request" }>;

/** What an agent does after it put something in the user's box. */
export const listedInstruction = (when: "now" | "later") =>
  `It is in the user's box, so do not repeat it in your reply. ${
    when === "now" ? "Finish what does not depend on it, then stop." : "Go on."
  } The answer arrives as a chat message. Once it is outdated, call pending_request with action withdraw and this requestId, or pass it as \`replaces\` to change it.`;

/** What an agent does with a question back. It stands in the tool result and in the chat message. */
export const clarificationInstruction = (requestId: string) =>
  `This is a question back, not an answer. If its text already decides the matter, act on it, do not ask that question again, and close the card: call ask_question with afterClarification ${requestId} and only the questions it leaves open, or an empty list. Otherwise answer it in chat first, then call ask_question with afterClarification ${requestId} and the questions that are still open. Keep the question text and option labels, and use a new clientRequestId.`;

/** What stands around the follow-up question a user sends from a card, for the agent to read. */
export function clarificationReplyFrame(
  request: Pick<UserInputRequest, "questions" | "requestId">,
  questionId: string,
  /** The words of an earlier version, which stored messages still have. */
  earlier = false,
) {
  if (isReview(request.questions)) {
    const header = request.questions.find((question) => question.id === questionId)?.header;
    return {
      before: `Question about review item "${header ?? questionId}" (id: ${questionId}):\n`,
      after:
        "\n\nReply in chat. The review stays open and its answers will arrive here, so do not send it again.",
    };
  }
  return {
    before:
      "The user has not answered these questions:\n" +
      request.questions.map((question) => question.question).join("\n") +
      "\n\nClarification from the user:\n",
    after: earlier
      ? "\n\nReply in chat. To repeat the decision, call ask_question with the same question text and option labels, afterClarification " +
        request.requestId +
        ", and a fresh clientRequestId."
      : "\n\n" + clarificationInstruction(request.requestId),
  };
}

interface ReplyPart {
  readonly question: string;
  /** Empty when only files answered the question. */
  readonly text: string;
}

function sentReplyParts({ questions, questionAnswer }: UserInputRequest): ReadonlyArray<ReplyPart> {
  if (questionAnswer === undefined) return [];
  return questions.flatMap((question) => {
    const value = entryById(questionAnswer.answers, question.id);
    const files = entryById(questionAnswer.attachmentsByQuestionId, question.id) ?? [];
    const part = (text: string) => [{ question: question.question, text }];
    if (Array.isArray(value) && value.length === 0 && question.multiSelect && !question.required) {
      return part(NONE_SELECTED_ANSWER);
    }
    const text =
      typeof value === "string" || Array.isArray(value)
        ? formatQuestionReplyText(question, value as string | ReadonlyArray<string>)
        : "";
    return text === "" && files.length === 0 ? [] : part(text);
  });
}

const replyPartText = ({ question, text }: ReplyPart) =>
  text === "" ? question : `${question}\n${text}`;

/**
 * The answers in a reply, without the questions above them. Undefined where the questions do not
 * stand in the text exactly as the request asked them, so nothing the user typed can be lost.
 */
function answersWithoutQuestions(
  text: string,
  parts: ReadonlyArray<ReplyPart>,
): ReadonlyArray<string> | undefined {
  if (parts.length === 0) return undefined;
  if (parts.map(replyPartText).join("\n\n") === text) return parts.map((part) => part.text);
  // An older version joined an answer in another way, or the message was edited while it waited.
  const answers: string[] = [];
  let position = 0;
  for (const [index, { question }] of parts.entries()) {
    if (!text.startsWith(question, position)) return undefined;
    position += question.length;
    const next = parts[index + 1];
    const separator = next === undefined ? undefined : `\n\n${next.question}`;
    const end = separator === undefined ? text.length : text.indexOf(separator, position);
    if (end === -1 || (separator !== undefined && text.includes(separator, end + 1))) {
      return undefined;
    }
    const answer = text.slice(position, end);
    if (answer !== "" && !answer.startsWith("\n")) return undefined;
    answers.push(answer.slice(1));
    position = end + 2;
  }
  return answers;
}

const ENGLISH_COPY = { skipped: "Skipped", noneSelected: NONE_SELECTED_ANSWER };

const joinAnswers = (answers: ReadonlyArray<string>, copy: typeof ENGLISH_COPY) =>
  answers
    .map((answer) =>
      answer === SKIPPED_QUESTION_ANSWER
        ? copy.skipped
        : answer === NONE_SELECTED_ANSWER
          ? copy.noneSelected
          : answer,
    )
    .filter((answer) => answer !== "")
    .join("\n\n");

/** What `questionReply` will read once the server has stored the answers on the card. */
export const answeredRequestText = (request: UserInputRequest, copy = ENGLISH_COPY) =>
  joinAnswers(
    sentReplyParts(request).map((part) => part.text),
    copy,
  );

/** The stored answers as a message to the agent, each below its question. */
export const answeredRequestMessage = (request: UserInputRequest) =>
  sentReplyParts(request).map(replyPartText).join("\n\n");

/** The question cards among some items, for `questionReply`. */
export const questionRequestsById = (
  items: Iterable<OrchestrationV2TurnItem>,
): ReadonlyMap<string, UserInputRequest> => {
  const requests = new Map<string, UserInputRequest>();
  for (const item of items) {
    if (item.type === "user_input_request") requests.set(item.requestId, item);
  }
  return requests;
};

/**
 * The question card a user message replies to and the user's own words in it. The stored text
 * also holds the questions, which the agent needs and a reader sees elsewhere. Undefined for any
 * other message, and for a reply that no given request explains.
 */
export function questionReply(
  message: { readonly messageId: MessageId; readonly text: string },
  requests: ReadonlyMap<string, UserInputRequest>,
  copy = ENGLISH_COPY,
): { readonly request: UserInputRequest; readonly text: string } | undefined {
  const { messageId, text } = message;
  if (!isDecisionReplyMessage(messageId)) return undefined;
  const requestId = decisionAnswerRequestId(messageId);
  if (requestId === undefined) {
    for (const request of requests.values()) {
      for (const { id } of request.questions) {
        for (const earlier of [false, true]) {
          const { before, after } = clarificationReplyFrame(request, id, earlier);
          if (
            text.length >= before.length + after.length &&
            text.startsWith(before) &&
            text.endsWith(after)
          ) {
            return { request, text: text.slice(before.length, -after.length) };
          }
        }
      }
    }
    return undefined;
  }
  const request = requests.get(requestId);
  if (request === undefined) return undefined;
  const answers = answersWithoutQuestions(text, sentReplyParts(request));
  if (answers === undefined) return undefined;
  return { request, text: joinAnswers(answers, copy) };
}
