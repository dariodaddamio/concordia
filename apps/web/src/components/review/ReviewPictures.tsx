import type {
  AssetResource,
  ReviewPicture,
  ReviewPiece,
  ScopedThreadRef,
} from "@concordia/contracts";
import { useGT } from "gt-react";
import { Columns2Icon, ImageOffIcon, SquareSplitHorizontalIcon } from "lucide-react";
import { type CSSProperties, type ReactNode, useState } from "react";

import { useAssetUrlState, useShownImageAssetUrlState } from "~/assets/assetUrls";
import { cn } from "~/lib/utils";

import { AttachmentImage } from "../media/AttachmentImage";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import type { ReviewPinDraft } from "./reviewDrafts";
import { type PictureSize, ReviewZoomStage, type StageZoom } from "./ReviewZoomStage";

export interface ReviewPins {
  readonly pins: ReadonlyArray<ReviewPinDraft>;
  readonly selected: string | null;
  readonly onSelect: (id: string) => void;
  /** Absent once the item was sent. */
  readonly onAdd?: ((pin: Omit<ReviewPinDraft, "id" | "comment">) => void) | undefined;
}

type Side = "before" | "after";

export function pictureName(picture: ReviewPicture): string {
  return "path" in picture ? (picture.path.split(/[\\/]/).at(-1) ?? picture.path) : "";
}

export const pictureResource = (
  threadId: ScopedThreadRef["threadId"],
  picture: ReviewPicture,
): AssetResource =>
  "path" in picture
    ? { _tag: "media-file", threadId, path: picture.path }
    : { _tag: "attachment", attachmentId: picture.attachmentId };

function usePictureSource(threadRef: ScopedThreadRef, picture: ReviewPicture) {
  const resource = pictureResource(threadRef.threadId, picture);
  const state = useAssetUrlState(threadRef.environmentId, resource);
  const shown = useShownImageAssetUrlState(threadRef.environmentId, resource, state);
  const [loaded, setLoaded] = useState<{ src: string; size: PictureSize | null } | null>(null);
  const src = shown._tag === "Success" ? shown.url : null;
  const current = loaded?.src === src ? loaded : null;
  const failed = shown._tag === "Failure" || (current !== null && current.size === null);
  return {
    src,
    failed,
    size: current?.size ?? null,
    name: pictureName(picture),
    mimeType: "mimeType" in picture ? picture.mimeType : undefined,
    onLoad: (size: PictureSize) => src !== null && setLoaded({ src, size }),
    onError: () => src !== null && setLoaded({ src, size: null }),
  };
}
type PictureSource = ReturnType<typeof usePictureSource>;

function PictureUnavailable({ picture }: { readonly picture: ReviewPicture }) {
  const gt = useGT();
  return (
    <div
      role="alert"
      className="flex min-h-40 flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground"
    >
      <ImageOffIcon aria-hidden className="size-6" />
      <p className="text-foreground">{gt`This picture could not be loaded.`}</p>
      <p>{gt`The file may have been moved or deleted. You can still answer this item.`}</p>
      {"path" in picture ? (
        <p className="max-w-full font-mono text-xs wrap-anywhere" dir="ltr">
          {picture.path}
        </p>
      ) : null}
    </div>
  );
}

function PictureLayer({
  source,
  alt,
  className,
  style,
}: {
  readonly source: PictureSource;
  readonly alt: string;
  readonly className?: string;
  readonly style?: CSSProperties;
}) {
  return source.src === null ? null : (
    <AttachmentImage
      name={source.name}
      mimeType={source.mimeType}
      src={source.src}
      alt={alt}
      draggable={false}
      className={cn("block max-w-none rounded-sm", className)}
      style={style}
      onLoad={(event) => {
        const { naturalWidth, naturalHeight } = event.currentTarget;
        // An SVG without a size reports none, and still scales without loss.
        source.onLoad({ width: naturalWidth || 1200, height: naturalHeight || 800 });
      }}
      onError={source.onError}
    />
  );
}

function PinMarks({
  pins,
  numbers,
  selected,
  onSelect,
}: {
  readonly pins: ReadonlyArray<ReviewPinDraft>;
  readonly numbers: ReadonlyMap<string, number>;
  readonly selected: string | null;
  readonly onSelect: (id: string) => void;
}) {
  const gt = useGT();
  return pins.map((pin) => {
    const number = numbers.get(pin.id) ?? 0;
    return (
      <button
        key={pin.id}
        type="button"
        data-review-pin={number}
        aria-pressed={selected === pin.id}
        aria-label={gt`Pinned comment ${{ number }}`}
        className={cn(
          "absolute z-10 flex size-6 -translate-x-1/2 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border-2 border-white bg-primary text-xs font-semibold text-primary-foreground shadow-md outline-none pointer-coarse:after:absolute pointer-coarse:after:size-11 focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-inset",
          selected === pin.id && "ring-3 ring-primary/40",
        )}
        style={{ left: `${pin.x * 100}%`, top: `${pin.y * 100}%` }}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          onSelect(pin.id);
        }}
      >
        {number}
      </button>
    );
  });
}

function StageLoading() {
  return (
    <div className="absolute inset-0 grid place-items-center">
      <Spinner />
    </div>
  );
}

function OnePicture({
  threadRef,
  picture,
  piece,
  side,
  alt,
  pins,
  zoom,
  onZoom,
  controls,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly picture: ReviewPicture;
  readonly piece: number;
  readonly side?: Side;
  readonly alt: string;
  readonly pins: ReviewPins;
  readonly zoom: StageZoom;
  readonly onZoom: (zoom: StageZoom) => void;
  readonly controls?: ReactNode;
}) {
  const source = usePictureSource(threadRef, picture);
  if (source.failed) return <PictureUnavailable picture={picture} />;
  const { onAdd } = pins;
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      {source.size === null ? <StageLoading /> : null}
      <ReviewZoomStage
        size={source.size}
        zoom={zoom}
        onZoom={onZoom}
        label={alt}
        controls={controls}
        onPress={onAdd ? (spot) => onAdd({ piece, ...(side ? { side } : {}), ...spot }) : undefined}
      >
        <PictureLayer source={source} alt={alt} className="size-full" />
        <PinMarks
          pins={pins.pins.filter((pin) => pin.piece === piece && pin.side === side)}
          numbers={pinNumbers(pins.pins)}
          selected={pins.selected}
          onSelect={pins.onSelect}
        />
      </ReviewZoomStage>
    </div>
  );
}

function pinNumbers(pins: ReadonlyArray<ReviewPinDraft>): ReadonlyMap<string, number> {
  return new Map(pins.map((pin, index) => [pin.id, index + 1]));
}

export function ReviewPictureStage({
  threadRef,
  piece,
  index,
  title,
  pins,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly piece: Extract<ReviewPiece, { _tag: "picture" }>;
  readonly index: number;
  readonly title: string;
  readonly pins: ReviewPins;
}) {
  const [zoom, setZoom] = useState<StageZoom>(null);
  return (
    <OnePicture
      threadRef={threadRef}
      picture={piece.picture}
      piece={index}
      alt={piece.caption ?? title}
      pins={pins}
      zoom={zoom}
      onZoom={setZoom}
    />
  );
}

export type CompareMode = "side" | "over";

export function ReviewCompareStage({
  threadRef,
  piece,
  index,
  pins,
  mode,
  onMode,
  narrow,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly piece: Extract<ReviewPiece, { _tag: "compare" }>;
  readonly index: number;
  readonly pins: ReviewPins;
  readonly mode: CompareMode;
  readonly onMode: (mode: CompareMode) => void;
  /** Two pictures next to each other are too small on a phone, so they stack. */
  readonly narrow: boolean;
}) {
  const gt = useGT();
  // One zoom for both, so the same part stays comparable.
  const [zoom, setZoom] = useState<StageZoom>(null);
  const modes = (
    <ToggleGroup
      value={[mode]}
      onValueChange={(value) => {
        const next = value[0];
        if (next === "side" || next === "over") {
          setZoom(null);
          onMode(next);
        }
      }}
      aria-label={gt`How to compare`}
    >
      <ToggleGroupItem value="side">
        <Columns2Icon aria-hidden />
        {gt`Side by side`}
      </ToggleGroupItem>
      <ToggleGroupItem value="over">
        <SquareSplitHorizontalIcon aria-hidden />
        {gt`One over the other`}
      </ToggleGroupItem>
    </ToggleGroup>
  );
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex shrink-0 justify-center px-3 pt-2">{modes}</div>
      {mode === "side" ? (
        <div className={cn("flex min-h-0 flex-1", narrow && "flex-col")}>
          {(["before", "after"] as const).map((side) => (
            <div key={side} className="flex min-h-0 min-w-0 flex-1 flex-col">
              <p className="shrink-0 px-3 pt-1 text-center text-xs font-medium text-muted-foreground">
                {side === "before" ? gt`Before` : gt`After`}
              </p>
              <OnePicture
                threadRef={threadRef}
                picture={piece[side]}
                piece={index}
                side={side}
                alt={side === "before" ? gt`Before` : gt`After`}
                pins={pins}
                zoom={zoom}
                onZoom={setZoom}
              />
            </div>
          ))}
        </div>
      ) : (
        <OverlaidPictures
          threadRef={threadRef}
          piece={piece}
          index={index}
          pins={pins}
          zoom={zoom}
          onZoom={setZoom}
        />
      )}
    </div>
  );
}

function OverlaidPictures({
  threadRef,
  piece,
  index,
  pins,
  zoom,
  onZoom,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly piece: Extract<ReviewPiece, { _tag: "compare" }>;
  readonly index: number;
  readonly pins: ReviewPins;
  readonly zoom: StageZoom;
  readonly onZoom: (zoom: StageZoom) => void;
}) {
  const gt = useGT();
  const [split, setSplit] = useState(50);
  const before = usePictureSource(threadRef, piece.before);
  const after = usePictureSource(threadRef, piece.after);
  if (before.failed) return <PictureUnavailable picture={piece.before} />;
  if (after.failed) return <PictureUnavailable picture={piece.after} />;
  // Both get the same width, so a taller picture ends lower instead of being squeezed.
  const width = Math.max(before.size?.width ?? 0, after.size?.width ?? 0);
  const heightOf = (size: PictureSize) => (size.height * width) / size.width;
  const size =
    before.size && after.size
      ? { width, height: Math.max(heightOf(before.size), heightOf(after.size)) }
      : null;
  const shareOf = (picture: PictureSize | null) =>
    size && picture ? heightOf(picture) / size.height : 1;
  const layers = [
    { side: "after", source: after, clip: `inset(0 0 0 ${split}%)` },
    { side: "before", source: before, clip: `inset(0 ${100 - split}% 0 0)` },
  ] as const;
  const { onAdd } = pins;
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      {size === null ? <StageLoading /> : null}
      <ReviewZoomStage
        size={size}
        zoom={zoom}
        onZoom={onZoom}
        label={gt`Before and after, one over the other`}
        onPress={
          onAdd
            ? (spot) => {
                const side: Side = spot.x * 100 < split ? "before" : "after";
                const y = spot.y / shareOf(side === "before" ? before.size : after.size);
                if (y <= 1) onAdd({ piece: index, side, x: spot.x, y });
              }
            : undefined
        }
        controls={
          <div className="flex items-center gap-1">
            <Button size="sm" variant="ghost-muted" onClick={() => setSplit(100)}>
              {gt`Before`}
            </Button>
            <input
              type="range"
              min={0}
              max={100}
              value={split}
              aria-label={gt`Move the line between before and after`}
              className="h-6 w-20 cursor-pointer accent-primary sm:w-32"
              onChange={(event) => setSplit(event.target.valueAsNumber)}
            />
            <Button size="sm" variant="ghost-muted" onClick={() => setSplit(0)}>
              {gt`After`}
            </Button>
          </div>
        }
      >
        {layers.map(({ side, source, clip }) => (
          <div
            key={side}
            className="absolute inset-x-0 top-0"
            style={{ height: `${shareOf(source.size) * 100}%`, clipPath: clip }}
          >
            <PictureLayer
              source={source}
              alt={side === "before" ? gt`Before` : gt`After`}
              className="size-full"
            />
            <PinMarks
              pins={pins.pins.filter((pin) => pin.piece === index && pin.side === side)}
              numbers={pinNumbers(pins.pins)}
              selected={pins.selected}
              onSelect={pins.onSelect}
            />
          </div>
        ))}
        <div
          aria-hidden
          className="absolute inset-y-0 z-10 w-1 -translate-x-1/2 border-x border-white bg-primary"
          style={{ left: `${split}%` }}
        />
      </ReviewZoomStage>
    </div>
  );
}
