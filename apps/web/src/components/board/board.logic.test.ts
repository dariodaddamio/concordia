import { type BoardEntry, EnvironmentId, ThreadId } from "@concordia/contracts";
import { describe, expect, it } from "vite-plus/test";

import { type EnvironmentBoardListEntry, mergeBoardLists, searchBoard } from "./board.logic";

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
