import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef, scopedThreadKey } from "@concordia/client-runtime/environment";
import type { BoardListSection, EnvironmentId, ScopedThreadRef } from "@concordia/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { type BoardList, boardListAtom, openBoardEntry } from "../../state/threadBoard";
import { Button } from "../ui/button";
import { BoardDays, BoardRow, useBoardSectionLabels } from "./BoardRow";

/** One list over the boards of all chats, or what a search finds on them. A row leads to its chat. */
export function AllBoards({
  environmentIds,
  section,
  query,
  threadRef,
  onOpenHere,
}: {
  readonly environmentIds: ReadonlyArray<EnvironmentId>;
  readonly section: BoardListSection;
  readonly query: string;
  readonly threadRef: ScopedThreadRef;
  /** Opens an entry of the chat this panel belongs to. */
  readonly onOpenHere: (entryId: string) => void;
}) {
  const gt = useGT();
  const labels = useBoardSectionLabels();
  const navigate = useNavigate();
  const [pages, setPages] = useState(1);
  const asked = query === "" ? section : null;
  const list = useAtomValue(boardListAtom({ environmentIds, section: asked, query, pages }));
  // Kept from earlier renders, so rows do not blink out while the next page or word is read.
  const [previous, setPrevious] = useState<BoardList | null>(null);
  if (!list.isLoading && previous !== list) setPrevious(list);
  const shown = list.isLoading && previous !== null && previous.section === asked ? previous : list;
  const unread = !list.isLoading && list.failures > 0;
  return (
    <>
      {shown.entries.length > 0 ? (
        <BoardDays entries={shown.entries} atOf={(entry) => entry.at}>
          {(entry) => {
            const ref = scopeThreadRef(entry.environmentId, entry.threadId);
            const isHere = scopedThreadKey(ref) === scopedThreadKey(threadRef);
            return (
              <BoardRow
                key={`${scopedThreadKey(ref)}:${entry.id}`}
                id={entry.id}
                text={entry.text}
                answer={entry.answer}
                note={
                  entry.section === "answered"
                    ? gt`Marked as answered`
                    : entry.card === true
                      ? gt`None of the options`
                      : null
                }
                about={[...(query === "" ? [] : [labels[entry.section]]), entry.threadTitle]}
                at={entry.at}
                onClick={() =>
                  isHere ? onOpenHere(entry.id) : void openBoardEntry(navigate, ref, entry.id)
                }
              />
            );
          }}
        </BoardDays>
      ) : shown.isLoading || unread ? null : (
        <p className="px-2 py-3 text-muted-foreground">
          {query !== "" ? (
            <T>Nothing on the boards has these words.</T>
          ) : section === "open" ? (
            <T>No question waits for an answer.</T>
          ) : section === "answered" ? (
            <T>No answers yet.</T>
          ) : (
            <T>No decisions yet.</T>
          )}
        </p>
      )}
      {shown.hasMore ? (
        <Button
          size="sm"
          variant="ghost-muted"
          disabled={list.isLoading}
          onClick={() => setPages(pages + 1)}
        >
          <T>Show older entries</T>
        </Button>
      ) : null}
      {unread ? (
        <p role="status" className="px-2 py-3 text-xs text-muted-foreground">
          <T>A Concordia server did not answer, so its boards are missing here.</T>
        </p>
      ) : null}
    </>
  );
}
