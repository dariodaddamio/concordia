import type { BesideChatItem } from "@concordia/contracts";
import { isBesideChatFile } from "@concordia/shared/besideChat";
import { useGT, useMessages } from "gt-react";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { observeResize } from "~/lib/observeResize";
import { usePinchZoom } from "~/lib/usePinchZoom";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";

import { SurfaceZoomControls } from "../files/fileSurfaceChrome";
import { AttachmentImage } from "../media/AttachmentImage";
import { besideItemLabel, bestColumns, overlaidSize } from "./besideChat.logic";

const GROUP_SPACE = { gap: 12, label: 24 };
const DEFAULT_RATIO = 1.6;
const MAX_SCALE = 8;

/**
 * Pictures that belong together, in the arrangement that shows them largest in the panel. Two can
 * also lie one over the other, with a line to drag between them.
 */
export function PictureGroup({
  items,
  urls,
  over,
  zoomSlot,
  onOpen,
}: {
  readonly items: ReadonlyArray<BesideChatItem>;
  readonly urls: ReadonlyMap<string, string>;
  readonly over: boolean;
  readonly zoomSlot: HTMLElement | null;
  readonly onOpen: (itemId: string) => void;
}) {
  const m = useMessages();
  const areaRef = useRef<HTMLDivElement>(null);
  const [area, setArea] = useState({ width: 0, height: 0 });
  const [ratios, setRatios] = useState<Readonly<Record<string, number>>>({});
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- the arrangement follows the panel's real size
  useEffect(() => {
    const element = areaRef.current;
    if (element === null) return;
    return observeResize([element], () => {
      const style = getComputedStyle(element);
      setArea({
        width: element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
        height:
          element.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom),
      });
    });
  }, []);
  const [scale, setScale] = useState(1);
  const change = (factor: number) =>
    setScale((current) => Math.min(MAX_SCALE, Math.max(1, current * factor)));
  const holdMiddle = usePinchZoom(areaRef, { scale, enabled: true, onPinch: change });
  const press = (next: () => void) => () => {
    holdMiddle();
    next();
  };
  const ratioOf = (item: BesideChatItem) => ratios[item.id] ?? DEFAULT_RATIO;
  const picture = (item: BesideChatItem, className: string) => {
    const url = urls.get(item.id);
    return url !== undefined && isBesideChatFile(item) ? (
      <AttachmentImage
        src={url}
        alt=""
        name={item.name}
        mimeType={item.mimeType}
        draggable={false}
        className={className}
        onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => {
          if (naturalWidth === 0 || naturalHeight === 0) return;
          setRatios((current) => ({ ...current, [item.id]: naturalWidth / naturalHeight }));
        }}
      />
    ) : null;
  };
  const columns = bestColumns(items.map(ratioOf), area, GROUP_SPACE);
  const rows = Math.ceil(items.length / columns);
  const [first, second] = items;
  return (
    <div ref={areaRef} className="min-h-0 flex-1 overflow-hidden p-3">
      {zoomSlot
        ? createPortal(
            <SurfaceZoomControls
              scale={scale}
              fitted={false}
              canZoomOut={scale > 1}
              canZoomIn={scale < MAX_SCALE}
              onZoomOut={press(() => change(1 / 1.25))}
              onZoomIn={press(() => change(1.25))}
              onReset={press(() => setScale(1))}
            />,
            zoomSlot,
          )
        : null}
      {/* Scrolls inside the measured area, so its scrollbars never change the arrangement. */}
      <div className="size-full overflow-auto">
        {/* Laid out for the size it has at 100%, so zooming never rearranges it. */}
        <div style={{ zoom: scale, width: `${scale * 100}%`, height: `${scale * 100}%` }}>
          {over && items.length === 2 && first && second ? (
            <OverlaidPair
              labels={[besideItemLabel(first, m), besideItemLabel(second, m)]}
              size={overlaidSize([ratioOf(first), ratioOf(second)], area, GROUP_SPACE.label)}
            >
              {[first, second].map((item) => picture(item, "block w-full"))}
            </OverlaidPair>
          ) : (
            <ul
              className="grid h-full gap-3"
              style={{
                gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
                gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`,
              }}
            >
              {items.map((item) => {
                const label = besideItemLabel(item, m);
                return (
                  <li key={item.id} className="flex min-h-0 min-w-0 flex-col">
                    <GroupLabel label={label} />
                    <button
                      type="button"
                      aria-label={label}
                      onClick={() => onOpen(item.id)}
                      className="flex min-h-0 flex-1 cursor-zoom-in items-start justify-start rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                    >
                      {picture(item, "max-h-full max-w-full rounded-md object-contain")}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

function GroupLabel({ label, className }: { readonly label: string; readonly className?: string }) {
  return (
    <span
      className={cn(
        "h-6 min-w-0 shrink-0 truncate text-xs font-medium text-muted-foreground",
        className,
      )}
      dir={textDirection(label)}
    >
      {label}
    </span>
  );
}

/** The first picture lies left of the line in every language, so the frame stays left to right. */
function OverlaidPair({
  labels: [firstLabel, secondLabel],
  size,
  children: [first, second],
}: {
  readonly labels: readonly [string, string];
  readonly size: { readonly width: number; readonly height: number };
  readonly children: ReadonlyArray<React.ReactNode>;
}) {
  const gt = useGT();
  const [split, setSplit] = useState(50);
  const layer = "pointer-events-none absolute inset-0";
  const clip = (value: string): CSSProperties => ({ clipPath: `inset(${value})` });
  return (
    <div dir="ltr" style={{ width: size.width }}>
      <div className="flex justify-between gap-3">
        <GroupLabel label={firstLabel} />
        <GroupLabel label={secondLabel} />
      </div>
      <div className="relative overflow-hidden rounded-md" style={{ height: size.height }}>
        <div className={layer} style={clip(`0 0 0 ${split}%`)}>
          {second}
        </div>
        <div className={layer} style={clip(`0 ${100 - split}% 0 0`)}>
          {first}
        </div>
        <div
          aria-hidden
          className="pointer-events-none absolute inset-y-0 w-1 -translate-x-1/2 border-x border-white bg-primary"
          style={{ left: `${split}%` }}
        />
        <input
          type="range"
          min={0}
          max={100}
          step={0.5}
          value={split}
          aria-label={gt`Move the line between before and after`}
          // The whole picture is the track; a thumb without width keeps the line under the pointer.
          className="peer absolute inset-0 size-full cursor-ew-resize touch-pan-y appearance-none opacity-0 [&::-moz-range-thumb]:w-0 [&::-moz-range-thumb]:border-0 [&::-webkit-slider-thumb]:w-px [&::-webkit-slider-thumb]:appearance-none"
          onChange={(event) => setSplit(event.target.valueAsNumber)}
        />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 rounded-md peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-inset"
        />
      </div>
    </div>
  );
}
