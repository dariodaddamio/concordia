import { useAtomValue } from "@effect/atom-react";
import { part, plural, useGT } from "gt-react";
import { BellIcon } from "lucide-react";
import { useEffect, useId } from "react";

import { shortcutLabelForCommand } from "../../keybindings";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { cn } from "../../lib/utils";
import { useNativeTitlebarHeight } from "../../lib/windowControlsOverlay";
import { attentionCountAtom } from "../../state/attention";
import { finishedWorkCountAtom } from "../../state/finishedWork";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { AttentionList } from "./AttentionList";
import { registerAttentionButton, setAttentionOpen, useAttentionStore } from "./attentionStore";

/** How many things the user has to do, in any chat. Filled while there are any. Opens the list. */
export function AttentionButton() {
  const gt = useGT();
  const id = useId();
  const view = useOwnerWindow();
  const count = useAtomValue(attentionCountAtom);
  const finished = useAtomValue(finishedWorkCountAtom);
  const open = useAttentionStore((state) => state.openId === id);
  const shortcut = shortcutLabelForCommand(
    useAtomValue(primaryServerKeybindingsAtom),
    "attention.toggle",
  );
  // The button is in the middle of the title bar, so a taller bar needs a wider gap to clear it.
  const titlebarHeight = useNativeTitlebarHeight();
  const waits =
    count === 0
      ? gt`Needs attention, nothing waits`
      : gt`${plural(
          { count },
          {
            one: part`Needs attention, ${{ count }} item waits`,
            other: part`Needs attention, ${{ count }} items wait`,
          },
        )}`;
  const unseen = gt`${plural(
    { count: finished },
    {
      one: part`${{ count: finished }} finished chat to look at`,
      other: part`${{ count: finished }} finished chats to look at`,
    },
  )}`;
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- tells the shortcut and the palette which windows have the button on screen
  useEffect(() => registerAttentionButton(id, view), [id, view]);
  return (
    <Popover open={open} onOpenChange={(next) => setAttentionOpen(id, next)}>
      <SharedTooltipTrigger
        render={<span className="flex shrink-0" />}
        label={shortcut ? gt`Needs attention (${{ shortcut }})` : gt`Needs attention`}
        side="bottom"
      >
        <PopoverTrigger
          render={
            <Button
              size="sm"
              variant={count > 0 ? "default" : "ghost"}
              data-attention-button
              aria-label={finished === 0 ? waits : `${waits}. ${unseen}`}
            />
          }
        >
          <span className="relative flex">
            <BellIcon aria-hidden className="size-4" fill={count > 0 ? "currentColor" : "none"} />
            {/* Small and without a number: finished work asks for nothing, unlike the count. */}
            {finished > 0 ? (
              <span
                data-finished-dot
                className={cn(
                  "absolute -end-0.5 -top-0.5 size-1.5 rounded-full ring-2 transition-opacity duration-200 ease-out starting:opacity-0 motion-reduce:transition-none",
                  count > 0
                    ? "bg-primary-foreground ring-primary"
                    : "bg-muted-foreground ring-background",
                )}
              />
            ) : null}
          </span>
          {count > 0 ? (
            <span
              key={count}
              className="text-sm font-semibold tabular-nums transition-[opacity,scale] duration-200 ease-out starting:scale-75 starting:opacity-0 motion-reduce:transition-none"
            >
              {count}
            </span>
          ) : null}
        </PopoverTrigger>
      </SharedTooltipTrigger>
      <PopoverPopup
        side="bottom"
        align="end"
        sideOffset={Math.max(4, titlebarHeight / 2 - 12)}
        width="lg"
        padding="none"
        touchBackdrop
        // A list too long for the room below the bell scrolls there, instead of moving beside it.
        collisionAvoidance={{ fallbackAxisSide: "none" }}
      >
        <PopoverTitle className="sr-only">{gt`Needs attention`}</PopoverTitle>
        <AttentionList onOpened={() => setAttentionOpen(id, false)} />
      </PopoverPopup>
    </Popover>
  );
}
