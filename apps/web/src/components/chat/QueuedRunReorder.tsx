import {
  type Collision,
  type CollisionDetection,
  DndContext,
  type DragEndEvent,
  DragOverlay,
  type DragStartEvent,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { SortableContext, type SortingStrategy, useSortable } from "@dnd-kit/sortable";
import { CSS as DndCss, getEventCoordinates } from "@dnd-kit/utilities";
import type { RunId } from "@concordia/contracts";
import { T, useGT } from "gt-react";
import {
  ArrowDownIcon,
  ArrowDownToLineIcon,
  ArrowUpIcon,
  ArrowUpToLineIcon,
  GripVerticalIcon,
} from "lucide-react";
import {
  type ComponentProps,
  createContext,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  use,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { createPortal, flushSync } from "react-dom";

import { cn } from "~/lib/utils";
import { useStableCallback } from "../../hooks/useStableCallback";
import { Menu, MenuItem, MenuPopup } from "../ui/menu";
import { usePortalContainer } from "../ui/portal-container";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { holdQueueOrder, moveQueuedRun, queueDropIndex } from "./queuedRunOrder.logic";
import { revealQueuedRun, startQueueDragScroll } from "./queuedRunScroll";
import { QueuedRunPointerSensor, QueuedRunTouchSensor } from "./queuedRunSensors";

// The list's gap-3.
const ROW_GAP = 12;
const ROW_TRANSITION = { duration: 160, easing: "ease-out" };
const neverAnimateLayout = () => false;
const AUTO_SCROLL_OFF = { enabled: false, layoutShiftCompensation: false };
const MODIFIERS = [restrictToVerticalAxis];
const SILENT = {
  onDragStart: () => undefined,
  onDragOver: () => undefined,
  onDragEnd: () => undefined,
  onDragCancel: () => undefined,
};

// Heights only: text streaming in above the queue moves the measured positions mid-drag.
const queueStrategy: SortingStrategy = ({ rects, activeIndex, overIndex, index }) => {
  const size = rects[activeIndex]?.height;
  if (size === undefined) return null;
  let y = 0;
  if (index === activeIndex) {
    const step = Math.sign(overIndex - activeIndex);
    for (let passed = activeIndex; passed !== overIndex;) {
      passed += step;
      y += step * ((rects[passed]?.height ?? 0) + ROW_GAP);
    }
  } else if (index > activeIndex && index <= overIndex) {
    y = -(size + ROW_GAP);
  } else if (index < activeIndex && index >= overIndex) {
    y = size + ROW_GAP;
  }
  return { x: 0, y, scaleX: 1, scaleY: 1 };
};

type Grab =
  | { readonly by: "pointer"; readonly runId: RunId; readonly startY: number }
  | { readonly by: "keyboard"; readonly runId: RunId; readonly order: ReadonlyArray<RunId> | null };

type QueueMove = NonNullable<ReturnType<typeof moveQueuedRun<RunId>>>;

interface QueueReorder {
  readonly grab: Grab | null;
  readonly movable: ReadonlySet<RunId>;
  readonly instructionsId: string;
  readonly openMenu: (runId: RunId, anchor: HTMLElement) => void;
  readonly onHandleKeyDown: (runId: RunId, event: KeyboardEvent<HTMLElement>) => void;
  readonly onHandleBlur: (runId: RunId) => void;
}

const QueueReorderContext = createContext<QueueReorder | null>(null);
const SortableHandleContext = createContext<Pick<
  ReturnType<typeof useSortable>,
  "listeners" | "setActivatorNodeRef"
> | null>(null);

/**
 * Lets queued messages move. `children` gets the order to show, which differs from `order` while
 * a keyboard move is under way.
 */
export function QueuedRunReorder({
  listRef,
  order,
  movable,
  onMove,
  onGrabChange,
  renderDragged,
  children,
}: {
  readonly listRef: RefObject<HTMLElement | null>;
  readonly order: ReadonlyArray<RunId>;
  readonly movable: ReadonlySet<RunId>;
  readonly onMove: (runId: RunId, move: QueueMove) => void;
  readonly onGrabChange: (change: "grabbed" | "moved" | "returned") => void;
  readonly renderDragged: (runId: RunId) => ReactNode;
  readonly children: (order: ReadonlyArray<RunId>) => ReactNode;
}) {
  const gt = useGT();
  const portalContainer = usePortalContainer();
  const instructionsId = useId();
  const [grab, setGrab] = useState<Grab | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [menu, setMenu] = useState<{ runId: RunId; anchor: HTMLElement } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const sensorRef = useRef<{ readonly cancel: () => void } | null>(null);
  const draggedRef = useRef<HTMLDivElement>(null);
  const belowPointerRef = useRef(0);
  const steppingRef = useRef(false);

  const shown = grab?.by === "keyboard" ? holdQueueOrder(order, grab.order) : order;
  const total = shown.length;

  const applyMove = (runId: RunId, move: QueueMove) => {
    onMove(runId, move);
    const position = move.order.indexOf(runId) + 1;
    setAnnouncement(gt`Moved to position ${{ position }} of ${{ total }}.`);
  };
  const endGrab = (runId: RunId, move: QueueMove | null) => {
    sensorRef.current = null;
    setGrab(null);
    onGrabChange(move === null ? "returned" : "moved");
    if (move !== null) return applyMove(runId, move);
    const position = order.indexOf(runId) + 1;
    setAnnouncement(
      movable.has(runId)
        ? gt`Not moved. Still at position ${{ position }} of ${{ total }}.`
        : gt`This message can no longer be moved.`,
    );
  };

  const attachSensor = useStableCallback((sensor: { readonly cancel: () => void }) => {
    sensorRef.current = sensor;
  });
  const detachSensor = useStableCallback(() => {
    sensorRef.current = null;
  });
  const sensors = useSensors(
    useSensor(QueuedRunPointerSensor, {
      distance: 4,
      commitReleasePosition: true,
      onAttach: attachSensor,
      onFinish: detachSensor,
    }),
    useSensor(QueuedRunTouchSensor, {
      activationConstraint: { delay: 220, tolerance: 8 },
      onAttach: attachSensor,
    }),
  );
  // Rows are measured as they stand now: dnd-kit's own rects go stale when text streams in above.
  const detectPlace = useStableCallback<Parameters<CollisionDetection>, Collision[]>(
    ({ active, droppableContainers, pointerCoordinates }) => {
      const rows = shown.flatMap((id) => {
        const node = droppableContainers.find((container) => container.id === id)?.node.current;
        return node ? [{ id, box: node.getBoundingClientRect() }] : [];
      });
      const from = rows.findIndex((row) => row.id === active.id);
      if (from === -1 || pointerCoordinates === null) return [];
      const bottom = pointerCoordinates.y + belowPointerRef.current;
      const height = draggedRef.current?.offsetHeight ?? rows[from]!.box.height;
      const to = queueDropIndex(
        rows.map((row) => row.box),
        from,
        { top: bottom - height, bottom },
      );
      return [{ id: rows[to]!.id }];
    },
  );

  const onDragStart = ({ active, activatorEvent }: DragStartEvent) => {
    const runId = active.id as RunId;
    const startY = getEventCoordinates(activatorEvent)?.y ?? 0;
    const row = queuedRunElement(listRef.current, runId);
    belowPointerRef.current = row ? row.getBoundingClientRect().bottom - startY : 0;
    setMenuOpen(false);
    setGrab({ by: "pointer", runId, startY });
    onGrabChange("grabbed");
    const position = order.indexOf(runId) + 1;
    setAnnouncement(gt`Picked up. Position ${{ position }} of ${{ total }}.`);
  };
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const runId = active.id as RunId;
    const to = over === null ? -1 : order.indexOf(over.id as RunId);
    endGrab(runId, to === -1 || !movable.has(runId) ? null : moveQueuedRun(order, runId, to));
  };

  const pointerStartY = grab?.by === "pointer" ? grab.startY : null;
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- drives the timeline's scroll position from the pointer, and claims Escape, for as long as a drag lasts
  useEffect(() => {
    if (pointerStartY === null || listRef.current === null) return;
    const stopScroll = startQueueDragScroll(listRef.current, pointerStartY);
    const doc = listRef.current.ownerDocument;
    // The touch sensor cancels on Escape without claiming it, so the chat would also stop its turn.
    const claimEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") event.preventDefault();
    };
    doc.addEventListener("keydown", claimEscape, true);
    return () => {
      stopScroll();
      doc.removeEventListener("keydown", claimEscape, true);
    };
  }, [listRef, pointerStartY]);

  const releaseLost = useStableCallback((runId: RunId) => {
    if (grab?.by === "pointer" && sensorRef.current) sensorRef.current.cancel();
    else endGrab(runId, null);
  });
  const lostRunId = grab !== null && !movable.has(grab.runId) ? grab.runId : null;
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- detaches the drag sensor's document listeners when the server takes the held message out of the queue
  useEffect(() => {
    if (lostRunId !== null) releaseLost(lostRunId);
  }, [lostRunId, releaseLost]);
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- detaches the drag sensor's document listeners on unmount
  useEffect(() => () => sensorRef.current?.cancel(), []);

  const stepTo = (runId: RunId, toIndex: number, handle: HTMLElement) => {
    const move = moveQueuedRun(shown, runId, toIndex);
    if (move === null) return;
    // Moving the row in the document blurs its handle.
    steppingRef.current = true;
    flushSync(() => {
      setGrab({ by: "keyboard", runId, order: move.order });
      const position = move.order.indexOf(runId) + 1;
      setAnnouncement(gt`Position ${{ position }} of ${{ total }}.`);
    });
    handle.focus({ preventScroll: true });
    steppingRef.current = false;
    const row = queuedRunElement(listRef.current, runId);
    if (listRef.current && row) revealQueuedRun(listRef.current, row);
  };
  const onHandleKeyDown = (runId: RunId, event: KeyboardEvent<HTMLElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const activates = event.key === " " || event.key === "Enter";
    const index = shown.indexOf(runId);
    if (grab === null) {
      if (!activates) return;
      event.preventDefault();
      if (event.repeat) return;
      // No order until the first step, so changes from elsewhere are not taken for a move.
      setGrab({ by: "keyboard", runId, order: null });
      onGrabChange("grabbed");
      setAnnouncement(gt`Picked up. Position ${{ position: index + 1 }} of ${{ total }}.`);
      return;
    }
    if (grab.by !== "keyboard" || grab.runId !== runId) return;
    const target = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: total - 1 }[event.key];
    if (target !== undefined) {
      event.preventDefault();
      stepTo(runId, target, event.currentTarget);
    } else if (activates) {
      event.preventDefault();
      if (event.repeat) return;
      const moved = shown.some((id, at) => id !== order[at]);
      endGrab(runId, moved ? { order: shown, beforeRunId: shown[index + 1] ?? null } : null);
    } else if (event.key === "Escape") {
      event.preventDefault();
      endGrab(runId, null);
    }
  };
  const onHandleBlur = (runId: RunId) => {
    if (steppingRef.current || grab?.by !== "keyboard" || grab.runId !== runId) return;
    endGrab(runId, null);
  };
  const openMenu = (runId: RunId, anchor: HTMLElement) => {
    if (grab !== null) return;
    setMenu({ runId, anchor });
    setMenuOpen(true);
  };

  const menuIndex = menu === null ? -1 : order.indexOf(menu.runId);
  const menuMove = (toIndex: number) => ({
    disabled: menuIndex === -1 || toIndex < 0 || toIndex >= total || toIndex === menuIndex,
    onClick: () => {
      if (menu === null || !movable.has(menu.runId)) return;
      const move = moveQueuedRun(order, menu.runId, toIndex);
      if (move) applyMove(menu.runId, move);
    },
  });

  return (
    <QueueReorderContext
      value={{ grab, movable, instructionsId, openMenu, onHandleKeyDown, onHandleBlur }}
    >
      <span id={instructionsId} hidden>
        <T>
          Press Space or Enter to pick up this message. Move it with the arrow keys, or with Home
          and End to the top or bottom. Press Space or Enter to drop it, or Escape to cancel.
        </T>
      </span>
      <span className="sr-only" aria-live="assertive" data-queue-move-announcement>
        {announcement}
      </span>
      <DndContext
        sensors={sensors}
        autoScroll={AUTO_SCROLL_OFF}
        collisionDetection={detectPlace}
        modifiers={MODIFIERS}
        accessibility={{ announcements: SILENT }}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDragCancel={({ active }) => endGrab(active.id as RunId, null)}
      >
        <SortableContext items={[...shown]} strategy={queueStrategy}>
          {children(shown)}
        </SortableContext>
        {/* The timeline positions its footer with a transform, which would offset a fixed overlay. */}
        {createPortal(
          <DragOverlay dropAnimation={null} zIndex={100} className="cursor-grabbing">
            {grab?.by === "pointer" ? (
              <div
                ref={draggedRef}
                inert
                className="absolute inset-x-0 bottom-0 flex flex-col items-end gap-1"
              >
                {renderDragged(grab.runId)}
              </div>
            ) : null}
          </DragOverlay>,
          portalContainer ?? document.body,
        )}
      </DndContext>
      <Menu open={menuOpen} onOpenChange={setMenuOpen}>
        <MenuPopup anchor={menu?.anchor} align="end" finalFocus={() => menu?.anchor ?? null}>
          <MenuItem {...menuMove(0)}>
            <ArrowUpToLineIcon />
            <T>Move to top</T>
          </MenuItem>
          <MenuItem {...menuMove(menuIndex - 1)}>
            <ArrowUpIcon />
            <T>Move up</T>
          </MenuItem>
          <MenuItem {...menuMove(menuIndex + 1)}>
            <ArrowDownIcon />
            <T>Move down</T>
          </MenuItem>
          <MenuItem {...menuMove(total - 1)}>
            <ArrowDownToLineIcon />
            <T>Move to bottom</T>
          </MenuItem>
        </MenuPopup>
      </Menu>
    </QueueReorderContext>
  );
}

function queuedRunElement(list: HTMLElement | null, runId: RunId) {
  return list?.querySelector<HTMLElement>(`[data-queued-run="${CSS.escape(runId)}"]`) ?? null;
}

export function QueuedRunRow({
  rowId,
  className,
  children,
  ...props
}: ComponentProps<"li"> & { readonly rowId: string }) {
  const reorder = use(QueueReorderContext);
  const { listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({
      id: rowId,
      disabled: reorder?.movable.has(rowId as RunId) !== true,
      animateLayoutChanges: neverAnimateLayout,
      transition: ROW_TRANSITION,
    });
  const held = reorder?.grab?.by === "keyboard" && reorder.grab.runId === rowId;
  return (
    // The row itself never moves, so its box is always the place it started from.
    <li ref={setNodeRef} data-queued-run={rowId} className={className} {...props}>
      <div
        style={{ transform: DndCss.Translate.toString(transform), transition }}
        className="relative w-full motion-reduce:transition-none!"
      >
        {isDragging || held ? (
          <div
            aria-hidden
            data-queued-run-place
            className="absolute -inset-x-1 -inset-y-1 rounded-2xl bg-primary/10 ring-1 ring-primary/60 ring-inset"
          />
        ) : null}
        <div className={cn("relative flex flex-col items-end gap-1", isDragging && "opacity-30")}>
          <SortableHandleContext value={{ listeners, setActivatorNodeRef }}>
            {children}
          </SortableHandleContext>
        </div>
      </div>
    </li>
  );
}

const HANDLE_CLASS =
  "relative flex size-7 shrink-0 touch-manipulation select-none items-center justify-center rounded-md text-muted-foreground outline-none [-webkit-touch-callout:none] sm:size-6";

/** Drag it, press it for the menu, or pick it up from the keyboard. */
export function QueuedRunHandle({
  runId,
  position,
  total,
}: {
  readonly runId: RunId;
  readonly position: number;
  readonly total: number;
}) {
  const gt = useGT();
  const reorder = use(QueueReorderContext);
  const sortable = use(SortableHandleContext);
  const icon = <GripVerticalIcon className="size-4 sm:size-3.5" />;
  if (reorder === null || sortable === null)
    return (
      <span data-queued-run-grip className={cn(HANDLE_CLASS, "bg-accent text-foreground")}>
        {icon}
      </span>
    );
  const { listeners, setActivatorNodeRef } = sortable;
  const held = reorder.grab?.by === "keyboard" && reorder.grab.runId === runId;
  return (
    <SharedTooltipTrigger
      label={gt`Drag to reorder, or click for more`}
      disabled={reorder.grab !== null}
      render={
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...listeners}
          aria-label={gt`Move queued message ${{ position }} of ${{ total }}`}
          aria-describedby={reorder.instructionsId}
          aria-pressed={held}
          className={cn(
            HANDLE_CLASS,
            "cursor-grab hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:cursor-grabbing pointer-coarse:after:absolute pointer-coarse:after:size-full pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11",
            held && "bg-accent text-foreground",
          )}
          onKeyDown={(event) => reorder.onHandleKeyDown(runId, event)}
          onKeyUp={(event) => {
            if (event.key === " ") event.preventDefault();
          }}
          onBlur={() => reorder.onHandleBlur(runId)}
          onClick={(event) => reorder.openMenu(runId, event.currentTarget)}
          onContextMenu={(event) => {
            event.preventDefault();
            reorder.openMenu(runId, event.currentTarget);
          }}
        />
      }
    >
      {icon}
    </SharedTooltipTrigger>
  );
}
