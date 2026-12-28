import { scopedThreadKey } from "@concordia/client-runtime/environment";
import { createEnvironmentRpcQueryAtomFamily } from "@concordia/client-runtime/state/runtime";
import {
  type BoardListPage,
  type BoardListSection,
  type EnvironmentId,
  ORCHESTRATION_V2_WS_METHODS,
  type ScopedThreadRef,
} from "@concordia/contracts";
import type { useNavigate } from "@tanstack/react-router";
import { AsyncResult, Atom } from "effect/reactivity";

import { type EnvironmentBoardListEntry, mergeBoardLists } from "../components/board/board.logic";

import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useRightPanelStore } from "../rightPanelStore";
import { buildThreadRouteParams } from "../threadRoutes";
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

/** The entry a search result opened the board at. */
export const boardFocusAtom = Atom.make<{
  readonly threadKey: string;
  readonly entryId: string;
} | null>(null).pipe(Atom.keepAlive, Atom.withLabel("web:board-focus"));

/** Goes to the chat of an entry, with its board open at it. */
export async function openBoardEntry(
  navigate: ReturnType<typeof useNavigate>,
  ref: ScopedThreadRef,
  entryId: string,
) {
  await navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
  focusBoardEntry(ref, entryId);
  useRightPanelStore.getState().open(ref, "board");
}

/** Opens an entry on its chat's board, which reads older pages when it has to. */
export const focusBoardEntry = (ref: ScopedThreadRef, entryId: string) =>
  appAtomRegistry.set(boardFocusAtom, { threadKey: scopedThreadKey(ref), entryId });
