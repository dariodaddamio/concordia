import { type RefObject, useEffect, useEffectEvent, useLayoutEffect, useRef } from "react";

/** How much one ctrl wheel event of a pinch zooms. */
export const pinchFactor = (deltaY: number) => Math.exp(-Math.max(-25, Math.min(25, deltaY)) / 100);

/** A place in the content, as a share of the element there, and where it has to stay on screen. */
interface Anchor {
  readonly element: Element;
  readonly x: number;
  readonly y: number;
  readonly clientX: number;
  readonly clientY: number;
  /** Where the element was after the last zoom; anywhere else, the user has scrolled since. */
  left: number;
  top: number;
}

function anchorAt(element: Element, clientX: number, clientY: number): Anchor | null {
  const { left, top, width, height } = element.getBoundingClientRect();
  if (width === 0 || height === 0) return null;
  const [x, y] = [(clientX - left) / width, (clientY - top) / height];
  return { element, x, y, clientX, clientY, left, top };
}

/** Whether the place measured at the start of a pinch still counts, so rounding does not add up. */
function stillHolds(anchor: Anchor | null, clientX: number, clientY: number): boolean {
  if (!anchor?.element.isConnected) return false;
  const { left, top } = anchor.element.getBoundingClientRect();
  return (
    anchor.clientX === clientX &&
    anchor.clientY === clientY &&
    anchor.left === left &&
    anchor.top === top
  );
}

/** Scrolls whatever can scroll between the place and `node` until the place is back. */
function holdPlace(node: HTMLElement, anchor: Anchor) {
  const { element } = anchor;
  for (let at: Element | null = element; at !== null; at = at.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(at).overflowY)) {
      const box = element.getBoundingClientRect();
      at.scrollLeft += box.left + anchor.x * box.width - anchor.clientX;
      at.scrollTop += box.top + anchor.y * box.height - anchor.clientY;
    }
    if (at === node) break;
  }
  const { left, top } = element.getBoundingClientRect();
  anchor.left = left;
  anchor.top = top;
}

function listenForPinch(
  node: HTMLElement,
  onPinch: (event: MouseEvent, factor: number) => void,
): () => void {
  let gestureScale = 1;
  const onWheel = (event: WheelEvent) => {
    if (!event.ctrlKey) return;
    event.preventDefault();
    onPinch(event, pinchFactor(event.deltaY));
  };
  const onGesture = (event: Event) => {
    event.preventDefault();
    const next = (event as Event & { scale?: number }).scale;
    if (typeof next !== "number" || !Number.isFinite(next) || next <= 0) return;
    if (event.type === "gesturechange") onPinch(event as MouseEvent, next / gestureScale);
    gestureScale = next;
  };
  node.addEventListener("wheel", onWheel, { passive: false });
  node.addEventListener("gesturestart", onGesture, { passive: false });
  node.addEventListener("gesturechange", onGesture, { passive: false });
  return () => {
    node.removeEventListener("wheel", onWheel);
    node.removeEventListener("gesturestart", onGesture);
    node.removeEventListener("gesturechange", onGesture);
  };
}

/** Keeps a pinch over `node` from zooming the whole app, where nothing in it zooms by itself. */
export function useNoAppPinch(node: HTMLElement | null) {
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- only a native listener that is not passive can stop the browser's zoom
  useEffect(() => (node === null ? undefined : listenForPinch(node, () => undefined)), [node]);
}

/**
 * Zooms what is in `ref` with a trackpad, around the place under the pointer. A pinch arrives as a
 * ctrl wheel (Chromium, Electron) or as gesture events with a cumulative scale (Safari). Without
 * this the browser zooms the whole app. Returns what a zoom button calls before it changes the
 * scale, so that the middle stays.
 */
export function usePinchZoom(
  ref: RefObject<HTMLElement | null>,
  {
    scale,
    enabled,
    onPinch,
  }: {
    readonly scale: number;
    readonly enabled: boolean;
    /** Several can come before a render, so each has to scale the pending zoom. */
    readonly onPinch: (factor: number) => void;
  },
): () => void {
  const anchor = useRef<Anchor | null>(null);
  const shownScale = useRef(scale);
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- scrolls the content after it changed size, before paint, so the held place stays
  useLayoutEffect(() => {
    if (shownScale.current === scale) return;
    shownScale.current = scale;
    if (ref.current && anchor.current?.element.isConnected) holdPlace(ref.current, anchor.current);
  }, [ref, scale]);
  const pinch = useEffectEvent((event: MouseEvent, factor: number) => {
    const { clientX, clientY } = event;
    if (!stillHolds(anchor.current, clientX, clientY)) {
      anchor.current = anchorAt(event.target as Element, clientX, clientY);
    }
    onPinch(factor);
  });
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- React wheel listeners are passive and React has no gesture events, so only native listeners can stop a pinch from zooming the page
  useEffect(() => {
    const node = ref.current;
    if (!enabled || !node) return;
    return listenForPinch(node, (event, factor) => pinch(event, factor));
  }, [ref, enabled]);
  return () => {
    const node = ref.current;
    if (!node) return;
    const box = node.getBoundingClientRect();
    const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
    const middle = node.ownerDocument.elementFromPoint(x, y);
    anchor.current = middle && node.contains(middle) ? anchorAt(middle, x, y) : null;
  };
}
