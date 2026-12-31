import { useLayoutEffect } from "react";

import { usePreviewPanelInlineSize } from "../../hooks/usePreviewPanelInlineSize";
import { useStableCallback } from "../../hooks/useStableCallback";
import { observeResize } from "../../lib/observeResize";

/**
 * Keeps an open question where it is while its context comes and goes in the panel: the card is as
 * wide as the panel leaves it, also while the panel is closed.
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
    const apply = () =>
      overlay.style.setProperty("--question-lane-width", `${row.clientWidth - width}px`);
    apply();
    overlay.toggleAttribute("data-question-room", true);
    const stopObserving = observeResize(row, apply);
    return () => {
      stopObserving();
      overlay.removeAttribute("data-question-room");
      overlay.style.removeProperty("--question-lane-width");
    };
  }, [row, overlay, width]);
  return null;
}
