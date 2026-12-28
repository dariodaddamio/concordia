import { scopedThreadKey } from "@concordia/client-runtime/environment";
import type { BoardContextRecord, ScopedThreadRef } from "@concordia/contracts";
import { useNavigate } from "@tanstack/react-router";
import { part, plural, useGT, useMessages } from "gt-react";
import { ListChecksIcon } from "lucide-react";

import { firstPlainLine } from "../../lib/firstPlainLine";
import { rightPanelHostRef } from "../../rightPanelStore";
import { openBoard } from "../../state/threadBoard";
import { textDirection } from "../../textDirection";
import { ContextChip, ContextChipLabel } from "../ContextChip";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { boardMentionLabel } from "./board.logic";

/** A chat's board, or one entry of it, where a message points at it. It opens the board there. */
export function BoardContextChip({
  record,
  threadRef,
  copyMarkdown,
}: {
  readonly record: BoardContextRecord;
  /** The chat the chip stands in. */
  readonly threadRef: ScopedThreadRef | null | undefined;
  readonly copyMarkdown?: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const { environmentId, threadId, entryId, entries, leftOut = 0 } = record;
  const count = entries.length + leftOut;
  const label = boardMentionLabel(record, m);
  const answer = entries[0]?.answer;
  const details =
    entryId === undefined
      ? gt`${plural({ count }, { one: part`${{ count }} entry`, other: part`${{ count }} entries` })}`
      : [entries[0]?.text ?? label, answer === undefined ? "" : firstPlainLine(answer)]
          .filter(Boolean)
          .join("\n");
  return (
    <SharedTooltipTrigger
      render={
        <ContextChip
          kind="board"
          render={<button type="button" />}
          aria-label={entryId === undefined ? label : gt`Board, ${{ label }}`}
          data-markdown-copy={copyMarkdown}
          onClick={() => {
            const ref = { environmentId, threadId };
            const isHere =
              threadRef != null &&
              scopedThreadKey(rightPanelHostRef(threadRef)) === scopedThreadKey(ref);
            void openBoard(isHere ? null : navigate, ref, entryId);
          }}
        >
          <ListChecksIcon />
          <ContextChipLabel dir={textDirection(label)}>{label}</ContextChipLabel>
        </ContextChip>
      }
      label={details}
      className="whitespace-pre-wrap"
    />
  );
}
