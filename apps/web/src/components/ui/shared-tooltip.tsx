import {
  cloneElement,
  isValidElement,
  createContext,
  use,
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type FocusEvent,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";

import { cn } from "~/lib/utils";
import {
  trackSafePolygon,
  type SafePolygonLeaveEvent,
  type SafePolygonSide,
} from "~/lib/safePolygon";

import {
  Tooltip,
  TooltipPopup,
  TooltipTrigger,
  type TooltipVariant,
  useTooltipHoldPositionOnExit,
  useTooltipScrollTracker,
} from "./tooltip";

// Base UI's tooltip timing: open after a rest, reopen at once right after another closed.
const OPEN_DELAY_MS = 600;
const REOPEN_WINDOW_MS = 400;
// Time to travel from the trigger into a hoverable popup.
const CLOSE_GRACE_MS = 100;

interface SharedTooltipContent {
  readonly render: () => ReactNode;
  /** Comparable key that changes whenever `render()` output changes while open. */
  readonly contentKey?: unknown;
  readonly side?: "top" | "bottom" | "left" | "right";
  readonly align?: "start" | "center" | "end";
  readonly sideOffset?: number;
  readonly collisionAvoidance?: ComponentProps<typeof TooltipPopup>["collisionAvoidance"];
  readonly holdPositionOnExit?: boolean;
  readonly variant?: TooltipVariant;
  readonly className?: string;
}

interface SharedTooltipState extends SharedTooltipContent {
  readonly anchor: HTMLElement;
  readonly positionAnchor: ReturnType<typeof createPositionAnchor> | undefined;
  readonly open: boolean;
  /** Jump to the new anchor instead of sliding there from the previous one. */
  readonly instant: boolean;
}

interface HoveredTrigger {
  readonly content: SharedTooltipContent;
  readonly onHover: () => void;
}

interface SafePolygonGuard {
  readonly anchor: HTMLElement;
  pending: HTMLElement | null;
  stop: () => void;
}

interface SharedTooltipApi {
  hover(anchor: HTMLElement, content: SharedTooltipContent, onHover: () => void): void;
  leave(anchor: HTMLElement, event: SafePolygonLeaveEvent): void;
  show(anchor: HTMLElement, content: SharedTooltipContent, immediate: boolean): void;
  refresh(anchor: HTMLElement, content: SharedTooltipContent): void;
  hide(anchor: HTMLElement): void;
  blur(anchor: HTMLElement, next: EventTarget | null): void;
  /** A press closes it at once, as Base UI's closeOnClick does. */
  dismiss(anchor: HTMLElement): void;
  /** Scrolling closes it, unless the popup has the focus. */
  dismissUnfocused(anchor: HTMLElement): void;
  /** An unmounting trigger drops its own pending open and closes the popup only if it is its. */
  release(anchor: HTMLElement): void;
  holdOpen(): void;
  /** Tab moves from the trigger to the popup's action, which is elsewhere in the document. */
  enterPopup(from: HTMLElement): boolean;
  /** Gives focus back to where Tab came from. False when there is no such place. */
  leavePopup(): boolean;
  stopSafePolygon(): void;
}

function resolvePopupSide(popup: HTMLElement, fallback: SafePolygonSide): SafePolygonSide {
  const side = popup.dataset.side;
  if (side === "top" || side === "bottom" || side === "left" || side === "right") {
    return side;
  }
  return fallback;
}

function setAriaDescribedBy(element: HTMLElement, id: string, present: boolean) {
  const tokens = (element.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
  const next = present
    ? tokens.includes(id)
      ? tokens
      : [...tokens, id]
    : tokens.filter((token) => token !== id);
  if (next.length > 0) element.setAttribute("aria-describedby", next.join(" "));
  else element.removeAttribute("aria-describedby");
}

// Sliding between unlike tooltips (a row's side card and its button's label) sweeps the popup across
// the row under the pointer, stealing its hover; only like tooltips, as in a toolbar, glide.
function isLikePlacement(a: SharedTooltipContent, b: SharedTooltipContent) {
  return a.side === b.side && a.align === b.align && a.variant === b.variant;
}

function createPositionAnchor(anchor: HTMLElement) {
  let rect: DOMRect | undefined;
  let frozen = false;
  return {
    contextElement: anchor,
    getBoundingClientRect() {
      if (!frozen || !rect) rect = anchor.getBoundingClientRect();
      return rect;
    },
    freeze() {
      frozen = true;
    },
    resume() {
      frozen = false;
    },
  };
}

const SharedTooltipContext = createContext<SharedTooltipApi | null>(null);

/**
 * One tooltip for many triggers: a long message would otherwise mount a Base UI tooltip per
 * link and file chip, and almost none of them are ever hovered.
 */
export function SharedTooltipProvider({ children }: { children: ReactNode }) {
  const popupId = useId();
  const [state, setState] = useState<SharedTooltipState | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<SharedTooltipState | null>(null);
  const lastClosedAt = useRef(0);
  const current = useRef<SharedTooltipState | null>(null);
  const hovered = useRef<WeakMap<HTMLElement, HoveredTrigger>>(new WeakMap());
  const popupRef = useRef<HTMLDivElement | null>(null);
  const safePolygon = useRef<SafePolygonGuard | null>(null);
  const enteredFrom = useRef<HTMLElement | null>(null);

  const commit = (next: SharedTooltipState | null) => {
    current.current = next;
    setState(next);
  };
  const clearTimer = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    pending.current = null;
  };
  const stopSafePolygon = () => {
    const active = safePolygon.current;
    if (!active) return;
    safePolygon.current = null;
    active.stop();
  };
  const closeNow = (anchor: HTMLElement) => {
    clearTimer();
    if (current.current?.anchor !== anchor || !current.current.open) return;
    lastClosedAt.current = performance.now();
    current.current.positionAnchor?.freeze();
    commit({ ...current.current, open: false });
  };
  const popupHasFocus = () => {
    const popup = popupRef.current;
    return popup?.contains(popup.ownerDocument.activeElement) ?? false;
  };
  const findHoveredAncestor = (
    relatedTarget: EventTarget | null,
  ): [HTMLElement, HoveredTrigger] | null => {
    let node: Node | null = relatedTarget instanceof Node ? relatedTarget : null;
    while (node) {
      if (node instanceof HTMLElement) {
        const entry = hovered.current.get(node);
        if (entry) return [node, entry];
      }
      node = node.parentNode;
    }
    return null;
  };
  const [api] = useState<SharedTooltipApi>(() => {
    const leavePopup = () => {
      const from = enteredFrom.current;
      enteredFrom.current = null;
      if (!from?.isConnected || !popupHasFocus()) return false;
      from.focus({ preventScroll: true });
      return from.ownerDocument.activeElement === from;
    };
    const show: SharedTooltipApi["show"] = (anchor, content, immediate) => {
      if (current.current?.anchor !== anchor) leavePopup();
      stopSafePolygon();
      clearTimer();
      const active = current.current?.open ? current.current : null;
      const next = {
        ...content,
        anchor,
        positionAnchor: content.holdPositionOnExit ? createPositionAnchor(anchor) : undefined,
        open: true,
        instant: active !== null && active.anchor !== anchor && !isLikePlacement(active, content),
      };
      // A Root that mounts open skips Base UI's mount transition, so the popup would slide in from (0,0).
      if (!current.current) flushSync(() => commit({ ...next, open: false }));
      const open = current.current?.open === true;
      const reopen = performance.now() - lastClosedAt.current < REOPEN_WINDOW_MS;
      if (immediate || open || reopen) {
        commit(next);
        return;
      }
      pending.current = next;
      timer.current = setTimeout(() => {
        const next = pending.current;
        pending.current = null;
        if (next) commit(next);
      }, OPEN_DELAY_MS);
    };
    const hover: SharedTooltipApi["hover"] = (anchor, content, onHover) => {
      hovered.current.set(anchor, { content, onHover });
      // The pointer must not take the popup from a keyboard that is on its action.
      if (popupHasFocus()) return;
      const guard = safePolygon.current;
      if (guard) {
        if (guard.anchor === anchor) {
          stopSafePolygon();
          clearTimer();
          current.current?.positionAnchor?.resume();
          onHover();
          return;
        }
        guard.pending = anchor;
        return;
      }
      show(anchor, content, false);
      onHover();
    };
    const hide: SharedTooltipApi["hide"] = (anchor) => {
      if (safePolygon.current?.anchor === anchor) stopSafePolygon();
      if (pending.current?.anchor === anchor) {
        clearTimer();
        return;
      }
      if (current.current?.anchor !== anchor || !current.current.open) return;
      // Hover-only triggers can move as soon as the pointer leaves, during the close grace period.
      current.current.positionAnchor?.freeze();
      clearTimer();
      timer.current = setTimeout(() => {
        if (current.current?.open) lastClosedAt.current = performance.now();
        if (current.current) commit({ ...current.current, open: false });
      }, CLOSE_GRACE_MS);
    };
    const dismiss: SharedTooltipApi["dismiss"] = (anchor) => {
      leavePopup();
      clearTimer();
      if (safePolygon.current) {
        stopSafePolygon();
        if (current.current?.open) {
          lastClosedAt.current = 0;
          current.current.positionAnchor?.freeze();
          commit({ ...current.current, open: false });
        }
        return;
      }
      if (current.current?.anchor !== anchor) return;
      if (current.current.open) lastClosedAt.current = 0;
      current.current.positionAnchor?.freeze();
      commit({ ...current.current, open: false });
    };
    return {
      hover,
      leave(anchor, event) {
        hovered.current.delete(anchor);
        if (popupHasFocus()) return;
        const existingGuard = safePolygon.current;
        if (existingGuard) {
          if (existingGuard.pending === anchor) {
            existingGuard.pending = findHoveredAncestor(event.relatedTarget)?.[0] ?? null;
          }
          if (existingGuard.anchor !== anchor) return;
          stopSafePolygon();
        }
        const active = current.current;
        const isOwnActive = active?.anchor === anchor && active.open;
        const isOwnPending = pending.current?.anchor === anchor;
        if (isOwnActive && popupRef.current) {
          // A sidebar badge can move when the pointer enters its popup and the row loses hover.
          active.positionAnchor?.freeze();
          const floating = popupRef.current;
          const ancestor = findHoveredAncestor(event.relatedTarget);
          const guard: SafePolygonGuard = {
            anchor,
            pending: ancestor?.[0] ?? null,
            stop: () => {},
          };
          safePolygon.current = guard;
          const tracker = trackSafePolygon({
            reference: anchor,
            referenceRect: active.positionAnchor?.getBoundingClientRect(),
            floating,
            side: resolvePopupSide(floating, active.side ?? "top"),
            origin: { x: event.clientX, y: event.clientY },
            leaveEvent: event,
            onLand() {
              if (safePolygon.current === guard) safePolygon.current = null;
            },
            onClose() {
              if (safePolygon.current !== guard) return;
              safePolygon.current = null;
              const pendingAnchor = guard.pending;
              if (pendingAnchor?.isConnected) {
                const pendingEntry = hovered.current.get(pendingAnchor);
                if (pendingEntry) {
                  hover(pendingAnchor, pendingEntry.content, pendingEntry.onHover);
                  return;
                }
              }
              closeNow(anchor);
            },
          });
          if (tracker.active) {
            guard.stop = tracker.stop;
          } else if (safePolygon.current === guard) {
            safePolygon.current = null;
          }
          return;
        }
        if (isOwnActive || isOwnPending) {
          // Moving back onto an enclosing trigger fires no pointerenter there, so restore it here.
          const ancestor = findHoveredAncestor(event.relatedTarget);
          if (ancestor) {
            const [parentAnchor, parentEntry] = ancestor;
            hover(parentAnchor, parentEntry.content, parentEntry.onHover);
            return;
          }
        }
        hide(anchor);
      },
      show,
      refresh(anchor, content) {
        const existingHover = hovered.current.get(anchor);
        if (existingHover) hovered.current.set(anchor, { ...existingHover, content });
        if (pending.current?.anchor === anchor) {
          pending.current = { ...pending.current, ...content };
        }
        const active = current.current;
        if (!active || active.anchor !== anchor) return;
        if (
          active.contentKey === content.contentKey &&
          active.side === content.side &&
          active.align === content.align &&
          active.sideOffset === content.sideOffset &&
          active.collisionAvoidance === content.collisionAvoidance &&
          active.variant === content.variant &&
          active.className === content.className
        ) {
          return;
        }
        commit({ ...active, ...content });
      },
      hide,
      blur(anchor, next) {
        if (next instanceof Node && popupRef.current?.contains(next)) return;
        // A menu moves focus to the item under the pointer, which blurs the trigger it just left.
        const guard = safePolygon.current;
        if (guard?.anchor === anchor && next instanceof Node && guard.pending?.contains(next)) {
          return;
        }
        hide(anchor);
      },
      dismiss,
      dismissUnfocused(anchor) {
        if (!popupHasFocus()) dismiss(anchor);
      },
      release(anchor) {
        hovered.current.delete(anchor);
        if (safePolygon.current?.anchor === anchor) stopSafePolygon();
        else if (safePolygon.current?.pending === anchor) safePolygon.current.pending = null;
        if (pending.current?.anchor === anchor) clearTimer();
        if (current.current?.anchor === anchor && current.current.open) {
          current.current.positionAnchor?.freeze();
          commit({ ...current.current, open: false });
        }
      },
      holdOpen() {
        stopSafePolygon();
        clearTimer();
      },
      enterPopup(from) {
        const action = popupRef.current?.querySelector<HTMLElement>("[data-tooltip-action]");
        if (!action) return false;
        stopSafePolygon();
        clearTimer();
        enteredFrom.current = from;
        action.focus({ preventScroll: true });
        return true;
      },
      leavePopup,
      stopSafePolygon,
    };
  });

  const activeAnchor = state?.open ? state.anchor : null;
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- links the active trigger DOM element to the shared tooltip popup, via aria-describedby and the Tab key
  useEffect(() => {
    if (!activeAnchor) return;
    setAriaDescribedBy(activeAnchor, popupId, true);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || event.shiftKey || event.defaultPrevented) return;
      const anchorWindow = activeAnchor.ownerDocument.defaultView ?? window;
      if (!(event.target instanceof anchorWindow.HTMLElement)) return;
      if (!api.enterPopup(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    activeAnchor.addEventListener("keydown", onKeyDown);
    return () => {
      activeAnchor.removeEventListener("keydown", onKeyDown);
      setAriaDescribedBy(activeAnchor, popupId, false);
      api.stopSafePolygon();
    };
  }, [activeAnchor, api, popupId]);

  return (
    <SharedTooltipContext value={api}>
      {children}
      {state ? (
        <Tooltip
          open={state.open}
          onOpenChange={(open) => {
            if (!open) api.hide(state.anchor);
          }}
        >
          <TooltipPopup
            ref={popupRef}
            id={popupId}
            anchor={state.positionAnchor ?? state.anchor}
            side={state.side ?? "top"}
            align={state.align ?? "center"}
            sideOffset={state.sideOffset ?? 4}
            collisionAvoidance={state.collisionAvoidance}
            variant={state.variant ?? "default"}
            instantPosition={state.instant}
            className={cn("pointer-events-auto", state.className)}
            onMouseEnter={() => api.holdOpen()}
            onMouseLeave={(event) => {
              const next = event.relatedTarget;
              if (next instanceof Node && state.anchor.contains(next)) return;
              if (event.currentTarget.contains(event.currentTarget.ownerDocument.activeElement))
                return;
              api.hide(state.anchor);
            }}
            onClickCapture={(event) => {
              if (!(event.target as Element).closest("[data-tooltip-close]")) return;
              api.leavePopup();
              api.dismiss(state.anchor);
            }}
            onFocus={() => api.holdOpen()}
            onBlur={(event) => {
              // Focus stays on the element while another window is in front.
              if (event.target === event.target.ownerDocument.activeElement) return;
              const next = event.relatedTarget;
              if (next && (state.anchor.contains(next) || event.currentTarget.contains(next)))
                return;
              api.hide(state.anchor);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                api.leavePopup();
                api.dismiss(state.anchor);
              } else if (event.key === "Tab") {
                const actions = [
                  ...event.currentTarget.querySelectorAll<HTMLElement>("[data-tooltip-action]"),
                ];
                const at = actions.indexOf(event.target as HTMLElement);
                const next = at < 0 ? undefined : actions[at + (event.shiftKey ? -1 : 1)];
                if (next) {
                  event.preventDefault();
                  next.focus({ preventScroll: true });
                  return;
                }
                // A plain Tab then carries on from the trigger to whatever follows it.
                if (api.leavePopup() && event.shiftKey) event.preventDefault();
              }
            }}
          >
            {state.render()}
          </TooltipPopup>
        </Tooltip>
      ) : null}
    </SharedTooltipContext>
  );
}

export interface SharedTooltipTriggerProps {
  onPointerEnter: (event: PointerEvent<HTMLElement>) => void;
  onPointerLeave: (event: PointerEvent<HTMLElement>) => void;
  onFocus: (event: FocusEvent<HTMLElement>) => void;
  onBlur: (event: FocusEvent<HTMLElement>) => void;
  onPointerDown: (event: PointerEvent<HTMLElement>) => void;
}

/**
 * Props that show `content` on the shared tooltip, or null outside a SharedTooltipProvider.
 * A disabled trigger opens nothing, and closes the tooltip if it was showing.
 */
export function useSharedTooltip(
  ownContent: SharedTooltipContent,
  enabled = true,
): SharedTooltipTriggerProps | null {
  const api = use(SharedTooltipContext);
  const scrollTracker = useTooltipScrollTracker();
  // The popup renders outside the scroll area, so it takes the area's choice through its content.
  const content =
    useTooltipHoldPositionOnExit() && !ownContent.holdPositionOnExit
      ? { ...ownContent, holdPositionOnExit: true }
      : ownContent;
  const anchorRef = useRef<HTMLElement | null>(null);
  // A trigger enabled by the layout its own hover causes (a truncation check) gets no new pointerenter.
  const hoveredWhileDisabled = useRef(false);
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- refreshes an open shared tooltip when its trigger's label changes, closes it when the trigger is disabled, and opens it when a hovered trigger is enabled
  useEffect(() => {
    const anchor = anchorRef.current;
    if (!api || !anchor) return;
    if (!enabled) {
      // Only this trigger's own pending open or popup; another trigger's must survive.
      api.release(anchor);
      return;
    }
    if (hoveredWhileDisabled.current && anchor.matches(":hover")) {
      hoveredWhileDisabled.current = false;
      api.hover(anchor, content, () =>
        scrollTracker?.hover(anchor, api, () => api.dismissUnfocused(anchor)),
      );
      return;
    }
    hoveredWhileDisabled.current = false;
    api.refresh(anchor, content);
  }, [api, content, enabled, scrollTracker]);
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- a removed trigger fires no pointerleave, so it must close the popup anchored to it
  useEffect(
    () => () => {
      if (api && anchorRef.current) api.release(anchorRef.current);
    },
    [api],
  );
  if (!api) return null;
  return {
    // Touch never opens it, as Base UI's mouseOnly trigger; taps also send compatibility mouse events.
    onPointerEnter: (event) => {
      if (event.pointerType === "touch") return;
      const trigger = event.currentTarget;
      anchorRef.current = trigger;
      hoveredWhileDisabled.current = !enabled;
      if (!enabled) return;
      // Scrolling the timeline closes it, as it does a TooltipTrigger's.
      api.hover(trigger, content, () =>
        scrollTracker?.hover(trigger, api, () => api.dismissUnfocused(trigger)),
      );
    },
    onPointerLeave: (event) => {
      hoveredWhileDisabled.current = false;
      api.leave(event.currentTarget, {
        type: event.type,
        clientX: event.clientX,
        clientY: event.clientY,
        target: event.target,
        relatedTarget: event.relatedTarget,
      });
    },
    // Keyboard focus shows it at once, as Base UI does.
    onFocus: (event) => {
      // A wrapper's handler sees focus bubble from the control inside it, so check the focused element.
      const focused = event.target instanceof Element ? event.target : event.currentTarget;
      if (enabled && focused.matches(":focus-visible")) {
        anchorRef.current = event.currentTarget;
        api.show(event.currentTarget, content, true);
      }
    },
    onBlur: (event) => api.blur(event.currentTarget, event.relatedTarget),
    onPointerDown: (event) => api.dismiss(event.currentTarget),
  };
}

type Handlers = Partial<Record<keyof SharedTooltipTriggerProps, (event: never) => void>>;

/** The trigger's own handlers run first, then the shared tooltip's. */
export function withSharedTooltip<Props>(
  element: ReactElement<Props>,
  tooltip: SharedTooltipTriggerProps,
  children?: ReactNode,
): ReactElement {
  const own = element.props as Handlers;
  const merged: Record<string, (event: never) => void> = {};
  for (const key of Object.keys(tooltip) as Array<keyof SharedTooltipTriggerProps>) {
    const shared = tooltip[key] as (event: never) => void;
    const mine = own[key];
    merged[key] = mine
      ? (event) => {
          mine(event);
          shared(event);
        }
      : shared;
  }
  return children === undefined
    ? cloneElement(element, merged as Partial<Props>)
    : cloneElement(element, merged as Partial<Props>, children);
}

// A disabled control usually gets no pointer events, so treating it as an inactive trigger also
// closes a tooltip that was open when it became disabled. Callers whose disabled item keeps
// pointer events (e.g. a disabled-reason tooltip) can opt in with `disabled={false}`.
function renderedDisabled(element: ReactElement): boolean {
  const props = element.props as { disabled?: unknown; render?: unknown };
  if (props.disabled === true) return true;
  return isValidElement(props.render) && renderedDisabled(props.render);
}

/** A tooltip on `render`: the shared one inside a SharedTooltipProvider, Base UI's otherwise. */
export function SharedTooltipTrigger({
  render,
  children,
  label,
  side = "top",
  align,
  sideOffset,
  collisionAvoidance,
  holdPositionOnExit = false,
  variant,
  className,
  disabled,
}: {
  render: ReactElement;
  children?: ReactNode;
  label: ReactNode;
  side?: SharedTooltipContent["side"];
  align?: SharedTooltipContent["align"];
  sideOffset?: SharedTooltipContent["sideOffset"];
  collisionAvoidance?: SharedTooltipContent["collisionAvoidance"];
  holdPositionOnExit?: boolean;
  variant?: SharedTooltipContent["variant"];
  className?: SharedTooltipContent["className"];
  disabled?: boolean | undefined;
}) {
  const inactive = disabled ?? renderedDisabled(render);
  const tooltip = useSharedTooltip(
    {
      render: () => label,
      contentKey: label,
      side,
      collisionAvoidance,
      holdPositionOnExit,
      ...(align ? { align } : {}),
      ...(sideOffset === undefined ? {} : { sideOffset }),
      ...(variant ? { variant } : {}),
      ...(className ? { className } : {}),
    },
    !inactive,
  );
  if (tooltip) return withSharedTooltip(render, tooltip, children);
  return (
    <Tooltip disabled={inactive}>
      <TooltipTrigger render={render}>{children}</TooltipTrigger>
      <TooltipPopup
        side={side}
        collisionAvoidance={collisionAvoidance}
        {...(align ? { align } : {})}
        {...(sideOffset === undefined ? {} : { sideOffset })}
        {...(variant ? { variant } : {})}
        {...(className ? { className } : {})}
      >
        {label}
      </TooltipPopup>
    </Tooltip>
  );
}
