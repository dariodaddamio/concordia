import { scopedThreadKey } from "@concordia/client-runtime/environment";
import { createEnvironmentRpcQueryAtomFamily } from "@concordia/client-runtime/state/runtime";
import {
  BOARD_PAGE_SIZE,
  type BoardEntry,
  type BoardListPage,
  type BoardListSection,
  type EnvironmentId,
  ORCHESTRATION_V2_WS_METHODS,
  type ScopedThreadRef,
} from "@concordia/contracts";
import { useAtomValue } from "@effect/atom-react";
import type { useNavigate } from "@tanstack/react-router";
import { AsyncResult, Atom } from "effect/reactivity";

import { type EnvironmentBoardListEntry, mergeBoardLists } from "../components/board/board.logic";

import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useRightPanelStore } from "../rightPanelStore";
import { buildThreadRouteParams } from "../threadRoutes";
import { useServerConfigs } from "./entities";
import { useEnvironmentQuery } from "./query";
import { environmentThreadDetails } from "./threads";

/** The entries of a chat's board. It reads again after each write, and only while it is shown. */
export const threadBoardQuery = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:orchestration:thread-board",
  tag: ORCHESTRATION_V2_WS_METHODS.getThreadBoard,
  staleTimeMs: 0,
  refreshTrigger: ({ environmentId, input }) =>
    environmentThreadDetails.boardAtom({ environmentId, threadId: input.threadId }),
});

const boardListQuery = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:orchestration:board-list",
  tag: ORCHESTRATION_V2_WS_METHODS.listBoardEntries,
  staleTimeMs: 0,
});

export interface BoardListRequest {
  readonly environmentIds: ReadonlyArray<EnvironmentId>;
  /** Null reads every section, as a search wants it. */
  readonly section: BoardListSection | null;
  readonly query: string;
  /** How many pages of each computer to read. */
  readonly pages: number;
}

const boardListFamily = Atom.family((key: string) =>
  Atom.make((get) => {
    const { environmentIds, section, query, pages } = JSON.parse(key) as BoardListRequest;
    let isLoading = false;
    let failures = 0;
    const counts = { open: 0, answered: 0, decided: 0 };
    const lists = environmentIds.map((environmentId) => {
      const entries: Array<EnvironmentBoardListEntry> = [];
      let after: BoardListPage["next"];
      for (let page = 0; page < pages; page++) {
        const result = get(
          boardListQuery({
            environmentId,
            input: {
              ...(section === null ? {} : { section }),
              ...(query === "" ? {} : { query }),
              ...(after === undefined ? {} : { after }),
            },
          }),
        );
        const value = AsyncResult.getOrElse(result, () => null);
        if (value === null) {
          if (AsyncResult.isFailure(result) && !result.waiting) failures += 1;
          else isLoading = true;
          break;
        }
        entries.push(...value.entries.map((entry) => ({ ...entry, environmentId })));
        counts.open += value.counts?.open ?? 0;
        counts.answered += value.counts?.answered ?? 0;
        counts.decided += value.counts?.decided ?? 0;
        after = value.next;
        if (after === undefined) break;
      }
      return { entries, hasMore: after !== undefined };
    });
    return {
      section,
      query,
      entries: mergeBoardLists(lists),
      hasMore: lists.some((list) => list.hasMore),
      counts,
      isLoading,
      failures,
    };
  }).pipe(Atom.withLabel("web:board-list")),
);

/** The entries on the boards of all chats of several computers. */
export const boardListAtom = (request: BoardListRequest) =>
  boardListFamily(JSON.stringify(request));

export type BoardList = Atom.Type<ReturnType<typeof boardListAtom>>;

/** How many entries of each list a read of the whole board brings. */
export const EVERY_BOARD_ENTRY = 2_000;
const NO_BOARD = Atom.make(null);
const NO_ENTRIES: ReadonlyArray<BoardEntry> = [];

/** What `@` offers of a chat's board. A search reads all of it, as it does in the panel. */
export function useBoardMentions(threadRef: ScopedThreadRef | null, searches: boolean) {
  const takesMentions =
    useServerConfigs().get(threadRef?.environmentId as EnvironmentId)?.boardMentions === true;
  const summary = useAtomValue(
    threadRef !== null && takesMentions ? environmentThreadDetails.boardAtom(threadRef) : NO_BOARD,
  );
  const request = (limit: number) =>
    threadRef === null || summary === null
      ? null
      : threadBoardQuery({
          environmentId: threadRef.environmentId,
          input: { threadId: threadRef.threadId, limit },
        });
  const newest = useEnvironmentQuery(request(BOARD_PAGE_SIZE));
  const hasOlder =
    summary !== null && Math.max(summary.answered, summary.decided) > BOARD_PAGE_SIZE;
  const every = useEnvironmentQuery(searches && hasOlder ? request(EVERY_BOARD_ENTRY) : null);
  return {
    summary,
    entries: (every.data ?? newest.data)?.entries ?? NO_ENTRIES,
    isLoading:
      (newest.isPending && newest.data === null) || (every.isPending && every.data === null),
  };
}

/** The entry a search result opened the board at. */
export const boardFocusAtom = Atom.make<{
  readonly threadKey: string;
  readonly entryId: string;
} | null>(null).pipe(Atom.keepAlive, Atom.withLabel("web:board-focus"));

/** Goes to a chat, with its board open, at an entry when one is given. */
export async function openBoard(
  /** Null when the chat is already on screen. */
  navigate: ReturnType<typeof useNavigate> | null,
  ref: ScopedThreadRef,
  entryId: string | undefined,
) {
  await navigate?.({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
  if (entryId !== undefined) focusBoardEntry(ref, entryId);
  useRightPanelStore.getState().open(ref, "board");
}

/** Opens an entry on its chat's board, which reads older pages when it has to. */
export const focusBoardEntry = (ref: ScopedThreadRef, entryId: string) =>
  appAtomRegistry.set(boardFocusAtom, { threadKey: scopedThreadKey(ref), entryId });
