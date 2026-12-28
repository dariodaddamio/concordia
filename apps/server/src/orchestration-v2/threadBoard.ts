import {
  BOARD_MAX_ANSWER,
  BOARD_MAX_EARLIER,
  BOARD_MAX_TEXT,
  type BoardAnswer,
  BoardEntry,
  type BoardEntryWrite,
  type BoardSummary,
  type IsoDateTime,
  type MessageId,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ThreadBoardUpdate,
  type RunId,
} from "@concordia/contracts";
import { questionAnswerEntries } from "@concordia/shared/questionAnswers";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

export const encodeBoardEntry = Schema.encodeEffect(Schema.fromJsonString(BoardEntry));
export const decodeBoardEntries = Schema.decodeUnknownEffect(
  Schema.Array(Schema.fromJsonString(BoardEntry)),
);

export const BOARD_TOOL_NAME = "question_board";

type BoardEntryState = "open" | "answered" | "decided" | "removed";

const EMPTY: Omit<BoardSummary, "revision"> = {
  open: 0,
  answered: 0,
  decided: 0,
  removed: 0,
  last: 0,
};

const stateOf = (entry: BoardEntry): BoardEntryState => {
  if (entry.removedAt !== undefined) return "removed";
  if (entry.kind === "decision") return "decided";
  return entry.answer === undefined ? "open" : "answered";
};

export const boardTextKey = (text: string) => text.replace(/\s+/gu, " ").trim().toLowerCase();
const cardKeyOf = (card: NonNullable<BoardEntry["card"]>) =>
  JSON.stringify([card.requestId, card.questionId]);

/** The columns that find an entry again. */
export const boardEntryRow = (entry: BoardEntry) => ({
  state: stateOf(entry),
  sortedAt: entry.removedAt ?? entry.answer?.at ?? entry.createdAt,
  textKey: boardTextKey(entry.text),
  cardKey: entry.card === undefined ? null : cardKeyOf(entry.card),
  searchText: boardTextKey(`${entry.text} ${entry.answer?.text ?? ""}`),
});

/** Moves an answer among the replaced ones. One without text says nothing worth keeping. */
const replaced = (entry: BoardEntry): Pick<BoardEntry, "earlier"> =>
  entry.answer?.text === undefined
    ? {}
    : { earlier: [...(entry.earlier ?? []), entry.answer].slice(-BOARD_MAX_EARLIER) };

const withAnswer = (entry: BoardEntry, answer: BoardAnswer): BoardEntry =>
  entry.answer !== undefined && entry.answer.text === answer.text
    ? entry
    : { ...entry, ...replaced(entry), answer };

function withState(
  entry: BoardEntry,
  state: NonNullable<BoardEntryWrite["state"]>,
  now: IsoDateTime,
): BoardEntry {
  switch (state) {
    case "open": {
      if (entry.kind === "decision" || entry.answer === undefined) return entry;
      const { answer: _answer, ...open } = entry;
      return { ...open, ...replaced(entry) };
    }
    case "answered": {
      if (entry.answer !== undefined) return entry;
      // Opening it again set the answer aside, so this takes that back.
      const last = entry.earlier?.at(-1);
      return last === undefined
        ? { ...entry, answer: { at: now } }
        : { ...entry, answer: last, earlier: entry.earlier!.slice(0, -1) };
    }
    case "removed":
      return entry.removedAt === undefined ? { ...entry, removedAt: now } : entry;
    case "restored": {
      const { removedAt: _removedAt, ...kept } = entry;
      return entry.removedAt === undefined ? entry : kept;
    }
  }
}

/** The board of one command: the entries it can touch, changed one write at a time. */
function makeBoard(board: BoardSummary | undefined, stored: ReadonlyArray<BoardEntry>) {
  const entries = new Map(stored.map((entry) => [entry.id, entry]));
  const counts = { ...EMPTY, ...board };
  const changed = new Set<string>();
  return {
    get: (id: string) => entries.get(id),
    find: (matches: (entry: BoardEntry) => boolean) =>
      [...entries.values()].find((entry) => entry.removedAt === undefined && matches(entry)),
    nextId: () => String(++counts.last),
    put: (next: BoardEntry, now: IsoDateTime) => {
      const before = entries.get(next.id);
      if (next === before) return;
      if (before !== undefined) counts[stateOf(before)]--;
      counts[stateOf(next)]++;
      entries.set(next.id, { ...next, updatedAt: now });
      changed.add(next.id);
    },
    update: (): OrchestrationV2ThreadBoardUpdate | undefined =>
      changed.size === 0
        ? undefined
        : {
            board: { ...counts, revision: (board?.revision ?? 0) + 1 },
            entries: [...changed].map((id) => entries.get(id)!),
          },
  };
}

export function applyBoardWrites(input: {
  readonly board: BoardSummary | undefined;
  /** The entries the writes name, and those with the same text as a new one. */
  readonly stored: ReadonlyArray<BoardEntry>;
  readonly writes: ReadonlyArray<BoardEntryWrite>;
  readonly now: IsoDateTime;
  /** The user's message a new question comes from when its write names none. */
  readonly askedIn: MessageId | undefined;
}): Result.Result<OrchestrationV2ThreadBoardUpdate | undefined, string> {
  const { now } = input;
  const board = makeBoard(input.board, input.stored);
  for (const write of input.writes) {
    let entry: BoardEntry;
    if (write.id !== undefined) {
      const found = board.get(write.id);
      if (found === undefined) return Result.fail(`The board has no entry "${write.id}".`);
      entry = found;
    } else {
      if (write.text === undefined) return Result.fail("A new entry needs its text.");
      const kind = write.kind ?? "question";
      const textKey = boardTextKey(write.text);
      // The same question again is the same entry, so a retried call adds nothing twice.
      entry = board.find(
        (other) => other.kind === kind && boardTextKey(other.text) === textKey,
      ) ?? {
        id: board.nextId(),
        kind,
        text: write.text,
        ...(kind === "question" && input.askedIn !== undefined ? { askedIn: input.askedIn } : {}),
        // A decision has no answer that could name its run.
        ...(kind === "decision"
          ? { answer: { at: now, ...(write.runId === undefined ? {} : { runId: write.runId }) } }
          : {}),
        createdAt: now,
        updatedAt: now,
      };
    }
    if (write.id !== undefined && write.text !== undefined && write.text !== entry.text) {
      entry = { ...entry, text: write.text };
    }
    if (write.kind !== undefined && write.kind !== entry.kind) {
      entry = { ...entry, kind: write.kind };
    }
    if (write.askedIn !== undefined && write.askedIn !== entry.askedIn) {
      entry = { ...entry, askedIn: write.askedIn };
    }
    if (write.answer !== undefined) {
      entry = withAnswer(entry, {
        text: write.answer,
        at: now,
        ...(write.runId === undefined ? {} : { runId: write.runId }),
      });
    }
    if (write.state !== undefined) entry = withState(entry, write.state, now);
    board.put(entry, now);
  }
  return Result.succeed(board.update());
}

const cut = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max - 1).toWellFormed()}…`;

type CardAnswer = Required<Pick<BoardEntry, "card">> & {
  readonly text: string;
  readonly answer: Omit<BoardAnswer, "at">;
};

/** What the user decided in question cards, from the events that answer them. */
export function cardAnswers(
  events: ReadonlyArray<OrchestrationV2DomainEvent>,
): ReadonlyArray<CardAnswer> {
  return events.flatMap((event) => {
    if (event.type !== "turn-item.updated") return [];
    const item = event.payload;
    if (item.type !== "user_input_request" || item.questionAnswer === undefined) return [];
    const { requestId } = item.questionAnswer;
    return questionAnswerEntries(item.questionAnswer, item.questions).flatMap((entry) => {
      const question = entry.question?.trim();
      if (!question || entry.skipped) return [];
      const answer =
        entry.text.trim() || entry.attachments.map((attachment) => attachment.name).join(", ");
      if (answer === "" && !entry.noneSelected) return [];
      return [
        {
          card: { requestId, questionId: entry.id, itemId: item.id },
          text: cut(question, BOARD_MAX_TEXT),
          answer: {
            ...(answer === "" ? {} : { text: cut(answer, BOARD_MAX_ANSWER) }),
            ...(item.runId === null ? {} : { runId: item.runId }),
          },
        },
      ];
    });
  });
}

export const cardAnswerKey = (answer: CardAnswer) => cardKeyOf(answer.card);

export function landCardAnswers(input: {
  readonly board: BoardSummary | undefined;
  readonly stored: ReadonlyArray<BoardEntry>;
  readonly answers: ReadonlyArray<CardAnswer>;
  readonly now: IsoDateTime;
}): OrchestrationV2ThreadBoardUpdate | undefined {
  const { now } = input;
  const board = makeBoard(input.board, input.stored);
  for (const { card, text, answer } of input.answers) {
    const key = cardKeyOf(card);
    const known = board.find((entry) => entry.card !== undefined && cardKeyOf(entry.card) === key);
    board.put(
      known === undefined
        ? {
            id: board.nextId(),
            kind: "decision",
            text,
            card,
            answer: { ...answer, at: now },
            createdAt: now,
            updatedAt: now,
          }
        : withAnswer(known, { ...answer, at: now }),
      now,
    );
  }
  return board.update();
}

export interface BoardReply {
  readonly messageId: MessageId;
  readonly runId: RunId;
  readonly createdAt: string;
}

const needsReply = (answer: BoardAnswer) =>
  answer.runId !== undefined && answer.messageId === undefined;

/** The runs whose reply `withBoardReplies` needs. A card is its own place to go to. */
export const boardRunIds = (entries: ReadonlyArray<BoardEntry>): ReadonlyArray<RunId> => [
  ...new Set(
    entries.flatMap(({ card, answer, earlier = [] }) =>
      card !== undefined
        ? []
        : [...earlier, ...(answer === undefined ? [] : [answer])].flatMap((one) =>
            one.runId !== undefined && needsReply(one) ? [one.runId] : [],
          ),
    ),
  ),
];

/**
 * Names the message each answer was given in: the first one its run wrote after the answer went
 * on the board, or the run's last one when the agent had already replied.
 */
export function withBoardReplies(
  entries: ReadonlyArray<BoardEntry>,
  replies: ReadonlyArray<BoardReply>,
): ReadonlyArray<BoardEntry> {
  const byRun = Map.groupBy(replies, (reply) => reply.runId);
  const linked = (answer: BoardAnswer): BoardAnswer => {
    if (answer.runId === undefined || !needsReply(answer)) return answer;
    const written = byRun.get(answer.runId) ?? [];
    const at = Date.parse(answer.at);
    const reply = written.find((one) => Date.parse(one.createdAt) >= at) ?? written.at(-1);
    return reply === undefined ? answer : { ...answer, messageId: reply.messageId };
  };
  return entries.map((entry) => ({
    ...entry,
    ...(entry.answer === undefined ? {} : { answer: linked(entry.answer) }),
    ...(entry.earlier === undefined ? {} : { earlier: entry.earlier.map(linked) }),
  }));
}
