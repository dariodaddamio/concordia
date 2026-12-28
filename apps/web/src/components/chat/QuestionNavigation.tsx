import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import type { MouseEvent } from "react";
import { flushSync } from "react-dom";
import { useGT } from "gt-react";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { ComposerBanner } from "./ComposerBanner";

export interface QuestionPosition {
  /** Counted from 1, over every question that waits in the chat. */
  readonly position: number;
  readonly total: number;
  /** Shows another question. It never answers one. */
  readonly onMove: (step: -1 | 1) => void;
}

export function QuestionNavigation({
  position,
  total,
  onMove,
  disabled,
}: QuestionPosition & { readonly disabled: boolean }) {
  const gt = useGT();
  const move = (step: -1 | 1) => (event: MouseEvent<HTMLButtonElement>) => {
    const button = event.currentTarget;
    if (button.ariaDisabled === "true") return;
    const cards = button.closest("[data-slot=collapsible]")?.parentElement;
    const hadFocus = button.ownerDocument.activeElement === button;
    flushSync(() => onMove(step));
    // Another request brings its own card, and focus would fall to <body> with the old one.
    if (hadFocus && !button.isConnected) {
      cards?.querySelector<HTMLElement>(`[data-question-step="${step}"]`)?.focus();
    }
  };
  const stepButton = (step: -1 | 1, label: string, atEnd: boolean) => (
    <SharedTooltipTrigger
      label={label}
      render={
        <Button
          size="icon-xs"
          variant="ghost"
          className="min-h-11 min-w-11 sm:min-h-0 sm:min-w-0"
          aria-label={label}
          // Not `disabled`: that would drop keyboard focus on arriving at either end.
          aria-disabled={atEnd || disabled}
          data-question-step={step}
          // Keeps typing in the answer box, and a phone's keyboard open.
          onPointerDown={(event) => event.preventDefault()}
          onClick={move(step)}
        />
      }
    >
      {step < 0 ? (
        <ChevronLeftIcon className="size-3.5 rtl:-scale-x-100" />
      ) : (
        <ChevronRightIcon className="size-3.5 rtl:-scale-x-100" />
      )}
    </SharedTooltipTrigger>
  );
  return (
    <div
      role="group"
      aria-label={gt`Waiting questions`}
      data-question-navigation
      className="flex shrink-0 items-center"
    >
      {stepButton(-1, gt`Previous question`, position <= 1)}
      <ComposerBanner.Count aria-live="polite" className="whitespace-nowrap">
        {gt`${{ position }} of ${{ total }}`}
      </ComposerBanner.Count>
      {stepButton(1, gt`Next question`, position >= total)}
    </div>
  );
}
