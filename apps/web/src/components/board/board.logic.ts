import type {
  BoardContextEntry,
  BoardContextRecord,
  BoardEntry,
  BoardListEntry,
  BoardListSection,
  BoardSummary,
  EnvironmentId,
  ScopedThreadRef,
} from "@concordia/contracts";
import {
  sanitizeComposerContextLabel,
  toKindScopedComposerContextId,
} from "@concordia/shared/composerContextReferences";
import { truncate } from "@concordia/shared/String";
import { mSource, msg } from "gt-react";

import type { MessageResolver } from "../../i18n/messages";
import { firstPlainLine } from "../../lib/firstPlainLine";

export const BOARD_TITLE = msg({
  context: "bulletin board of a chat: the user's questions, their answers, and decisions",
})`Board`;

export const BOARD_DESCRIPTION = msg(
  "Your questions in this chat, their answers, and what was decided",
);

/** Where an entry belongs, also after it was removed. */
export const boardSectionOf = (entry: BoardEntry): BoardListSection =>
  entry.kind === "decision" ? "decided" : entry.answer === undefined ? "open" : "answered";

export const boardEntryAt = (entry: BoardEntry) =>
  entry.removedAt ?? entry.answer?.at ?? entry.createdAt;

/** The entries on the board and those removed from it, each newest first. */
export function boardEntries(entries: ReadonlyArray<BoardEntry>) {
  const sorted = entries.toSorted((a, b) => boardEntryAt(b).localeCompare(boardEntryAt(a)));
  return {
    kept: sorted.filter((entry) => entry.removedAt === undefined),
    removed: sorted.filter((entry) => entry.removedAt !== undefined),
  };
}

/** Where an entry was asked and where it was answered, as timeline entries to go to. */
export const boardEntrySources = (entry: BoardEntry) => ({
  asked: entry.askedIn,
  answered: entry.card?.itemId ?? entry.answer?.messageId,
});

const holdsEvery = (words: ReadonlyArray<string>, texts: ReadonlyArray<string | undefined>) => {
  const text = texts.join("\n").toLowerCase();
  return words.every((word) => text.includes(word));
};

/** The entries that hold every word in their question, their answer or an earlier one. */
export function searchBoard(entries: ReadonlyArray<BoardEntry>, query: string) {
  const words = query.toLowerCase().split(/\s+/u).filter(Boolean);
  return entries.filter((entry) =>
    holdsEvery(words, [
      entry.text,
      entry.answer?.text,
      ...(entry.earlier ?? []).map((one) => one.text),
    ]),
  );
}

const MENTION_LIMIT = 5;
/** What reading one line needs: an answer can be a page of Markdown. */
const LINE_SOURCE_CHARS = 600;

/**
 * The board as `@` suggestions: all of it, and the entries that hold the words. An `@` ends at a
 * space, so `-` and `_` part words too. Entries with a word only in their answer come apart:
 * answers name many files, and would stand before those files in the menu.
 */
export function matchBoardItems(
  input: {
    readonly threadRef: ScopedThreadRef;
    readonly board: BoardSummary | null;
    readonly entries: ReadonlyArray<BoardEntry>;
    readonly query: string;
    readonly sectionLabels: Readonly<Record<BoardListSection, string>>;
  },
  resolve: MessageResolver,
) {
  const { threadRef, board, sectionLabels } = input;
  const { kept } = boardEntries(input.entries);
  if (board === null || kept.length === 0) return { named: [], answered: [] };
  const words = input.query
    .toLowerCase()
    .split(/[\s_-]+/u)
    .filter(Boolean);
  const base = { type: "board" as const, threadRef };
  const title = resolve(BOARD_TITLE);
  const whole = {
    ...base,
    id: "board",
    entryId: undefined,
    entries: kept,
    total: board.open + board.answered + board.decided,
    label: title,
    description: resolve(BOARD_DESCRIPTION),
  };
  const isNamed = holdsEvery(words, [title, mSource(BOARD_TITLE)]);
  if (words.length === 0) return { named: [whole], answered: [] };

  const item = (entry: BoardEntry) => ({
    ...base,
    id: `board:${entry.id}`,
    entryId: entry.id,
    entries: [entry],
    total: 1,
    label: entry.text,
    description:
      firstPlainLine(entry.answer?.text?.slice(0, LINE_SOURCE_CHARS) ?? "") ||
      sectionLabels[boardSectionOf(entry)],
  });
  const asked = kept.filter((entry) => holdsEvery(words, [entry.text])).slice(0, MENTION_LIMIT);
  const answered = kept
    .filter(
      (entry) => !asked.includes(entry) && holdsEvery(words, [entry.text, entry.answer?.text]),
    )
    .slice(0, MENTION_LIMIT - asked.length);
  return {
    named: [...(isNamed ? [whole] : []), ...asked.map(item)],
    answered: answered.map(item),
  };
}

export type BoardMentionItem = ReturnType<typeof matchBoardItems>["named"][number];

/** What an agent gets of a whole board: about four thousand tokens. One entry comes whole. */
const WHOLE_BOARD_CHARS = 16_000;
const WHOLE_BOARD_ANSWER_CHARS = 1_000;
/** The words and dates around an entry. */
const ENTRY_FRAME_CHARS = 120;

function boardContextEntry(entry: BoardEntry, answerChars: number): BoardContextEntry {
  const answer = entry.answer?.text;
  const shown = answer === undefined ? undefined : truncate(answer, answerChars);
  return {
    id: entry.id,
    kind: entry.kind,
    text: entry.text,
    askedAt: entry.createdAt,
    ...(entry.answer === undefined ? {} : { settledAt: entry.answer.at }),
    ...(shown === undefined ? {} : { answer: shown }),
    ...(shown === answer ? {} : { answerCut: true as const }),
  };
}

/** What to call a mention: the entry's question, or the board's name in the reader's language. */
export const boardMentionLabel = (record: BoardContextRecord, resolve: MessageResolver) =>
  record.entryId === undefined ? resolve(BOARD_TITLE) : record.label;

/** What the message carries: the board or the entry as it reads now. Open questions come first. */
export function boardMentionRecord(item: BoardMentionItem): BoardContextRecord {
  const { threadRef, entryId } = item;
  const entries: Array<BoardContextEntry> = [];
  if (entryId === undefined) {
    let room = WHOLE_BOARD_CHARS;
    const isOpen = (entry: BoardEntry) => boardSectionOf(entry) === "open";
    for (const entry of [
      ...item.entries.filter(isOpen),
      ...item.entries.filter((entry) => !isOpen(entry)),
    ]) {
      const next = boardContextEntry(entry, WHOLE_BOARD_ANSWER_CHARS);
      room -= next.text.length + (next.answer?.length ?? 0) + ENTRY_FRAME_CHARS;
      if (room < 0) break;
      entries.push(next);
    }
  } else {
    entries.push(...item.entries.map((entry) => boardContextEntry(entry, Infinity)));
  }
  const leftOut = Math.max(item.total, item.entries.length) - entries.length;
  // A changed entry is another record, so picking it again brings its new text.
  const changedAt = item.entries
    .map((entry) => entry.updatedAt)
    .toSorted()
    .at(-1);
  return {
    version: 1,
    kind: "board",
    contextId: toKindScopedComposerContextId(
      "board",
      `${threadRef.environmentId}/${threadRef.threadId}/${entryId ?? ""}/${item.total}/${changedAt}`,
    ),
    label: sanitizeComposerContextLabel(
      entryId === undefined ? mSource(BOARD_TITLE) : item.label,
      "board",
    ),
    environmentId: threadRef.environmentId,
    threadId: threadRef.threadId,
    ...(entryId === undefined ? {} : { entryId }),
    entries,
    ...(leftOut > 0 ? { leftOut } : {}),
  };
}

export interface EnvironmentBoardListEntry extends BoardListEntry {
  readonly environmentId: EnvironmentId;
}

/**
 * The lists of several computers as one, newest first. Where one has more to read, what the
 * others have from before its last entry waits: it would otherwise move down when more arrives.
 */
export function mergeBoardLists(
  lists: ReadonlyArray<{
    readonly entries: ReadonlyArray<EnvironmentBoardListEntry>;
    readonly hasMore: boolean;
  }>,
): ReadonlyArray<EnvironmentBoardListEntry> {
  const readUntil = lists
    .flatMap(({ entries, hasMore }) => (hasMore ? (entries.at(-1)?.at ?? []) : []))
    .reduce((latest, at) => (at > latest ? at : latest), "");
  return lists
    .flatMap(({ entries }) => entries)
    .filter((entry) => entry.at >= readUntil)
    .toSorted((a, b) => b.at.localeCompare(a.at));
}
