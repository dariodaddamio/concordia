import {
  type OrchestrationV2AttentionFlag,
  type OrchestrationV2PendingRuntimeRequestSummary,
  type OrchestrationV2TurnItem,
  type OrchestrationV2UserInputQuestion,
  type RuntimeRequestId,
} from "@concordia/contracts";
import * as DateTime from "effect/DateTime";

const MAX_PROMPT_LENGTH = 140;
const MAX_CHOICE_OPTIONS = 4;
const MAX_CHOICE_LABEL_LENGTH = 40;

/** Longer ones are read and answered in the chat. */
const MAX_REFUSED_COMMAND_LENGTH = 2_000;

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

export function shortLine(text: string): string | undefined {
  const line = Array.from(oneLine(text));
  if (line.length === 0) return undefined;
  return line.length <= MAX_PROMPT_LENGTH
    ? line.join("")
    : `${line
        .slice(0, MAX_PROMPT_LENGTH - 1)
        .join("")
        .trimEnd()}…`;
}

/** The choice of a lone question whose whole text and options fit the list. */
function plainChoice(
  questions: ReadonlyArray<OrchestrationV2UserInputQuestion>,
): OrchestrationV2PendingRuntimeRequestSummary["choice"] {
  const question = questions[0];
  // The list shows the whole step, so its one answer always fits.
  if (question?.step !== undefined && questions.length === 1) {
    return { questionId: question.id, options: question.options.map(({ label }) => ({ label })) };
  }
  if (
    question === undefined ||
    questions.length > 1 ||
    question.multiSelect === true ||
    question.evidence !== undefined ||
    question.review !== undefined ||
    question.initialAnswer !== undefined ||
    shortLine(question.question) !== oneLine(question.question) ||
    question.options.length === 0 ||
    question.options.length > MAX_CHOICE_OPTIONS ||
    question.options.some(
      (option) =>
        option.preview !== undefined ||
        // The answer an option submits must be the text the button shows.
        (option.value !== undefined && option.value !== option.label) ||
        option.label.length > MAX_CHOICE_LABEL_LENGTH,
    )
  ) {
    return undefined;
  }
  return {
    questionId: question.id,
    options: question.options.map(({ label, description }) => {
      const more = shortLine(description);
      return more === undefined || more === label ? { label } : { label, description: more };
    }),
  };
}

/** What the questions of one card ask, for lists that never load the thread. */
export function questionsDetail(
  questions: ReadonlyArray<OrchestrationV2UserInputQuestion>,
): Pick<OrchestrationV2PendingRuntimeRequestSummary, "prompt" | "choice" | "step"> {
  const step = questions.length === 1 ? questions[0]?.step : undefined;
  const text = questions[0]?.question ?? "";
  const prompt = step === undefined ? shortLine(text) : oneLine(text) || undefined;
  const choice = plainChoice(questions);
  return {
    ...(prompt === undefined ? {} : { prompt }),
    ...(choice === undefined ? {} : { choice }),
    ...(step === undefined ? {} : { step }),
  };
}

/** What a pending request asks, for lists that never load the thread. */
export function pendingRequestDetail(
  item: OrchestrationV2TurnItem | null | undefined,
  requestId: RuntimeRequestId,
): Pick<
  OrchestrationV2PendingRuntimeRequestSummary,
  "prompt" | "choice" | "refusedCommand" | "step"
> {
  if (item?.type === "approval_request" && item.requestId === requestId) {
    if (item.refusedCommand !== undefined) {
      const { command, folder, reason } = item.refusedCommand;
      const prompt = shortLine(command);
      return {
        ...(prompt === undefined ? {} : { prompt }),
        ...(command.length + folder.length + reason.length > MAX_REFUSED_COMMAND_LENGTH
          ? {}
          : { refusedCommand: item.refusedCommand }),
      };
    }
    const prompt = shortLine(item.prompt ?? item.reason ?? "");
    return prompt === undefined ? {} : { prompt };
  }
  if (item?.type === "user_input_request" && item.requestId === requestId) {
    return questionsDetail(item.questions);
  }
  if (item?.type === "secret_request") {
    const prompt = shortLine(item.label);
    return prompt === undefined ? {} : { prompt };
  }
  return {};
}

/** Writing in the thread answers its flags, as it moves past a link card. */
export function openAttentionFlags(
  flags: ReadonlyArray<OrchestrationV2AttentionFlag> | undefined,
  latestUserAuthoredMessageAt: DateTime.Utc | null,
): ReadonlyArray<OrchestrationV2AttentionFlag> {
  if (flags === undefined || latestUserAuthoredMessageAt === null) return flags ?? [];
  const writtenAt = DateTime.toEpochMillis(latestUserAuthoredMessageAt);
  return flags.filter((flag) => Date.parse(flag.createdAt) >= writtenAt);
}
