import { offersOnlyEmptyAnswer } from "@concordia/shared/questionAnswers";

/** The question fields answer handling reads. Web and mobile question types both fit it. */
export interface PendingUserInputQuestion {
  readonly id: string;
  readonly options: ReadonlyArray<{ readonly label: string; readonly value?: string | undefined }>;
  readonly multiSelect?: boolean | undefined;
  readonly minSelections?: number | undefined;
  readonly allowCustomAnswer?: boolean | undefined;
  readonly initialAnswer?: string | undefined;
  readonly required?: boolean | undefined;
}

export interface PendingUserInputDraftAnswer {
  readonly selectedOptionValues?: ReadonlyArray<string>;
  readonly customAnswer?: string;
  readonly attachmentCount?: number;
  readonly attachmentsBlocked?: boolean;
  /** What typing replaced. A question back is no answer, so sending one brings the choice back. */
  readonly optionsBeforeText?: ReadonlyArray<string>;
  /** Left open on purpose. Choosing or typing an answer replaces it. */
  readonly skipped?: boolean;
}

export type PendingUserInputAnswer = string | ReadonlyArray<string>;

function normalizeDraftAnswer(value: string | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

// Provider option values stay exact, including whitespace. Only options without a value match by label.
function resolvePendingUserInputOptionValue(
  question: PendingUserInputQuestion,
  value: string,
): string | null {
  if (question.options.some((option) => option.value === value)) {
    return value;
  }

  const label = value.trim();
  return label.length > 0 &&
    question.options.some((option) => option.value === undefined && option.label.trim() === label)
    ? label
    : null;
}

/** The draft's selections that name an offered option, deduplicated, in selection order. */
export function normalizeSelectedOptionValues(
  question: PendingUserInputQuestion,
  value: ReadonlyArray<string> | undefined,
): ReadonlyArray<string> {
  if (!Array.isArray(value)) {
    return [];
  }

  return Array.from(
    new Set(
      value
        .map((entry) => resolvePendingUserInputOptionValue(question, entry))
        .filter((entry): entry is string => entry !== null),
    ),
  );
}

/** Whether an answer can hold chosen options and typed text together. */
export function takesOptionsWithText(question: PendingUserInputQuestion): boolean {
  return (
    question.options.length > 0 &&
    !offersOnlyEmptyAnswer(question) &&
    question.allowCustomAnswer !== false &&
    question.initialAnswer === undefined
  );
}

/** The answer to submit for one question, or null while it is unanswered. */
export function resolvePendingUserInputAnswer(
  question: PendingUserInputQuestion,
  draft: PendingUserInputDraftAnswer | undefined,
): PendingUserInputAnswer | null {
  if (draft?.attachmentsBlocked || draft?.skipped) return null;
  // Text or attachments cannot stand in for a required minimum of checked options.
  const selectionsRequired =
    question.multiSelect === true &&
    question.required === true &&
    question.minSelections !== undefined;
  const customAnswer =
    question.allowCustomAnswer === false
      ? null
      : question.initialAnswer !== undefined
        ? (draft?.customAnswer ?? null)
        : normalizeDraftAnswer(draft?.customAnswer);
  const selectedOptionValues = normalizeSelectedOptionValues(question, draft?.selectedOptionValues);
  if (customAnswer !== null && customAnswer.length > 0) {
    if (
      takesOptionsWithText(question) &&
      selectedOptionValues.length > 0 &&
      (!selectionsRequired || selectedOptionValues.length >= (question.minSelections ?? 1))
    ) {
      return Array.from(new Set([...selectedOptionValues, customAnswer]));
    }
    if (!selectionsRequired) return customAnswer;
  }
  if (question.required === false && question.options.length === 0) {
    return "";
  }

  const fallback =
    customAnswer ??
    (question.allowCustomAnswer !== false && (draft?.attachmentCount ?? 0) > 0 ? "" : null);
  if (question.multiSelect) {
    // Checking nothing answers "none of these" unless the provider requires a choice.
    if (selectedOptionValues.length === 0) {
      return selectionsRequired ? null : (fallback ?? (question.required ? null : []));
    }
    return selectedOptionValues.length >= (question.minSelections ?? 1)
      ? selectedOptionValues
      : null;
  }
  return selectedOptionValues[0] ?? fallback;
}

export function setPendingUserInputCustomAnswer(
  question: PendingUserInputQuestion,
  draft: PendingUserInputDraftAnswer | undefined,
  customAnswer: string,
): PendingUserInputDraftAnswer {
  if (question.allowCustomAnswer === false) {
    return draft ?? {};
  }

  const selectedOptionValues =
    question.initialAnswer !== undefined ||
    (customAnswer.trim().length > 0 && !takesOptionsWithText(question))
      ? undefined
      : normalizeSelectedOptionValues(question, draft?.selectedOptionValues);
  const optionsBeforeText =
    selectedOptionValues === undefined && draft?.selectedOptionValues?.length
      ? draft.selectedOptionValues
      : draft?.optionsBeforeText;
  return {
    customAnswer,
    ...(selectedOptionValues && selectedOptionValues.length > 0 ? { selectedOptionValues } : {}),
    ...(optionsBeforeText === undefined ? {} : { optionsBeforeText }),
  };
}

/** The draft after its text went to the agent as a question: the text goes, the choice stays. */
export function withoutAskedText(
  draft: PendingUserInputDraftAnswer,
  text: string,
): PendingUserInputDraftAnswer {
  if (draft.customAnswer?.trim() !== text) return draft;
  const { optionsBeforeText, ...rest } = draft;
  return {
    ...rest,
    customAnswer: "",
    ...(rest.selectedOptionValues === undefined && optionsBeforeText !== undefined
      ? { selectedOptionValues: optionsBeforeText }
      : {}),
  };
}

export function isPendingUserInputOptionSelected(
  question: PendingUserInputQuestion,
  draft: PendingUserInputDraftAnswer | undefined,
  optionValue: string,
): boolean {
  if (
    question.allowCustomAnswer !== false &&
    !takesOptionsWithText(question) &&
    normalizeDraftAnswer(draft?.customAnswer)
  ) {
    return false;
  }

  const resolvedOptionValue = resolvePendingUserInputOptionValue(question, optionValue);
  return (
    resolvedOptionValue !== null &&
    normalizeSelectedOptionValues(question, draft?.selectedOptionValues).includes(
      resolvedOptionValue,
    )
  );
}

/** Toggles an offered option; a single choice replaces the one before. An unknown option returns the same draft. */
export function togglePendingUserInputOptionSelection(
  question: PendingUserInputQuestion,
  draft: PendingUserInputDraftAnswer | undefined,
  optionValue: string,
): PendingUserInputDraftAnswer {
  const resolvedOptionValue = resolvePendingUserInputOptionValue(question, optionValue);
  if (resolvedOptionValue === null) {
    return draft ?? {};
  }

  const selected = normalizeSelectedOptionValues(question, draft?.selectedOptionValues);
  const nextSelectedOptionValues = selected.includes(resolvedOptionValue)
    ? selected.filter((value) => value !== resolvedOptionValue)
    : question.multiSelect
      ? [...selected, resolvedOptionValue]
      : [resolvedOptionValue];
  return {
    customAnswer: takesOptionsWithText(question) ? (draft?.customAnswer ?? "") : "",
    ...(nextSelectedOptionValues.length > 0
      ? { selectedOptionValues: nextSelectedOptionValues }
      : {}),
  };
}

/** Whether a card can go to the agent with this question left open. */
export function canSkipPendingUserInputQuestion(
  request: {
    readonly questions: ReadonlyArray<unknown>;
    readonly responseCapability: string;
    readonly supportsSkippedAnswers?: boolean | undefined;
  },
  question: PendingUserInputQuestion,
): boolean {
  if (request.questions.length < 2) return false;
  return (
    question.required === false ||
    (request.supportsSkippedAnswers === true &&
      (request.responseCapability === "message" || question.allowCustomAnswer !== false))
  );
}

/** The questions left open on purpose. */
export function skippedPendingUserInputQuestionIds(
  questions: ReadonlyArray<PendingUserInputQuestion>,
  draftAnswers: Record<string, PendingUserInputDraftAnswer>,
): ReadonlyArray<string> {
  return questions.flatMap(({ id }) => (draftAnswers[id]?.skipped ? [id] : []));
}

/**
 * The answers to submit keyed by question id, or null while a question still needs one.
 * An optional single choice left unselected is skipped: it gets no entry. A card whose every
 * question was left open on purpose has nothing to send.
 */
export function buildPendingUserInputAnswers(
  questions: ReadonlyArray<PendingUserInputQuestion>,
  draftAnswers: Record<string, PendingUserInputDraftAnswer>,
): Record<string, PendingUserInputAnswer> | null {
  const entries: Array<[string, PendingUserInputAnswer]> = [];

  const skipped = skippedPendingUserInputQuestionIds(questions, draftAnswers);
  if (questions.length > 1 && skipped.length === questions.length) return null;
  for (const question of questions) {
    const draft = draftAnswers[question.id];
    if (draft?.skipped) continue;
    const answer = resolvePendingUserInputAnswer(question, draft);
    if (answer === null) {
      if (question.required === false && !draft?.attachmentsBlocked) continue;
      return null;
    }
    entries.push([question.id, answer]);
  }

  return Object.fromEntries(entries);
}
