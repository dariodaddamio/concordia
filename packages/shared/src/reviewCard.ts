import type {
  OrchestrationV2UserInputQuestion,
  ReviewAnswer,
  ReviewAnswers,
  ReviewPicture,
  ReviewPiece,
  ReviewPin,
} from "@concordia/contracts";

type ReviewQuestion = Pick<
  OrchestrationV2UserInputQuestion,
  "id" | "header" | "question" | "options" | "review"
>;

export function isReview(questions: ReadonlyArray<{ readonly review?: unknown }>): boolean {
  return questions.length > 0 && questions.every((question) => question.review !== undefined);
}

/** An item's entry in a record. Agents choose the ids, so one can be named like a built-in property. */
export function entryById<A>(
  record: Readonly<Record<string, A>> | undefined,
  id: string,
): A | undefined {
  return record !== undefined && Object.hasOwn(record, id) ? record[id] : undefined;
}

export function reviewAnswerHasContent(answer: ReviewAnswer | undefined): boolean {
  return Boolean(
    answer?.verdict?.trim() || answer?.comment?.trim() || (answer?.pins?.length ?? 0) > 0,
  );
}

/** Text answers as review answers. Clients send "" for an item they leave out. */
export function reviewAnswersFromText(
  questions: ReadonlyArray<ReviewQuestion>,
  answers: Readonly<Record<string, unknown>>,
  attachments: Readonly<Record<string, ReadonlyArray<unknown>>> | undefined,
): ReviewAnswers {
  return Object.fromEntries(
    [...new Set([...Object.keys(answers), ...Object.keys(attachments ?? {})])].flatMap(
      (id): Array<[string, ReviewAnswer]> => {
        const text = [entryById(answers, id) ?? ""].flat().join(", ").trim();
        if (text === "") return entryById(attachments, id)?.length ? [[id, {}]] : [];
        const option = questions
          .find((question) => question.id === id)
          ?.options.find(({ label, value }) => text === label || text === value);
        return [[id, option === undefined ? { comment: text } : { verdict: option.label }]];
      },
    ),
  );
}

/** The picture a pin sits on, or undefined when the item has no such picture. */
export function reviewPinPicture(
  pieces: ReadonlyArray<ReviewPiece>,
  pin: Pick<ReviewPin, "piece" | "side">,
): ReviewPicture | undefined {
  const piece = pieces[pin.piece];
  if (piece?._tag === "picture") return pin.side === undefined ? piece.picture : undefined;
  if (piece?._tag === "compare") return pin.side === undefined ? undefined : piece[pin.side];
  return undefined;
}

export function reviewPinTarget(
  pieces: ReadonlyArray<ReviewPiece>,
  pin: Pick<ReviewPin, "piece" | "side">,
): string {
  const picture = reviewPinPicture(pieces, pin);
  const name =
    picture === undefined
      ? `picture ${pin.piece + 1}`
      : "path" in picture
        ? picture.path
        : `attached picture ${picture.attachmentId}`;
  return pin.side === undefined ? name : `${name} (${pin.side})`;
}

export const reviewPinPercent = (fraction: number) => Math.round(fraction * 1000) / 10;

interface FormattedReply {
  readonly text: string;
  /** What the user typed, so a later quote of it can be told from the text around it. */
  readonly userRanges: ReadonlyArray<{ readonly start: number; readonly end: number }>;
}

function replyWriter() {
  let text = "";
  const userRanges: Array<{ readonly start: number; readonly end: number }> = [];
  return {
    write: (value: string) => {
      text += value;
    },
    writeUser: (value: string) => {
      userRanges.push({ start: text.length, end: text.length + value.length });
      text += value;
    },
    finish: (): FormattedReply => ({ text, userRanges }),
  };
}

function writeAnswer(
  writer: ReturnType<typeof replyWriter>,
  question: ReviewQuestion,
  answer: ReviewAnswer,
) {
  const lines: Array<() => void> = [];
  if (answer.verdict !== undefined) lines.push(() => writer.write(`Verdict: ${answer.verdict}`));
  const { comment } = answer;
  if (comment?.trim()) {
    lines.push(() => {
      writer.write("Comment: ");
      writer.writeUser(comment.trim());
    });
  }
  for (const [index, pin] of (answer.pins ?? []).entries()) {
    lines.push(() => {
      writer.write(
        `Pin ${index + 1} on ${reviewPinTarget(question.review?.pieces ?? [], pin)}, ` +
          `${reviewPinPercent(pin.x)}% from the left and ${reviewPinPercent(pin.y)}% from the top` +
          (pin.comment.trim() ? ": " : ""),
      );
      if (pin.comment.trim()) writer.writeUser(pin.comment.trim());
    });
  }
  for (const [index, line] of lines.entries()) {
    if (index > 0) writer.write("\n");
    line();
  }
}

/** One item's answer as plain text, for providers and views that only know text answers. */
export function formatReviewAnswer(question: ReviewQuestion, answer: ReviewAnswer): string {
  const writer = replyWriter();
  writeAnswer(writer, question, answer);
  return writer.finish().text;
}

/** The numbered reply an agent reads when no tool call is waiting for the answers. */
export function formatReviewReply(input: {
  readonly questions: ReadonlyArray<ReviewQuestion>;
  readonly answers: ReviewAnswers;
  /** The items this reply is about; the answers may hold earlier ones too. */
  readonly questionIds: ReadonlyArray<string>;
  readonly pictureNames?: Readonly<Record<string, ReadonlyArray<string>>>;
}): FormattedReply {
  const writer = replyWriter();
  const sent = new Set(input.questionIds);
  writer.write(`Review answers for ${sent.size} of ${input.questions.length} items.`);
  for (const [index, question] of input.questions.entries()) {
    if (!sent.has(question.id)) continue;
    writer.write(`\n\n${index + 1}. ${question.header} (id: ${question.id})\n`);
    const answer = entryById(input.answers, question.id);
    if (answer !== undefined) writeAnswer(writer, question, answer);
    const names = entryById(input.pictureNames, question.id) ?? [];
    if (names.length > 0) {
      writer.write(
        `${answer && reviewAnswerHasContent(answer) ? "\n" : ""}Attached: ${names.join(", ")}`,
      );
    }
  }
  const open = input.questions.flatMap((question, index) =>
    entryById(input.answers, question.id) === undefined ? [`${index + 1}. ${question.header}`] : [],
  );
  if (open.length > 0) writer.write(`\n\nStill open: ${open.join(", ")}`);
  return writer.finish();
}
