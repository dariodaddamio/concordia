import { useGT } from "gt-react";
import { MinusIcon, PlusIcon } from "lucide-react";
import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";

import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";

import { Button } from "../ui/button";

const MAX_ZOOM = 16;
// A press that moves further than this pans the picture instead of marking a spot.
const PRESS_SLOP = 5;

export interface PictureSize {
  readonly width: number;
  readonly height: number;
}

/** Zoom is relative to the size that fits the stage; `null` follows the stage. */
export type StageZoom = number | null;

/**
 * Shows a picture of a known size as large as the stage allows. Wheel with Ctrl, a pinch, the
 * buttons and + - 0 zoom; dragging pans. A press without a drag reports its spot as fractions,
 * and Enter or Space reports the middle of what is shown.
 */
export function ReviewZoomStage({
  size,
  zoom,
  onZoom,
  onPress,
  controls,
  label,
  children,
}: {
  readonly size: PictureSize | null;
  readonly zoom: StageZoom;
  readonly onZoom: (zoom: StageZoom) => void;
  readonly onPress?: ((spot: { readonly x: number; readonly y: number }) => void) | undefined;
  readonly controls?: ReactNode;
  readonly label: string;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const viewportRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState<PictureSize | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const press = useRef<{
    x: number;
    y: number;
    left: number;
    top: number;
    moved: boolean;
  } | null>(null);
  const pinch = useRef<{ distance: number; zoom: number } | null>(null);

  // Small pictures stay at their own size; the zoom buttons go further.
  const fit = size && stage ? Math.min(1, stage.width / size.width, stage.height / size.height) : 1;
  const scale = fit * (zoom ?? 1);
  const maxZoom = Math.max(1, Math.min(MAX_ZOOM, 4 / fit));
  const box: CSSProperties = size
    ? { width: size.width * scale, height: size.height * scale }
    : { visibility: "hidden" };

  const changeZoom = (next: number, point?: { readonly x: number; readonly y: number }) => {
    const viewport = viewportRef.current;
    const element = boxRef.current;
    if (!viewport || !element) return;
    const clamped = Math.min(maxZoom, Math.max(1, next));
    const bounds = viewport.getBoundingClientRect();
    const x = point?.x ?? bounds.left + bounds.width / 2;
    const y = point?.y ?? bounds.top + bounds.height / 2;
    const before = element.getBoundingClientRect();
    const spot = { x: (x - before.left) / before.width, y: (y - before.top) / before.height };
    // The new size must be laid out before scrolling can keep the spot under the pointer.
    flushSync(() => onZoom(clamped === 1 ? null : clamped));
    const after = element.getBoundingClientRect();
    viewport.scrollLeft += after.left + spot.x * after.width - x;
    viewport.scrollTop += after.top + spot.y * after.height - y;
  };

  const attachViewport = (viewport: HTMLDivElement) => {
    viewportRef.current = viewport;
    const measure = () => {
      const style = getComputedStyle(viewport);
      const width =
        viewport.offsetWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const height =
        viewport.offsetHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
      setStage((current) =>
        current?.width === width && current.height === height ? current : { width, height },
      );
    };
    const stopObserving = observeResize(viewport, measure);
    // React's wheel listener is passive and cannot stop the browser's own page zoom.
    const wheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.deltaY === 0) return;
      event.preventDefault();
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : 1);
      changeZoom((zoom ?? 1) * Math.exp(-delta * 0.01), { x: event.clientX, y: event.clientY });
    };
    viewport.addEventListener("wheel", wheel, { passive: false });
    return () => {
      stopObserving();
      viewport.removeEventListener("wheel", wheel);
      viewportRef.current = null;
    };
  };

  const pressAt = (clientX: number, clientY: number) => {
    const bounds = boxRef.current?.getBoundingClientRect();
    if (!onPress || !bounds) return;
    const x = (clientX - bounds.left) / bounds.width;
    const y = (clientY - bounds.top) / bounds.height;
    if (x >= 0 && x <= 1 && y >= 0 && y <= 1) onPress({ x, y });
  };

  const endPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
    pinch.current = null;
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div
        ref={attachViewport}
        role="region"
        aria-label={label}
        data-review-stage
        tabIndex={0}
        className={cn(
          "grid min-h-0 flex-1 touch-pan-x touch-pan-y place-items-center overflow-auto overscroll-contain scrollbar-gutter-both p-3 outline-none select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          onPress ? "cursor-crosshair" : zoom !== null && "cursor-grab",
        )}
        onKeyDown={(event) => {
          if (event.ctrlKey || event.metaKey || event.altKey) return;
          if (zoom !== null && event.key.startsWith("Arrow")) {
            // The browser scrolls the picture; the window would show the next item.
            event.stopPropagation();
            return;
          }
          const step = zoom ?? 1;
          if (event.key === "+" || event.key === "=") changeZoom(step * 1.5);
          else if (event.key === "-") changeZoom(step / 1.5);
          else if (event.key === "0") changeZoom(1);
          else if (
            (event.key === "Enter" || event.key === " ") &&
            event.target === event.currentTarget &&
            onPress &&
            size
          ) {
            const bounds = event.currentTarget.getBoundingClientRect();
            pressAt(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
          } else return;
          event.preventDefault();
          event.stopPropagation();
        }}
        onPointerDown={(event) => {
          if (event.pointerType === "mouse" && event.button !== 0) return;
          pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
          const viewport = event.currentTarget;
          if (pointers.current.size === 2) {
            const [first, second] = [...pointers.current.values()];
            press.current = null;
            pinch.current = {
              distance: Math.hypot(first!.x - second!.x, first!.y - second!.y),
              zoom: zoom ?? 1,
            };
            return;
          }
          press.current = {
            x: event.clientX,
            y: event.clientY,
            left: viewport.scrollLeft,
            top: viewport.scrollTop,
            moved: false,
          };
        }}
        onPointerMove={(event) => {
          if (!pointers.current.has(event.pointerId)) return;
          pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
          if (pinch.current && pointers.current.size === 2) {
            const [first, second] = [...pointers.current.values()];
            const distance = Math.hypot(first!.x - second!.x, first!.y - second!.y);
            changeZoom((pinch.current.zoom * distance) / Math.max(1, pinch.current.distance), {
              x: (first!.x + second!.x) / 2,
              y: (first!.y + second!.y) / 2,
            });
            return;
          }
          const start = press.current;
          if (!start) return;
          const dx = event.clientX - start.x;
          const dy = event.clientY - start.y;
          if (!start.moved && Math.hypot(dx, dy) <= PRESS_SLOP) return;
          start.moved = true;
          // Touch pans through the browser's own scrolling.
          if (event.pointerType !== "mouse") return;
          event.currentTarget.scrollLeft = start.left - dx;
          event.currentTarget.scrollTop = start.top - dy;
        }}
        onPointerUp={endPointer}
        // Not on pointer up: a tap's mouse events follow it and would take the focus back.
        onClick={(event) => {
          const start = press.current;
          press.current = null;
          if (start && !start.moved) pressAt(event.clientX, event.clientY);
        }}
        onPointerCancel={(event) => {
          press.current = null;
          endPointer(event);
        }}
        onPointerLeave={(event) => {
          if (event.pointerType === "mouse") {
            press.current = null;
            endPointer(event);
          }
        }}
      >
        <div ref={boxRef} className="relative shrink-0" style={box}>
          {children}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-1 px-3 py-1.5">
        {onPress && size ? (
          <p className="text-xs text-muted-foreground">
            <span className="pointer-coarse:hidden">{gt`Click a spot to comment on it`}</span>
            <span className="hidden pointer-coarse:inline">{gt`Tap a spot to comment on it`}</span>
          </p>
        ) : null}
        {controls}
        {size ? (
          <div className="flex items-center gap-1">
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={gt`Zoom out`}
              aria-keyshortcuts="-"
              disabled={zoom === null}
              onClick={() => changeZoom((zoom ?? 1) / 1.5)}
            >
              <MinusIcon />
            </Button>
            <Button
              size="sm"
              variant="ghost-muted"
              aria-label={zoom === null ? gt`Show at full size` : gt`Fit to the window`}
              onClick={() => changeZoom(zoom === null && fit < 1 ? 1 / fit : 1)}
            >
              <span className="min-w-9 text-center tabular-nums">
                {zoom === null && fit < 1 ? gt`Fit` : `${Math.round(scale * 100)}%`}
              </span>
            </Button>
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={gt`Zoom in`}
              aria-keyshortcuts="+"
              disabled={(zoom ?? 1) >= maxZoom}
              onClick={() => changeZoom((zoom ?? 1) * 1.5)}
            >
              <PlusIcon />
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
