import { getScrollableAncestors } from "@dnd-kit/core";

import { queueScrollSpeed, type VerticalSpan } from "./queuedRunOrder.logic";
import { timelineViewportOf } from "./timelineViewport";

const VIEW_MARGIN = 12;
// Clears the scroll-to-end button above the composer.
const REVEAL_MARGIN = 32;

/** The part of the timeline a reader sees: the composer lies over its lower end. */
function readQueueView(list: HTMLElement): { scroller: HTMLElement; view: VerticalSpan } | null {
  const scroller = getScrollableAncestors(list)[0] as HTMLElement | undefined;
  if (!scroller) return null;
  const box = scroller.getBoundingClientRect();
  let composer: Element | null = null;
  for (let node = scroller.parentElement; node && !composer; node = node.parentElement) {
    composer = node.querySelector('[data-chat-composer-overlay="true"]');
  }
  const bottom = Math.min(box.bottom, composer?.getBoundingClientRect().top ?? box.bottom);
  return { scroller, view: { top: box.top + VIEW_MARGIN, bottom: bottom - VIEW_MARGIN } };
}

/** Without this a chat that follows its live end scrolls straight back down. */
export function holdTimelineForQueue(list: HTMLElement | null) {
  const scroller = list ? (getScrollableAncestors(list)[0] as HTMLElement | undefined) : undefined;
  if (scroller) timelineViewportOf(scroller)?.navigate({ releasesFollow: true });
}

/** Keeps a row's lower end in view, where its handle is. */
export function revealQueuedRun(list: HTMLElement, row: HTMLElement) {
  const target = readQueueView(list);
  if (!target) return;
  const { scroller, view } = target;
  const box = row.getBoundingClientRect();
  const below = box.bottom + REVEAL_MARGIN - view.bottom;
  const above = Math.min(box.top - view.top, 0);
  const delta = below > 0 ? below : Math.max(above, below);
  if (delta === 0) return;
  if (delta < 0) holdTimelineForQueue(list);
  scroller.scrollTop += delta;
}

/** Scrolls the timeline while the pointer rests near an edge, until the returned stop runs. */
export function startQueueDragScroll(list: HTMLElement, startY: number): () => void {
  const doc = list.ownerDocument;
  const view = doc.defaultView ?? window;
  let pointerY = startY;
  let direction = 0;
  let last = view.performance.now();
  const track = (event: PointerEvent | TouchEvent) => {
    const point = "touches" in event ? event.touches[0] : event;
    if (point) pointerY = point.clientY;
  };
  const step = (now: number) => {
    frame = view.requestAnimationFrame(step);
    const elapsed = Math.min(50, now - last);
    last = now;
    const target = readQueueView(list);
    if (!target) return;
    const speed = queueScrollSpeed({
      pointerY,
      startY,
      view: target.view,
      list: list.getBoundingClientRect(),
    });
    if (speed < 0 && direction >= 0) holdTimelineForQueue(list);
    direction = Math.sign(speed);
    if (speed !== 0) target.scroller.scrollBy({ top: speed * elapsed, behavior: "instant" });
  };
  let frame = view.requestAnimationFrame(step);
  doc.addEventListener("pointermove", track, { capture: true, passive: true });
  doc.addEventListener("touchmove", track, { capture: true, passive: true });
  return () => {
    view.cancelAnimationFrame(frame);
    doc.removeEventListener("pointermove", track, { capture: true });
    doc.removeEventListener("touchmove", track, { capture: true });
  };
}
