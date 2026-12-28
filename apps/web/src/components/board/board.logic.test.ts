import { mSource } from "gt-react";
import { projectComposerContextForProvider } from "@concordia/shared/composerContextReferences";
import { type BoardEntry, EnvironmentId, ThreadId } from "@concordia/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  boardMentionRecord,
  type EnvironmentBoardListEntry,
  matchBoardItems,
  mergeBoardLists,
  searchBoard,
} from "./board.logic";

const listed = (environment: string, at: string): EnvironmentBoardListEntry => ({
  environmentId: EnvironmentId.make(environment),
  threadId: ThreadId.make("thread"),
  threadTitle: "Chat",
  id: at,
  section: "answered",
  text: "Which port?",
  at,
});

describe("mergeBoardLists", () => {
  it("holds back what a later page of another computer would push down", () => {
    const first = { entries: [listed("a", "9"), listed("a", "5")], hasMore: true };
    const second = { entries: [listed("b", "8"), listed("b", "3")], hasMore: false };
    expect(mergeBoardLists([first, second]).map(({ at }) => at)).toEqual(["9", "8", "5"]);
    const more = { entries: [...first.entries, listed("a", "4")], hasMore: false };
    expect(mergeBoardLists([more, second]).map(({ at }) => at)).toEqual(["9", "8", "5", "4", "3"]);
  });
});

describe("searchBoard", () => {
  it("finds words across the question, the answer and earlier answers", () => {
    const at = "2026-12-27T10:00:00.000Z";
    const entry = (id: string, over: Partial<BoardEntry>): BoardEntry => ({
      id,
      kind: "question",
      text: "Which PORT does it use?",
      createdAt: at,
      updatedAt: at,
      ...over,
    });
    const entries = [
      entry("1", { answer: { text: "Port 443.", at }, earlier: [{ text: "Übrigens 8080.", at }] }),
      entry("2", {}),
    ];
    expect(searchBoard(entries, "port 443 übrigens").map(({ id }) => id)).toEqual(["1"]);
    expect(searchBoard(entries, " port ").map(({ id }) => id)).toEqual(["1", "2"]);
  });
});

describe("boardMentionRecord", () => {
  it("bounds a long board, open questions first, and says how much it left out", () => {
    const entries = Array.from({ length: 100 }, (_, index): BoardEntry => {
      const at = new Date(Date.UTC(2026, 0, 1 + index)).toISOString();
      return {
        id: String(index),
        kind: "question",
        text: `Question ${index}`,
        createdAt: at,
        updatedAt: at,
        ...(index === 0 ? {} : { answer: { text: "word ".repeat(1_600), at } }),
      };
    });
    const [whole] = matchBoardItems(
      {
        threadRef: {
          environmentId: EnvironmentId.make("environment"),
          threadId: ThreadId.make("thread"),
        },
        board: { open: 1, answered: 499, decided: 0, removed: 0, last: 500, revision: 1 },
        entries,
        query: "",
        sectionLabels: { open: "Open", answered: "Answers", decided: "Decisions" },
      },
      mSource,
    ).named;
    const record = boardMentionRecord(whole!);
    expect(record.entries.slice(0, 2).map(({ id }) => id)).toEqual(["0", "99"]);
    expect(record.entries.length + record.leftOut!).toBe(500);
    const text = projectComposerContextForProvider({
      text: `[Board](concordia-context://v1/board/${record.contextId})`,
      records: [record],
    });
    expect(text.length).toBeLessThan(17_000);
  });
});
