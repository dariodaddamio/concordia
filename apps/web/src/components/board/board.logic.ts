import type {
  BoardEntry,
  BoardListEntry,
  BoardListSection,
  EnvironmentId,
} from "@concordia/contracts";
import { msg } from "gt-react";

export const BOARD_TITLE = msg({
  context: "bulletin board of a chat: the user's questions, their answers, and decisions",
})`Board`;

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

/** The entries that hold every word in their question, their answer or an earlier one. */
export function searchBoard(entries: ReadonlyArray<BoardEntry>, query: string) {
  const words = query.toLowerCase().split(/\s+/u).filter(Boolean);
  return entries.filter((entry) => {
    const text = [entry.text, entry.answer?.text, ...(entry.earlier ?? []).map((one) => one.text)]
      .join("\n")
      .toLowerCase();
    return words.every((word) => text.includes(word));
  });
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
