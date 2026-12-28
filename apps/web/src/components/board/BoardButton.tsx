import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@concordia/contracts";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { ListChecksIcon } from "lucide-react";

import { shortcutLabelForCommand } from "../../keybindings";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { environmentThreadDetails } from "../../state/threads";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Toggle } from "../ui/toggle";
import { BOARD_TITLE } from "./board.logic";

/**
 * Opens and closes the board of a chat, and counts its questions without an answer. A phone's
 * header has no room for it: there the chat's details have the board at all times.
 */
export function BoardButton({
  threadRef,
  open,
  onToggle,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly open: boolean;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const board = useAtomValue(environmentThreadDetails.boardAtom(threadRef));
  const shortcut = shortcutLabelForCommand(
    useAtomValue(primaryServerKeybindingsAtom),
    "board.toggle",
  );
  const unanswered = board?.open ?? 0;
  const count = unanswered + (board?.answered ?? 0) + (board?.decided ?? 0);
  const holds =
    count === 0
      ? gt`Nothing on it yet`
      : unanswered === 0
        ? gt`${plural(
            { count },
            { one: part`${{ count }} entry`, other: part`${{ count }} entries` },
          )}`
        : gt`${plural(
            { count },
            { one: part`${{ count }} entry`, other: part`${{ count }} entries` },
          )}, ${{ unanswered }} without an answer`;
  return (
    <SharedTooltipTrigger
      render={<span className="flex shrink-0 max-sm:hidden" />}
      label={
        <span className="block max-w-64">
          <span className="block font-medium">
            {shortcut ? gt`Board (${{ shortcut }})` : m(BOARD_TITLE)}
          </span>
          <span className="block">
            <T>Your questions in this chat, their answers, and what was decided.</T>
          </span>
          <span className="block">{holds}</span>
        </span>
      }
      side="bottom"
    >
      <Toggle
        variant="ghost"
        size="sm"
        pressed={open}
        onPressedChange={onToggle}
        aria-label={gt`Board. ${{ holds }}`}
        data-board-button
      >
        <ListChecksIcon aria-hidden className="size-4" />
        {unanswered > 0 ? (
          <span className="text-xs font-semibold text-info-foreground tabular-nums">
            {unanswered}
          </span>
        ) : null}
      </Toggle>
    </SharedTooltipTrigger>
  );
}
