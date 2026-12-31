import { useLayoutEffect } from "react";

import { usePreviewPanelInlineSize } from "../../hooks/usePreviewPanelInlineSize";
import { useStableCallback } from "../../hooks/useStableCallback";
import { observeResize } from "../../lib/observeResize";

/** On what stands in the chat canvas: as wide as `QuestionCardRoom` says while a card is open. */
export const QUESTION_LANE_CLASS =
  "[[data-question-room]:has([data-question-card=expanded])_&]:w-(--question-lane-width) [[data-question-room]:has([data-question-card=expanded])_&]:max-w-full [[data-question-room]:has([data-question-card=expanded])_&]:[--chat-lane-inset-end:0px] [[data-question-room]:has([data-question-card=expanded])_&]:[--chat-lane-inset-start:0px]";

/**
 * Keeps an open question where it is while its context comes and goes in the panel: the card and the
 * chat above it are as wide as the panel leaves them, also while the panel is closed.
 */
export function QuestionCardRoom({
  row,
  overlay,
  widthStorageKey,
}: {
  /** What the chat column and the panel share. */
  readonly row: HTMLElement;
  /** Holds the card and the message box. */
  readonly overlay: HTMLElement;
  readonly widthStorageKey: string | undefined;
}) {
  const { width, observeRow } = usePreviewPanelInlineSize({ container: row, widthStorageKey });
  const observe = useStableCallback(observeRow);
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- the panel's largest width follows the measured row
  useLayoutEffect(() => observe(overlay), [observe, overlay]);
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- gives the measured room to the styles of the card before it is painted
  useLayoutEffect(() => {
    const canvas = overlay.closest<HTMLElement>("[data-chat-canvas]");
    if (!canvas) return;
    const apply = () =>
      canvas.style.setProperty("--question-lane-width", `${row.clientWidth - width}px`);
    apply();
    canvas.toggleAttribute("data-question-room", true);
    const stopObserving = observeResize(row, apply);
    return () => {
      stopObserving();
      canvas.removeAttribute("data-question-room");
      canvas.style.removeProperty("--question-lane-width");
    };
  }, [row, overlay, width]);
  return null;
}
