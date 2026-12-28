import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@concordia/contracts";
import { useGT, useMessages } from "gt-react";
import { ListChecksIcon } from "lucide-react";

import { useMediaQuery } from "../../hooks/useMediaQuery";
import { cn } from "../../lib/utils";
import { useRightPanelStore } from "../../rightPanelStore";
import { useServerConfigs } from "../../state/entities";
import { environmentThreadDetails } from "../../state/threads";
import { BOARD_TITLE } from "../board/board.logic";
import { ThreadDetailsControl } from "./ThreadDetailsControl";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import {
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_LABEL_CLASS,
} from "./threadDetailsPanelStyles";

/** The way to the chat's board: once something is on it, and always where the header has none. */
export function ThreadDetailsBoard({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const m = useMessages();
  const board = useAtomValue(environmentThreadDetails.boardAtom(threadRef));
  const isPhone = useMediaQuery("max-sm");
  const hasBoards = useServerConfigs().get(threadRef.environmentId)?.threadBoard === true;
  const isEmpty =
    board === null || board.open + board.answered + board.decided + board.removed === 0;
  if (isEmpty && !(isPhone && hasBoards)) return null;
  return (
    <ThreadDetailsSection
      headingId="thread-details-board-heading"
      title={m(BOARD_TITLE)}
      showHeading={false}
    >
      <ThreadDetailsControl
        size="xs"
        variant="ghost"
        part="row"
        panel
        onClick={() => useRightPanelStore.getState().open(threadRef, "board")}
      >
        <ListChecksIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
        <span className={cn("min-w-0 flex-1", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
          {m(BOARD_TITLE)}
        </span>
        <span className="shrink-0 text-xs font-normal text-muted-foreground">
          {isEmpty
            ? null
            : board.open > 0
              ? gt`${{ count: board.open }} without an answer`
              : gt`${{ count: board.answered }} answered`}
        </span>
      </ThreadDetailsControl>
    </ThreadDetailsSection>
  );
}
