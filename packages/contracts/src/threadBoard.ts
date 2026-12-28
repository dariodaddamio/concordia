import * as Schema from "effect/Schema";

import {
  IsoDateTime,
  MessageId,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  RunId,
  ThreadId,
  TrimmedNonEmptyString,
  TurnItemId,
} from "./baseSchemas.ts";

const text = (maxLength: number) => TrimmedNonEmptyString.check(Schema.isMaxLength(maxLength));

export const BOARD_MAX_TEXT = 500;
export const BOARD_MAX_ANSWER = 8_000;
/** How many replaced answers one entry keeps. */
export const BOARD_MAX_EARLIER = 20;
export const BOARD_PAGE_SIZE = 100;

export const BoardEntryId = text(64);
const BoardEntryKind = Schema.Literals(["question", "decision"]);

export const BoardAnswer = Schema.Struct({
  /** Absent when the user marked the question as answered without one. */
  text: Schema.optionalKey(text(BOARD_MAX_ANSWER)),
  at: IsoDateTime,
  runId: Schema.optionalKey(RunId),
  /** The message to open. A server read fills it in for an answer that names only its run. */
  messageId: Schema.optionalKey(MessageId),
});
export type BoardAnswer = typeof BoardAnswer.Type;

/** Something the user asked, or something that was decided, on the board of one chat. */
export const BoardEntry = Schema.Struct({
  id: BoardEntryId,
  kind: BoardEntryKind,
  text: text(BOARD_MAX_TEXT),
  /** The user's message that asked it. */
  askedIn: Schema.optionalKey(MessageId),
  /** The question card a decision was made in. */
  card: Schema.optionalKey(
    Schema.Struct({
      requestId: Schema.String,
      questionId: Schema.String,
      itemId: TurnItemId,
    }),
  ),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  /** A question without one is open. */
  answer: Schema.optionalKey(BoardAnswer),
  /** Answers a newer one replaced, oldest first. */
  earlier: Schema.optionalKey(Schema.Array(BoardAnswer)),
  removedAt: Schema.optionalKey(IsoDateTime),
});
export type BoardEntry = typeof BoardEntry.Type;

/** What a chat's record says about its board. A chat whose board was never written has none. */
export const BoardSummary = Schema.Struct({
  open: NonNegativeInt,
  answered: NonNegativeInt,
  decided: NonNegativeInt,
  removed: NonNegativeInt,
  /** The number of the newest entry, so a removed one never gives its id to another. */
  last: NonNegativeInt,
  /** Grows with every write, which tells an open board to read again. */
  revision: PositiveInt,
});
export type BoardSummary = typeof BoardSummary.Type;

export const BoardEntryWrite = Schema.Struct({
  /** Absent for a new entry. */
  id: Schema.optionalKey(BoardEntryId),
  kind: Schema.optionalKey(BoardEntryKind),
  text: Schema.optionalKey(text(BOARD_MAX_TEXT)),
  answer: Schema.optionalKey(text(BOARD_MAX_ANSWER)),
  askedIn: Schema.optionalKey(MessageId),
  runId: Schema.optionalKey(RunId),
  state: Schema.optionalKey(Schema.Literals(["open", "answered", "removed", "restored"])),
});
export type BoardEntryWrite = typeof BoardEntryWrite.Type;

export const BoardEntryWrites = Schema.Array(BoardEntryWrite).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(20),
);

/** The entries a write changed, whole, and the summary after it. */
export const OrchestrationV2ThreadBoardUpdate = Schema.Struct({
  /** Absent for a guest, who does not see the board. */
  board: Schema.optionalKey(BoardSummary),
  entries: Schema.Array(BoardEntry),
});
export type OrchestrationV2ThreadBoardUpdate = typeof OrchestrationV2ThreadBoardUpdate.Type;

export const GetThreadBoardInput = Schema.Struct({
  threadId: ThreadId,
  /** How many answers and how many decisions to read, newest first. Open questions all come. */
  limit: Schema.optionalKey(PositiveInt.check(Schema.isLessThanOrEqualTo(2_000))),
});
export type GetThreadBoardInput = typeof GetThreadBoardInput.Type;

/** Open questions oldest first, then answers, decisions and removed entries, newest first. */
export const ThreadBoard = Schema.Struct({ entries: Schema.Array(BoardEntry) });
export type ThreadBoard = typeof ThreadBoard.Type;

export const BoardSearchMatch = Schema.Struct({
  threadId: ThreadId,
  projectId: ProjectId,
  threadTitle: Schema.String,
  entry: BoardEntry,
});
export type BoardSearchMatch = typeof BoardSearchMatch.Type;

const BoardListSection = Schema.Literals(["open", "answered", "decided"]);
export type BoardListSection = typeof BoardListSection.Type;

/** The place after an entry in the list of every chat's entries, newest first. */
const BoardListCursor = Schema.Struct({
  at: IsoDateTime,
  threadId: ThreadId,
  id: BoardEntryId,
});

export const ListBoardEntriesInput = Schema.Struct({
  /** Every section when absent, as a search wants it. */
  section: Schema.optionalKey(BoardListSection),
  /** Words that each stand in the question, the answer or an earlier answer. */
  query: Schema.optionalKey(text(200)),
  after: Schema.optionalKey(BoardListCursor),
  limit: Schema.optionalKey(PositiveInt.check(Schema.isLessThanOrEqualTo(100))),
});
export type ListBoardEntriesInput = typeof ListBoardEntriesInput.Type;

/** A row of the list. Its texts are cut; the board of its chat has them whole. */
export const BoardListEntry = Schema.Struct({
  threadId: ThreadId,
  threadTitle: Schema.String,
  id: BoardEntryId,
  section: BoardListSection,
  text: Schema.String,
  /** The start of the answer, still as Markdown. */
  answer: Schema.optionalKey(Schema.String),
  /** Decided in a question card. */
  card: Schema.optionalKey(Schema.Literal(true)),
  at: IsoDateTime,
});
export type BoardListEntry = typeof BoardListEntry.Type;

export const BoardListPage = Schema.Struct({
  entries: Schema.Array(BoardListEntry),
  /** Where the next page starts. Absent on the last one. */
  next: Schema.optionalKey(BoardListCursor),
  /** How many entries each section has. Only with the first page, and without a query. */
  counts: Schema.optionalKey(
    Schema.Struct({ open: NonNegativeInt, answered: NonNegativeInt, decided: NonNegativeInt }),
  ),
});
export type BoardListPage = typeof BoardListPage.Type;
