import {
  type BoardAnswer,
  type BoardEntry,
  type BoardEntryWrite,
  type BoardListSection,
  type ScopedThreadRef,
} from "@concordia/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  CheckIcon,
  CornerUpLeftIcon,
  MoreHorizontalIcon,
  RotateCcwIcon,
  Trash2Icon,
  Undo2Icon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useRightPanelSheetLayout } from "../../hooks/useRightPanelSheetLayout";
import { openTimelineEntry, sideChatParentId } from "../../lib/assistantCitationNavigation";
import { useRightPanelStore } from "../../rightPanelStore";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { readThreadShell } from "../../state/entities";
import { boardFocusAtom } from "../../state/threadBoard";
import ChatMarkdown from "../ChatMarkdown";
import { RelativeTime } from "../RelativeTime";
import { Button } from "../ui/button";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  boardEntries,
  boardEntryAt,
  boardEntrySources,
  boardSectionOf,
  searchBoard,
} from "./board.logic";
import { BoardDays, BoardRow, useBoardSectionLabels } from "./BoardRow";

type WriteBoard = (write: BoardEntryWrite) => void;

/** One list of this chat's board, or what a search finds in all three. */
export function ChatBoard({
  entries,
  section,
  query,
  threadRef,
  openIds,
  onToggle,
  focusedId,
  onWrite,
}: {
  readonly entries: ReadonlyArray<BoardEntry>;
  readonly section: BoardListSection;
  readonly query: string;
  readonly threadRef: ScopedThreadRef;
  readonly openIds: ReadonlySet<string>;
  readonly onToggle: (entryId: string) => void;
  /** The entry a search or a link points at. */
  readonly focusedId: string | null;
  /** Null when this connection may only read. */
  readonly onWrite: WriteBoard | null;
}) {
  const labels = useBoardSectionLabels();
  const [showsRemoved, setShowsRemoved] = useState(false);
  const { kept, removed } = boardEntries(entries);
  const searching = query !== "";
  const shown = searching
    ? searchBoard(kept, query)
    : kept.filter((entry) => boardSectionOf(entry) === section);
  const removedHere = searching ? [] : removed.filter((entry) => boardSectionOf(entry) === section);
  if (!showsRemoved && removedHere.some((entry) => entry.id === focusedId)) setShowsRemoved(true);
  const row = (entry: BoardEntry) => (
    <ChatBoardRow
      key={entry.id}
      entry={entry}
      about={searching ? [labels[boardSectionOf(entry)]] : []}
      threadRef={threadRef}
      expanded={openIds.has(entry.id)}
      onToggle={() => onToggle(entry.id)}
      focused={entry.id === focusedId}
      onWrite={onWrite}
    />
  );
  return (
    <>
      {shown.length === 0 ? (
        <p className="px-2 py-3 text-muted-foreground">
          {searching ? (
            <T>Nothing on this board has these words.</T>
          ) : section === "open" ? (
            <T>No question waits for an answer.</T>
          ) : section === "answered" ? (
            <T>No answers yet.</T>
          ) : (
            <T>No decisions yet.</T>
          )}
        </p>
      ) : (
        <BoardDays entries={shown} atOf={boardEntryAt}>
          {row}
        </BoardDays>
      )}
      {removedHere.length > 0 ? (
        <section className="mt-2">
          <CollapsibleSectionHeader
            expanded={showsRemoved}
            onClick={() => setShowsRemoved(!showsRemoved)}
            accessory={
              <span className="shrink-0 text-muted-foreground tabular-nums">
                {removedHere.length}
              </span>
            }
          >
            <T context="entries taken off a board">Removed</T>
          </CollapsibleSectionHeader>
          {showsRemoved ? (
            <BoardDays entries={removedHere} atOf={boardEntryAt}>
              {row}
            </BoardDays>
          ) : null}
        </section>
      ) : null}
    </>
  );
}

function useOpenInChat(threadRef: ScopedThreadRef) {
  const navigate = useNavigate();
  const coversChat = useRightPanelSheetLayout();
  return (entryId: string) => {
    const panels = useRightPanelStore.getState();
    // The chat is behind the panel on a phone, and gone beside a maximized one.
    if (coversChat) panels.close(threadRef);
    else panels.setMaximized(threadRef, false);
    openTimelineEntry(navigate, threadRef, entryId, sideChatParentId(readThreadShell(threadRef)));
  };
}

function ChatBoardRow({
  entry,
  about,
  threadRef,
  expanded,
  onToggle,
  focused,
  onWrite,
}: {
  readonly entry: BoardEntry;
  readonly about: ReadonlyArray<string>;
  readonly threadRef: ScopedThreadRef;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly focused: boolean;
  readonly onWrite: WriteBoard | null;
}) {
  const gt = useGT();
  const openInChat = useOpenInChat(threadRef);
  const rowRef = useRef<HTMLLIElement>(null);
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- scrolls the DOM row a search result opened into view, once
  useEffect(() => {
    if (!focused) return;
    rowRef.current?.scrollIntoView({ block: "center" });
    rowRef.current?.querySelector<HTMLElement>("[data-board-row]")?.focus({ preventScroll: true });
    appAtomRegistry.set(boardFocusAtom, null);
  }, [focused]);
  const { asked, answered } = boardEntrySources(entry);
  const { answer, earlier = [] } = entry;
  const removed = entry.removedAt !== undefined;
  const isOpen = boardSectionOf(entry) === "open";
  return (
    <BoardRow
      id={entry.id}
      ref={rowRef}
      text={entry.text}
      answer={answer?.text}
      note={
        answer === undefined || (entry.kind === "decision" && entry.card === undefined)
          ? null
          : entry.card === undefined
            ? gt`Marked as answered`
            : gt`None of the options`
      }
      about={about}
      at={boardEntryAt(entry)}
      onClick={onToggle}
      expanded={expanded}
      action={
        isOpen && !removed && onWrite !== null ? (
          <SharedTooltipTrigger
            render={<span className="relative z-10 flex" />}
            label={gt`Mark as answered`}
          >
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`Mark as answered`}
              onClick={(event) => {
                // The row leaves this list with its button, and the keys of the board stay.
                event.currentTarget
                  .closest<HTMLElement>("[data-workspace-focus-default]")
                  ?.focus({ preventScroll: true });
                onWrite({ id: entry.id, state: "answered" });
              }}
            >
              <CheckIcon />
            </Button>
          </SharedTooltipTrigger>
        ) : null
      }
    >
      {answer?.text === undefined ? null : <AnswerText text={answer.text} threadRef={threadRef} />}
      {earlier.length > 0 ? (
        <section className="flex flex-col gap-2">
          <h4 className="text-xs font-medium text-muted-foreground">
            <T>Earlier answers</T>
          </h4>
          <ol className="flex flex-col gap-3 border-s border-border ps-3">
            {earlier.toReversed().map((one) => (
              <EarlierAnswer key={one.at} answer={one} threadRef={threadRef} onOpen={openInChat} />
            ))}
          </ol>
        </section>
      ) : null}
      <div className="-mx-2 flex flex-wrap items-center gap-1">
        {asked === undefined ? null : (
          <Button size="xs" variant="ghost-muted" onClick={() => openInChat(asked)}>
            <CornerUpLeftIcon />
            {gt`Go to the question`}
          </Button>
        )}
        {answered === undefined ? null : (
          <Button size="xs" variant="ghost-muted" onClick={() => openInChat(answered)}>
            <CornerUpLeftIcon />
            {entry.kind === "decision" ? gt`Go to the decision` : gt`Go to the answer`}
          </Button>
        )}
        {onWrite === null ? null : (
          <EntryMenu entry={entry} removed={removed} isOpen={isOpen} onWrite={onWrite} />
        )}
      </div>
    </BoardRow>
  );
}

function EntryMenu({
  entry,
  removed,
  isOpen,
  onWrite,
}: {
  readonly entry: BoardEntry;
  readonly removed: boolean;
  readonly isOpen: boolean;
  readonly onWrite: WriteBoard;
}) {
  const gt = useGT();
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button size="icon-xs" variant="ghost-muted" aria-label={gt`More for this entry`} />
        }
      >
        <MoreHorizontalIcon />
      </MenuTrigger>
      <MenuPopup align="end">
        {removed || entry.kind === "decision" ? null : isOpen ? (
          <MenuItem onClick={() => onWrite({ id: entry.id, state: "answered" })}>
            <CheckIcon />
            {gt`Mark as answered`}
          </MenuItem>
        ) : (
          <MenuItem onClick={() => onWrite({ id: entry.id, state: "open" })}>
            <RotateCcwIcon />
            {gt`Open again`}
          </MenuItem>
        )}
        {removed ? (
          <MenuItem onClick={() => onWrite({ id: entry.id, state: "restored" })}>
            <Undo2Icon />
            {gt`Put back`}
          </MenuItem>
        ) : (
          <MenuItem onClick={() => onWrite({ id: entry.id, state: "removed" })}>
            <Trash2Icon />
            {gt`Remove from the board`}
          </MenuItem>
        )}
      </MenuPopup>
    </Menu>
  );
}

function AnswerText({
  text,
  threadRef,
}: {
  readonly text: string;
  readonly threadRef: ScopedThreadRef;
}) {
  return (
    <div>
      <ChatMarkdown
        text={text}
        cwd={undefined}
        threadRef={threadRef}
        parseRawHtml={false}
        loadInlineMedia={false}
        lineBreaks
      />
    </div>
  );
}

function EarlierAnswer({
  answer,
  threadRef,
  onOpen,
}: {
  readonly answer: BoardAnswer;
  readonly threadRef: ScopedThreadRef;
  readonly onOpen: (entryId: string) => void;
}) {
  const { messageId } = answer;
  return (
    <li className="text-muted-foreground">
      {answer.text === undefined ? null : <AnswerText text={answer.text} threadRef={threadRef} />}
      <p className="text-xs">
        {messageId === undefined ? (
          <RelativeTime timestamp={answer.at} />
        ) : (
          <button
            type="button"
            onClick={() => onOpen(messageId)}
            className="cursor-pointer rounded-sm outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <RelativeTime timestamp={answer.at} />
          </button>
        )}
      </p>
    </li>
  );
}
