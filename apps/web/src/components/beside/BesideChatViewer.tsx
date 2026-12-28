import {
  AuthPreviewOperateScope,
  type BesideChatFile,
  type BesideChatItem,
  type BesideChatShow,
  type ScopedThreadRef,
} from "@concordia/contracts";
import { isBesideChatFile } from "@concordia/shared/besideChat";
import { useGT, useMessages } from "gt-react";
import {
  ChevronRightIcon,
  ExternalLinkIcon,
  LayoutGridIcon,
  FullscreenIcon,
  Minimize2Icon,
  SquareSplitHorizontalIcon,
} from "lucide-react";
import { type KeyboardEvent, type ReactNode, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

import { useAssetUrls } from "~/assets/assetUrls";
import { usePreviewAvailable } from "~/browser/previewRuntime";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { useNoAppPinch, usePinchZoom } from "~/lib/usePinchZoom";
import { cn } from "~/lib/utils";
import {
  rightPanelHostRef,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "~/rightPanelStore";
import { useEnvironmentScope } from "~/state/session";
import { textDirection } from "~/textDirection";

import { AttachmentFilePreview } from "../files/AttachmentFilePreview";
import type { AttachPreviewFile } from "../media/mediaContent";
import { PictureSetDialog } from "../media/PictureSetDialog";
import {
  FILE_SURFACE_SUBHEADER_CLASS,
  FileSurfaceAction,
  SurfaceZoomControls,
} from "../files/fileSurfaceChrome";
import { WebPage } from "../review/ReviewPieces";
import { Button } from "../ui/button";
import { PortalContainerContext, usePortalContainer } from "../ui/portal-container";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { besideGroup, besideItemAfter, besideItemLabel } from "./besideChat.logic";
import { BesideItemIcon } from "./BesideChatIcon";
import { PictureGroup } from "./PictureGroup";
import { useBesideChatActions } from "./useBesideChatActions";
import { useSeenOnScreen } from "./useSeenOnScreen";

const MIN_SCALE = 0.25;
const MAX_SCALE = 4;

export interface BesideChatView {
  readonly itemId: string;
  readonly grid: boolean;
}

/** What an agent showed: one item large with the others in a strip under it, or all in a grid. */
export function BesideChatViewer({
  threadRef,
  show,
  view,
  onView,
  onAttachFile,
  covered = false,
  className,
  headerAction,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly show: BesideChatShow;
  readonly view: BesideChatView;
  readonly onView: (view: BesideChatView) => void;
  readonly onAttachFile?: AttachPreviewFile | undefined;
  /** Something lies over the viewer, so nothing in it is in front of the user. */
  readonly covered?: boolean;
  readonly className?: string;
  readonly headerAction?: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const [zoomSlot, setZoomSlot] = useState<HTMLElement | null>(null);
  const [actionsSlot, setActionsSlot] = useState<HTMLElement | null>(null);
  const portalContainer = usePortalContainer();
  const fullscreen = useFullscreen(root);
  useNoAppPinch(root);
  const thumbnails = useThumbnails(threadRef, show);

  const index = Math.max(
    0,
    show.items.findIndex((item) => item.id === view.itemId),
  );
  const item = show.items[index]!;
  const several = show.items.length > 1;
  // A click on a picture of a group shows it alone. Arrow keys go on one by one, until an item is
  // picked again.
  const [aloneId, setAloneId] = useState<string | null>(null);
  const group = aloneId === item.id ? [] : besideGroup(show, item);
  const [over, setOver] = useState(false);
  const pictures = show.items.filter(isPicture);
  const [expandedFrom, setExpandedFrom] = useState<string | null>(null);
  const together = new Set(group.map((entry) => entry.id));
  const label = besideItemLabel(item, m);
  const position = index + 1;
  const hasBrowser = useHasBrowserTab(threadRef);
  useSeenOnScreen({
    threadRef,
    show,
    root,
    grid: view.grid,
    // A small icon stands for a page or note in the grid, and a button for a page with its own tab.
    items: covered
      ? []
      : view.grid
        ? show.items.filter(hasThumbnail)
        : (group.length > 0 ? group : [item]).filter(
            (entry) => entry.kind !== "web" || !hasBrowser,
          ),
  });
  const count = show.items.length;

  const select = (itemId: string) => onView({ itemId, grid: view.grid });
  const { openPage } = useBesideChatActions();
  /** A click picks an item, and brings a web page to the front in its browser tab. */
  const pick = (itemId: string) => {
    setAloneId(null);
    onView({ itemId, grid: false });
    const picked = show.items.find((entry) => entry.id === itemId);
    if (hasBrowser && picked?.kind === "web") void openPage(threadRef, show, picked.url, "user");
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || !several) return;
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const target = event.target as HTMLElement;
    // Keys from a dialog reach here through React; players and fields use the arrows themselves.
    if (!event.currentTarget.contains(target)) return;
    if (target.closest('input, textarea, select, video, audio, [contenteditable="true"]')) return;
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl" ? -1 : 1;
    const columns = view.grid ? gridColumns(event.currentTarget) : 0;
    const step =
      event.key === "ArrowRight"
        ? rtl
        : event.key === "ArrowLeft"
          ? -rtl
          : event.key === "ArrowDown"
            ? columns
            : event.key === "ArrowUp"
              ? -columns
              : 0;
    if (step === 0) return;
    if (Math.abs(step) > 1 && show.items[index + step] === undefined) return;
    event.preventDefault();
    let next = besideItemAfter(show, item.id, step);
    while (!view.grid && together.has(next) && next !== item.id) {
      next = besideItemAfter(show, next, step);
    }
    setAloneId(aloneId === item.id ? next : null);
    select(next);
    const follow = target.closest("[data-beside-item]") !== null;
    const focused = follow
      ? event.currentTarget.querySelector<HTMLElement>(`[data-beside-item="${CSS.escape(next)}"]`)
      : event.currentTarget;
    focused?.focus({ preventScroll: true });
  };

  return (
    // While the viewer has the screen, a dialog mounted outside it would open unseen.
    <PortalContainerContext value={fullscreen && root ? root : portalContainer}>
      <div
        ref={setRoot}
        data-beside-chat={show.id}
        // A click on a picture keeps the arrow keys here instead of leaving nothing focused.
        tabIndex={-1}
        className={cn(
          "@container/beside flex min-h-0 flex-1 flex-col overflow-hidden bg-background outline-none",
          className,
        )}
        onKeyDown={onKeyDown}
      >
        <div className={FILE_SURFACE_SUBHEADER_CLASS} data-surface-subheader>
          <div className="flex min-w-0 flex-1 items-center text-xs">
            {several && !view.grid ? (
              <>
                <span
                  className="min-w-0 shrink truncate px-0.5 text-muted-foreground"
                  dir={textDirection(show.title)}
                >
                  {show.title}
                </span>
                <ChevronRightIcon
                  aria-hidden
                  className="mx-1 size-3.5 shrink-0 text-muted-foreground/60 rtl:rotate-180"
                />
                <span className="shrink-0 px-0.5 font-medium text-foreground tabular-nums">
                  {gt`${{ position }} of ${{ count }}`}
                </span>
              </>
            ) : (
              <span
                className="min-w-0 truncate px-0.5 font-medium text-foreground"
                dir={textDirection(show.title)}
              >
                {show.title}
              </span>
            )}
          </div>
          {/* A phone has no room for zoom; full screen and the picture viewer enlarge there. */}
          <div ref={setZoomSlot} className="hidden @sm/beside:contents" />
          <div ref={setActionsSlot} className="contents" />
          {headerAction}
          {group.length === 2 && !view.grid ? (
            <FileSurfaceAction
              label={gt`One over the other`}
              pressed={over}
              onPress={() => setOver(!over)}
            >
              <SquareSplitHorizontalIcon className="size-3.5" />
            </FileSurfaceAction>
          ) : null}
          {several ? (
            <FileSurfaceAction
              label={gt`Show as grid`}
              pressed={view.grid}
              onPress={() => onView({ itemId: item.id, grid: !view.grid })}
            >
              <LayoutGridIcon className="size-3.5" />
            </FileSurfaceAction>
          ) : null}
          <FileSurfaceAction
            label={fullscreen ? gt`Exit full screen` : gt`Open full screen`}
            onPress={() =>
              void (fullscreen ? root?.ownerDocument.exitFullscreen() : root?.requestFullscreen())
            }
          >
            {fullscreen ? (
              <Minimize2Icon className="size-3.5" />
            ) : (
              <FullscreenIcon className="size-3.5" />
            )}
          </FileSurfaceAction>
        </div>
        {view.grid ? (
          <ItemGrid show={show} selected={item.id} thumbnails={thumbnails} onOpen={pick} />
        ) : (
          <>
            <div
              role={several ? "tabpanel" : "group"}
              aria-label={label}
              className="flex min-h-0 flex-1 flex-col"
            >
              {group.length > 0 ? (
                <PictureGroup
                  // Other pictures, or new versions of these, start at their own size again.
                  key={group.map(itemFileKey).join()}
                  items={group}
                  urls={thumbnails}
                  over={over}
                  zoomSlot={zoomSlot}
                  onOpen={(itemId) => {
                    setAloneId(itemId);
                    onView({ itemId, grid: false });
                    // The clicked picture leaves the page with the group, and focus with it.
                    root?.focus({ preventScroll: true });
                  }}
                />
              ) : isBesideChatFile(item) ? (
                <LargeFile
                  // A new version of an item has a new file, and starts at its own size again.
                  key={itemFileKey(item)}
                  threadRef={threadRef}
                  item={item}
                  zoomSlot={zoomSlot}
                  actionsSlot={actionsSlot}
                  onAttachFile={onAttachFile}
                  onExpandPicture={
                    item.kind === "image" && pictures.length > 1
                      ? () => setExpandedFrom(item.id)
                      : undefined
                  }
                />
              ) : (
                <LargeWebPage
                  key={item.url}
                  threadRef={threadRef}
                  url={item.url}
                  title={label}
                  onOpenTab={hasBrowser ? () => pick(item.id) : undefined}
                />
              )}
            </div>
            {item.caption !== undefined && group.length === 0 ? (
              <p
                className="max-h-24 shrink-0 overflow-y-auto border-t border-border/60 px-3 py-2 text-xs text-muted-foreground wrap-anywhere"
                dir={textDirection(item.caption)}
              >
                {item.caption}
              </p>
            ) : null}
            {several ? (
              <Filmstrip
                show={show}
                selected={item.id}
                together={together}
                thumbnails={thumbnails}
                onSelect={pick}
              />
            ) : null}
          </>
        )}
        {expandedFrom === null ? null : (
          <PictureSetDialog
            environmentId={threadRef.environmentId}
            openedAt={expandedFrom}
            pictures={pictures.map((entry) => ({
              key: entry.id,
              name: besideItemLabel(entry, m),
              mimeType: entry.mimeType,
              resource: attachmentResource(entry),
              src: thumbnails.get(entry.id),
            }))}
            // The tab goes along, so it stands at the last picture and each one counts as seen.
            onShow={(itemId) => {
              setAloneId(itemId);
              onView({ itemId, grid: false });
            }}
            onClose={(itemId) => {
              setExpandedFrom(null);
              // The clicked picture left the tab when the user went on, and focus with it.
              if (itemId !== expandedFrom) {
                queueMicrotask(() => root?.focus({ preventScroll: true }));
              }
            }}
          />
        )}
      </div>
    </PortalContainerContext>
  );
}

function useHasBrowserTab({ environmentId }: ScopedThreadRef): boolean {
  const available = usePreviewAvailable(environmentId);
  return useEnvironmentScope(environmentId, AuthPreviewOperateScope) && available;
}

function useFullscreen(root: HTMLElement | null): boolean {
  const doc = useOwnerWindow().document;
  return useSyncExternalStore(
    (onChange) => {
      doc.addEventListener("fullscreenchange", onChange);
      return () => doc.removeEventListener("fullscreenchange", onChange);
    },
    () => root !== null && doc.fullscreenElement === root,
  );
}

const gridColumns = (root: HTMLElement) => {
  const grid = root.querySelector("[data-beside-grid]");
  return grid === null ? 0 : getComputedStyle(grid).gridTemplateColumns.split(" ").length;
};

const isPicture = (item: BesideChatItem): item is BesideChatFile => item.kind === "image";

const hasThumbnail = (item: BesideChatItem): item is BesideChatFile =>
  item.kind === "image" || item.kind === "video";

const itemFileKey = (item: BesideChatItem) =>
  isBesideChatFile(item) ? `${item.id}:${item.attachmentId}` : item.id;

const attachmentResource = (item: BesideChatFile) => ({
  _tag: "attachment" as const,
  attachmentId: item.attachmentId,
  fileName: item.name,
  mimeType: item.mimeType,
  disposition: "inline" as const,
});

function useThumbnails(
  threadRef: ScopedThreadRef,
  show: BesideChatShow,
): ReadonlyMap<string, string> {
  const items = show.items.length > 1 ? show.items.filter(hasThumbnail) : [];
  const urls = useAssetUrls(threadRef.environmentId, items.map(attachmentResource));
  return new Map(items.flatMap((item, index) => (urls[index] ? [[item.id, urls[index]]] : [])));
}

function LargeFile({
  threadRef,
  item,
  zoomSlot,
  actionsSlot,
  onAttachFile,
  onExpandPicture,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly item: BesideChatFile;
  readonly zoomSlot: HTMLElement | null;
  readonly actionsSlot: HTMLElement | null;
  readonly onAttachFile: AttachPreviewFile | undefined;
  readonly onExpandPicture: (() => void) | undefined;
}) {
  const [scale, setScale] = useState(1);
  const change = (factor: number) =>
    setScale((current) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, current * factor)));
  const zooms = item.kind === "page" || item.kind === "diagram";
  const ref = useRef<HTMLDivElement>(null);
  const holdMiddle = usePinchZoom(ref, { scale, enabled: zooms, onPinch: change });
  const press = (next: () => void) => () => {
    holdMiddle();
    next();
  };
  return (
    <div ref={ref} className="flex min-h-0 flex-1 flex-col">
      {zooms && zoomSlot
        ? createPortal(
            <SurfaceZoomControls
              scale={scale}
              fitted={false}
              canZoomOut={scale > MIN_SCALE}
              canZoomIn={scale < MAX_SCALE}
              onZoomOut={press(() => change(1 / 1.25))}
              onZoomIn={press(() => change(1.25))}
              onReset={press(() => setScale(1))}
            />,
            zoomSlot,
          )
        : null}
      <AttachmentFilePreview
        name={item.name}
        mimeType={item.mimeType}
        sizeBytes={0}
        asset={{ environmentId: threadRef.environmentId, attachmentId: item.attachmentId }}
        htmlRender={item.kind === "page"}
        showNoteSections={item.kind === "note"}
        loadInlineMedia={false}
        threadRef={threadRef}
        onAttachFile={onAttachFile}
        onExpandPicture={onExpandPicture}
        actionsTarget={actionsSlot}
        zoom={{ scale, pictureControls: zoomSlot, onPagePinch: change }}
      />
    </div>
  );
}

function LargeWebPage({
  threadRef,
  url,
  title,
  onOpenTab,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly url: string;
  readonly title: string;
  /** Absent where there is no browser tab, so a frame has to do. */
  readonly onOpenTab: (() => void) | undefined;
}) {
  const gt = useGT();
  const { openAddress } = useBesideChatActions();
  if (onOpenTab !== undefined) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="max-w-full truncate text-sm text-foreground" dir={textDirection(title)}>
          {title}
        </p>
        <p className="max-w-full truncate text-xs text-muted-foreground" dir="ltr">
          {url}
        </p>
        <Button size="sm" variant="outline" onClick={onOpenTab}>
          <ExternalLinkIcon aria-hidden />
          {gt`Open in browser`}
        </Button>
      </div>
    );
  }
  return (
    <WebPage
      threadRef={threadRef}
      url={url}
      title={title}
      onOpen={(address) => void openAddress(threadRef, address)}
    />
  );
}

function Thumbnail({
  item,
  url,
  large = false,
}: {
  readonly item: BesideChatItem;
  readonly url: string | undefined;
  readonly large?: boolean;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (url === undefined || url === failedUrl) {
    return (
      <BesideItemIcon
        item={item}
        aria-hidden
        className={cn("text-muted-foreground", large ? "size-8" : "size-4")}
        strokeWidth={large ? 1.5 : 2}
      />
    );
  }
  return item.kind === "video" ? (
    // The time makes the browser paint a frame without playing.
    <video
      aria-hidden
      muted
      playsInline
      preload="metadata"
      tabIndex={-1}
      src={`${url}#t=0.1`}
      className="pointer-events-none size-full object-contain"
      onError={() => setFailedUrl(url)}
    />
  ) : (
    <img
      src={url}
      alt=""
      draggable={false}
      loading="lazy"
      className="size-full object-contain"
      onError={() => setFailedUrl(url)}
    />
  );
}

/** Scrolls only the strip or grid: `scrollIntoView` would also move the panels around it. */
function revealSelected(element: HTMLElement | null) {
  const list = element?.closest<HTMLElement>("[data-beside-scroll]");
  if (!element || !list) return;
  const box = element.getBoundingClientRect();
  const frame = list.getBoundingClientRect();
  const past = (start: number, end: number, from: number, to: number) =>
    start < from ? start - from : end > to ? end - to : 0;
  list.scrollBy({
    left: past(box.left - 8, box.right + 8, frame.left, frame.right),
    top: past(box.top - 8, box.bottom + 8, frame.top, frame.bottom),
  });
}

function Filmstrip({
  show,
  selected,
  together,
  thumbnails,
  onSelect,
}: {
  readonly show: BesideChatShow;
  readonly selected: string;
  /** The items on screen with the selected one. */
  readonly together: ReadonlySet<string>;
  readonly thumbnails: ReadonlyMap<string, string>;
  readonly onSelect: (itemId: string) => void;
}) {
  const m = useMessages();
  return (
    <div
      role="tablist"
      aria-label={show.title}
      data-beside-scroll
      className="flex shrink-0 gap-1.5 overflow-x-auto border-t border-border/60 p-2"
    >
      {show.items.map((item) => {
        const active = item.id === selected;
        const label = besideItemLabel(item, m);
        return (
          <SharedTooltipTrigger
            key={item.id}
            label={label}
            render={
              <button
                ref={active ? revealSelected : undefined}
                type="button"
                role="tab"
                aria-selected={active}
                aria-label={label}
                tabIndex={active ? 0 : -1}
                data-beside-item={item.id}
                data-workspace-focus-default={active ? "" : undefined}
                onClick={() => onSelect(item.id)}
                className={cn(
                  "flex h-12 w-16 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-md border bg-card p-1 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  active || together.has(item.id)
                    ? "border-primary"
                    : "border-border/70 hover:bg-accent",
                )}
              />
            }
          >
            <Thumbnail item={item} url={thumbnails.get(item.id)} />
          </SharedTooltipTrigger>
        );
      })}
    </div>
  );
}

function ItemGrid({
  show,
  selected,
  thumbnails,
  onOpen,
}: {
  readonly show: BesideChatShow;
  readonly selected: string;
  readonly thumbnails: ReadonlyMap<string, string>;
  readonly onOpen: (itemId: string) => void;
}) {
  const m = useMessages();
  return (
    <div data-beside-scroll className="min-h-0 flex-1 overflow-y-auto p-3">
      <ul
        data-beside-grid
        aria-label={show.title}
        className="grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-2"
      >
        {show.items.map((item) => {
          const active = item.id === selected;
          const label = besideItemLabel(item, m);
          return (
            <li key={item.id} className="min-w-0">
              <button
                ref={active ? revealSelected : undefined}
                type="button"
                aria-current={active}
                tabIndex={active ? 0 : -1}
                data-beside-item={item.id}
                data-workspace-focus-default={active ? "" : undefined}
                onClick={() => onOpen(item.id)}
                className={cn(
                  "flex w-full cursor-pointer flex-col overflow-hidden rounded-md border bg-card text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  active ? "border-primary" : "border-border/70 hover:bg-accent",
                )}
              >
                <span className="flex h-24 w-full items-center justify-center p-3">
                  <Thumbnail item={item} url={thumbnails.get(item.id)} large />
                </span>
                <span
                  className="w-full truncate border-t border-border/60 px-2 py-1.5 text-xs text-muted-foreground"
                  dir={textDirection(label)}
                >
                  {label}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** The viewer inside the chat, for phones, which have no room beside it. */
export function BesideChatInline({
  threadRef,
  show,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly show: BesideChatShow;
}) {
  const panelOpen = useRightPanelStore(
    (state) => selectThreadRightPanelState(state.byThreadKey, rightPanelHostRef(threadRef)).isOpen,
  );
  const [view, setView] = useState<BesideChatView>({
    itemId: show.items[0]!.id,
    grid: show.layout === "grid",
  });
  return (
    <BesideChatViewer
      threadRef={threadRef}
      show={show}
      view={view}
      onView={setView}
      covered={panelOpen}
      className={cn(
        "rounded-lg border border-border/70",
        view.grid ? "max-h-[70dvh]" : "h-[min(60dvh,26rem)]",
      )}
    />
  );
}
