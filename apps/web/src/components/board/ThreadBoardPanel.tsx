import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@concordia/client-runtime/environment";
import {
  AuthOrchestrationOperateScope,
  BOARD_PAGE_SIZE,
  type BoardEntryWrite,
  type BoardListSection,
  type ScopedThreadRef,
} from "@concordia/contracts";
import { T, useGT } from "gt-react";
import { ListChecksIcon, SearchIcon } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useRef, useState } from "react";

import { useOwnerWindow } from "../../lib/ownerWindow";
import { requestWorkspaceContentFocus } from "../../lib/workspaceFocus";
import { useRightPanelStore } from "../../rightPanelStore";
import { useServerConfigs } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { useDebouncedValue } from "../../state/queries";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import {
  boardFocusAtom,
  boardListAtom,
  focusBoardEntry,
  threadBoardQuery,
} from "../../state/threadBoard";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { Kbd } from "../ui/kbd";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { AllBoards } from "./AllBoards";
import { boardSectionOf } from "./board.logic";
import { useBoardSectionLabels } from "./BoardRow";
import { ChatBoard } from "./ChatBoard";

const EVERY_ENTRY = 2_000;
const SEARCH_DEBOUNCE_MS = 200;
const SECTIONS = ["answered", "decided", "open"] as const;

type Scope = "chat" | "all";

/** What the user asked in a chat, what was answered and what was decided. */
export default function ThreadBoardPanel({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const view = useOwnerWindow();
  const summary = useAtomValue(environmentThreadDetails.boardAtom(threadRef));
  const focus = useAtomValue(boardFocusAtom);
  const pointed = focus?.threadKey === scopedThreadKey(threadRef) ? focus : null;
  const [section, setSection] = useState<BoardListSection | null>(null);
  const [scope, setScope] = useState<Scope>("chat");
  const [search, setSearch] = useState("");
  const [showsAll, setShowsAll] = useState(false);
  const [openIds, setOpenIds] = useState<ReadonlySet<string>>(new Set());
  const [shownFocus, setShownFocus] = useState<typeof focus>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const query = search.trim();
  const settledQuery = useDebouncedValue(query, SEARCH_DEBOUNCE_MS);
  const listQuery = query === "" ? "" : settledQuery;
  // The first list stays the choice while the counts change, so answering one moves nothing.
  if (section === null && summary !== null) setSection(summary.open > 0 ? "open" : "answered");
  const shownSection = section ?? "answered";

  const request = (limit: number) =>
    threadBoardQuery({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, limit },
    });
  const newest = useEnvironmentQuery(summary === null ? null : request(BOARD_PAGE_SIZE));
  const kept = summary === null ? 0 : Math.max(summary.answered, summary.decided, summary.removed);
  // What a search looks for, or a link points at, can be older than the first page.
  const wantsAll = kept > BOARD_PAGE_SIZE && (showsAll || query !== "" || pointed !== null);
  const every = useEnvironmentQuery(wantsAll ? request(EVERY_ENTRY) : null);
  const entries = (every.data ?? newest.data)?.entries ?? null;
  const error = every.error ?? newest.error;

  if (pointed !== null && pointed !== shownFocus) {
    const entry = entries?.find((one) => one.id === pointed.entryId);
    if (entry !== undefined) {
      setShownFocus(pointed);
      setShowsAll(true);
      setScope("chat");
      setSearch("");
      setSection(boardSectionOf(entry));
      setOpenIds(new Set([...openIds, entry.id]));
    }
  }

  const { environments } = useEnvironments();
  const serverConfigs = useServerConfigs();
  const listingIds = environments
    .filter(
      ({ environmentId, connection }) =>
        connection.phase === "connected" &&
        serverConfigs.get(environmentId)?.boardEntryList === true,
    )
    .map(({ environmentId }) => environmentId);

  const canWrite = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);
  const writeBoard = useOrchestrationCommand(threadEnvironment.writeBoard);
  const write = (entry: BoardEntryWrite) =>
    void writeBoard({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, entries: [entry] },
    });
  const toggle = (entryId: string) => {
    const next = new Set(openIds);
    if (!next.delete(entryId)) next.add(entryId);
    setOpenIds(next);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const { target, currentTarget } = event;
    // A menu bubbles through here from its portal.
    if (!(currentTarget.contains(target as Node) && !event.defaultPrevented)) return;
    if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    const element = target as HTMLElement;
    const inSearch = element === searchRef.current;
    const take = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    const rows = [...currentTarget.querySelectorAll<HTMLElement>("[data-board-row]")];
    const rowOf = element
      .closest("[data-board-entry]")
      ?.querySelector<HTMLElement>("[data-board-row]");
    if (event.key === "/" && !inSearch) {
      take();
      searchRef.current?.focus();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const at = rowOf ? rows.indexOf(rowOf) : -1;
      if (event.key === "ArrowUp" && at === -1) return;
      take();
      if (event.key === "ArrowDown") rows[at + 1]?.focus();
      else (rows[at - 1] ?? searchRef.current)?.focus();
    } else if (event.key === "Escape") {
      take();
      if (rowOf?.getAttribute("aria-expanded") === "true") {
        rowOf.focus();
        rowOf.click();
      } else if (search !== "") {
        searchRef.current?.focus();
        setSearch("");
      } else {
        useRightPanelStore.getState().close(threadRef);
        requestWorkspaceContentFocus(view.document);
      }
    }
  };

  let list: ReactNode;
  if (scope === "all") {
    list = (
      <AllBoards
        key={listQuery === "" ? shownSection : "search"}
        environmentIds={listingIds}
        section={shownSection}
        query={listQuery}
        threadRef={threadRef}
        onOpenHere={(entryId) => focusBoardEntry(threadRef, entryId)}
      />
    );
  } else if (summary === null || entries?.length === 0) {
    list = (
      <Empty size="compact" className="h-full">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <ListChecksIcon aria-hidden />
          </EmptyMedia>
          <EmptyTitle>
            <T>Nothing on the board yet</T>
          </EmptyTitle>
          <EmptyDescription>
            <T>
              The agent puts your questions here, with their answers. What you pick in a question
              card lands here by itself.
            </T>
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  } else if (entries === null) {
    list =
      error === null ? null : (
        <div className="flex flex-col items-start gap-3 p-2">
          <p className="text-muted-foreground wrap-anywhere">{error}</p>
          <Button size="sm" variant="outline" onClick={newest.refresh}>
            <T>Try again</T>
          </Button>
        </div>
      );
  } else {
    list = (
      <>
        <ChatBoard
          entries={entries}
          section={shownSection}
          query={query}
          threadRef={threadRef}
          openIds={openIds}
          onToggle={toggle}
          focusedId={pointed?.entryId ?? null}
          onWrite={canWrite ? write : null}
        />
        {query === "" &&
        shownSection !== "open" &&
        summary[shownSection] > BOARD_PAGE_SIZE &&
        every.data === null ? (
          <Button size="sm" variant="ghost-muted" onClick={() => setShowsAll(true)}>
            <T>Show older entries</T>
          </Button>
        ) : null}
      </>
    );
  }

  const searchLabel = scope === "all" ? gt`Search the boards of all chats` : gt`Search this board`;
  return (
    <div className="flex h-full min-h-0 flex-col text-sm" onKeyDown={handleKeyDown}>
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 pb-2">
        {scope === "all" ? (
          <AllSections
            environmentIds={listingIds}
            section={shownSection}
            pressed={query === "" ? shownSection : null}
            onSelect={(next) => {
              setSection(next);
              setSearch("");
            }}
          />
        ) : (
          <SectionBar
            counts={summary}
            pressed={query === "" ? shownSection : null}
            onSelect={(next) => {
              setSection(next);
              setSearch("");
            }}
          />
        )}
        <div className="flex min-w-80 flex-1 items-center gap-2">
          <InputGroup role="search" aria-label={searchLabel}>
            <InputGroupAddon>
              <SearchIcon aria-hidden />
            </InputGroupAddon>
            <InputGroupInput
              ref={searchRef}
              type="search"
              size="sm"
              dir="auto"
              value={search}
              maxLength={200}
              autoComplete="off"
              aria-label={searchLabel}
              placeholder={gt({ context: "search field placeholder" })`Search`}
              onChange={(event) => {
                setSearch(event.currentTarget.value);
                if (listRef.current) listRef.current.scrollTop = 0;
              }}
            />
            {search === "" ? (
              <InputGroupAddon align="inline-end" className="max-sm:hidden">
                <Kbd>/</Kbd>
              </InputGroupAddon>
            ) : null}
          </InputGroup>
          {listingIds.length > 0 ? (
            <ToggleGroup
              aria-label={gt`Which boards to show`}
              value={[scope]}
              onValueChange={([next]) => {
                if (next === "chat" || next === "all") setScope(next);
              }}
            >
              <Toggle value="chat">
                <T context="the board of the open chat only">This chat</T>
              </Toggle>
              <Toggle value="all">
                <T context="the boards of every chat">All chats</T>
              </Toggle>
            </ToggleGroup>
          ) : null}
        </div>
      </div>
      <div
        ref={listRef}
        tabIndex={-1}
        data-workspace-focus-default
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-2 outline-none"
      >
        {list}
      </div>
    </div>
  );
}

type SectionCounts = Readonly<Record<BoardListSection, number>>;

/** The lists and how much each holds. None is pressed while a search shows all of them. */
function SectionBar({
  counts,
  pressed,
  onSelect,
}: {
  readonly counts: SectionCounts | null;
  readonly pressed: BoardListSection | null;
  readonly onSelect: (section: BoardListSection) => void;
}) {
  const gt = useGT();
  const labels = useBoardSectionLabels();
  return (
    <ToggleGroup
      aria-label={gt`Which entries to show`}
      value={pressed === null ? [] : [pressed]}
      onValueChange={([next]) => {
        const chosen = SECTIONS.find((one) => one === next);
        if (chosen) onSelect(chosen);
      }}
    >
      {SECTIONS.map((one) => (
        <Toggle key={one} value={one}>
          {labels[one]}
          {counts !== null && counts[one] > 0 ? (
            <span className="tabular-nums">{counts[one]}</span>
          ) : null}
        </Toggle>
      ))}
    </ToggleGroup>
  );
}

function AllSections({
  environmentIds,
  section,
  ...bar
}: {
  readonly environmentIds: Parameters<typeof boardListAtom>[0]["environmentIds"];
  readonly section: BoardListSection;
  readonly pressed: BoardListSection | null;
  readonly onSelect: (section: BoardListSection) => void;
}) {
  // The first page brings the counts, and the list below reads that page too.
  const { counts, isLoading } = useAtomValue(
    boardListAtom({ environmentIds, section, query: "", pages: 1 }),
  );
  const [known, setKnown] = useState<SectionCounts | null>(null);
  if (!isLoading && known !== counts) setKnown(counts);
  return <SectionBar counts={known} {...bar} />;
}
