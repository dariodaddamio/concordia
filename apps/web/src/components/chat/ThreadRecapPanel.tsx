import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@concordia/client-runtime/environment";
import { threadKey } from "@concordia/client-runtime/state/entities";
import type { MessageId, OrchestrationV2ThreadRecap, ScopedThreadRef } from "@concordia/contracts";
import { useNavigate } from "@tanstack/react-router";
import { part, plural, useGT, useMessages } from "gt-react";
import {
  CheckIcon,
  ChevronUpIcon,
  CircleAlertIcon,
  FileDiffIcon,
  GitCommitHorizontalIcon,
  ListChecksIcon,
  MessageSquareTextIcon,
  XIcon,
} from "lucide-react";
import {
  type ComponentProps,
  type ComponentType,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { useDiffPanelStore } from "../../diffPanelStore";
import { useStableCallback } from "../../hooks/useStableCallback";
import { usePrimarySettings } from "../../hooks/useSettings";
import { openTimelineEntry, sideChatParentId } from "../../lib/assistantCitationNavigation";
import { observeResize } from "../../lib/observeResize";
import { getDocumentActivity, subscribeDocumentActivity } from "../../lib/documentActivity";
import { useOpenPrLink } from "../../lib/openPullRequestLink";
import { isElementOfAnyWindow, useOwnerWindow } from "../../lib/ownerWindow";
import { cn } from "../../lib/utils";
import { useRightPanelStore } from "../../rightPanelStore";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { threadAttentionItemAtom } from "../../state/attention";
import { readThreadShell, useLimitWaitAccount, useQuietThreadShell } from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentShellStatus } from "../../state/shell";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatDayAwareTimestamp } from "../../timestampFormat";
import { ATTENTION_KINDS, attentionLine } from "../attention/attentionPresentation";
import { useOpenAttentionItem } from "../attention/useOpenAttentionItem";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "../ui/alert";
import { PULL_REQUEST_STATE_PRESENTATION } from "../pullRequest/pullRequestIcons";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  latestSeen,
  MIN_WINDOW_ABSENCE_MS,
  type ThreadRecapLine,
  type ThreadRecapResult,
  threadRecapLines,
  threadRecapResults,
} from "./threadRecap.logic";
import { requestTimelineEnd } from "./timelineEndRequests";

// The server time each thread was last on screen here. The server's own watermark can lag it by
// a minute while a run streams.
const seenThrough = new Map<string, string>();

const MIN_LOOK_MS = 1_000;

const SWIPE_START_PX = 6;
const SWIPE_CLOSE_PX = 56;
const WHEEL_GESTURE_GAP_MS = 200;

/** The least free width beside the composer that holds the card. */
const MIN_BESIDE_PX = 272;
/** Above a tall question the card waits for this much height, or its close button is cut off. */
const MIN_ABOVE_PX = 128;
const EDGE_PX = 8;
/** What fits at a glance; earlier results open with one click. */
const RESULTS_AT_A_GLANCE = 6;

type SwipeAxis = "x" | "y";

interface Return {
  readonly since: string;
  /** The user's newest message at the return; a later one means they have moved on. */
  readonly wroteAt: string | null;
}

/**
 * When the user came back to the thread, and since when they were away. Null while they have
 * not been away, on a first visit, in a chat they just started, and until the thread is known.
 */
function useThreadReturn(
  threadRef: ScopedThreadRef,
  known: boolean,
  startedHere: boolean,
): Return | null {
  const view = useOwnerWindow();
  const key = scopedThreadKey(threadRef);
  const [returned, setReturned] = useState<Return | null>(null);
  const comeBack = useStableCallback(() => {
    const shell = readThreadShell(threadRef);
    const since = latestSeen(shell?.lastVisitedAt, seenThrough.get(key));
    setReturned(
      shell === null || since === null || !(Date.parse(shell.updatedAt) > Date.parse(since))
        ? null
        : { since, wroteAt: shell.latestUserAuthoredMessageAt ?? null },
    );
  });
  const leave = useStableCallback(() => {
    const updatedAt = readThreadShell(threadRef)?.updatedAt;
    if (updatedAt !== undefined) seenThrough.set(key, updatedAt);
  });
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- follows the window's visibility and focus, and records when the thread leaves the screen
  useEffect(() => {
    if (!known) return;
    const isViewed = () => {
      const { visible, focused } = getDocumentActivity(view);
      return visible && focused;
    };
    let leftAt = isViewed() ? null : Date.now() - MIN_WINDOW_ABSENCE_MS;
    if (leftAt === null && !startedHere) comeBack();
    const shownAt = Date.now();
    const stop = subscribeDocumentActivity(() => {
      if (!isViewed()) {
        if (leftAt !== null) return;
        leftAt = Date.now();
        leave();
        return;
      }
      if (leftAt !== null && Date.now() - leftAt >= MIN_WINDOW_ABSENCE_MS) comeBack();
      leftAt = null;
    }, view);
    return () => {
      stop();
      // Flicking past a chat shows none of it.
      if (leftAt === null && Date.now() - shownAt >= MIN_LOOK_MS) leave();
    };
  }, [known, startedHere, view, comeBack, leave]);
  return returned;
}

/** What happened in the thread while the user was away. Drawn over the chat, so it moves nothing. */
export function ThreadRecapPanel({
  threadRef,
  isDraft,
  composerClearance,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly isDraft: boolean;
  /** Pixels from the bottom that clear the composer, for a chat too narrow to have room beside it. */
  readonly composerClearance: number;
}) {
  // The server marks a new chat as last seen just before its first message, but the user is there.
  const [startedHere] = useState(isDraft);
  const shell = useQuietThreadShell(threadRef);
  const supported = useAtomValue(
    serverEnvironment.configValueAtom(threadRef.environmentId),
    (config) => config?.threadRecap === true,
  );
  const live = useEnvironmentShellStatus(threadRef.environmentId) === "live";
  // Rows kept from the last visit say nothing of what happened since, so the first look waits for the server.
  const [synced, setSynced] = useState(live);
  if (live && !synced) setSynced(true);
  const returned = useThreadReturn(threadRef, shell !== null && synced, startedHere);
  const readRecap = useAtomCommand(orchestrationEnvironment.threadRecap, { reportFailure: false });
  const [answer, setAnswer] = useState<{
    readonly returned: Return;
    readonly recap: OrchestrationV2ThreadRecap;
    /** What waited at the return. What comes up later, the user sees happen. */
    readonly waitingKey: string | null;
  } | null>(null);
  const [closed, setClosed] = useState<Return | null>(null);
  const read = useStableCallback(async (asked: Return, signal: AbortSignal) => {
    const result = await readRecap({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, since: asked.since },
    });
    if (!signal.aborted && result._tag === "Success") {
      const waiting = appAtomRegistry.get(threadAttentionItemAtom(threadKey(threadRef)));
      setAnswer({ returned: asked, recap: result.value, waitingKey: waiting?.key ?? null });
    }
  });
  // A connection that drops and comes back is not another return.
  const answered = answer !== null && answer.returned === returned;
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- asks the server once per return, as soon as its machine is connected
  useEffect(() => {
    if (returned === null || answered || !supported || !live) return;
    const controller = new AbortController();
    void read(returned, controller.signal);
    return () => controller.abort();
  }, [returned, answered, supported, live, read]);

  const wrote = (shell?.latestUserAuthoredMessageAt ?? null) !== (returned?.wroteAt ?? null);
  if (returned === null || !answered || closed === returned || wrote) {
    return null;
  }
  return (
    <RecapPlace composerClearance={composerClearance}>
      {(covers) => (
        <RecapCard
          key={returned.since}
          threadRef={threadRef}
          since={returned.since}
          recap={answer.recap}
          waitingKey={answer.waitingKey}
          covers={covers}
          onClose={() => setClosed(returned)}
        />
      )}
    </RecapPlace>
  );
}

/**
 * Beside the composer when the free space next to it holds the card. Otherwise above it, as wide
 * as the composer, so that each result keeps to one line and little of the chat is covered.
 */
function RecapPlace({
  composerClearance,
  children,
}: {
  readonly composerClearance: number;
  readonly children: (covers: boolean) => ReactNode;
}) {
  const areaRef = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{
    readonly free: number;
    readonly composer: number;
    readonly height: number;
  } | null>(null);
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- measures the free space beside the composer, which the chat width setting and open panels change
  useLayoutEffect(() => {
    const area = areaRef.current;
    const composer = area
      ?.closest("[data-chat-column]")
      ?.querySelector<HTMLElement>("[data-chat-composer-stack]");
    if (!area || !composer) return;
    const measure = () => {
      const outer = area.getBoundingClientRect();
      const inner = composer.getBoundingClientRect();
      const rtl = getComputedStyle(area).direction === "rtl";
      const free = Math.floor(rtl ? inner.left - outer.left : outer.right - inner.right);
      const width = Math.floor(inner.width);
      const height = Math.floor(outer.height);
      setPlace((last) =>
        last?.free === free && last.composer === width && last.height === height
          ? last
          : { free, composer: width, height },
      );
    };
    measure();
    // The composer can also move without a change of its size, when room is set aside next to it.
    const lane = composer.closest<HTMLElement>(".chat-composer-lane");
    return observeResize([area, composer, ...(lane ? [lane] : [])], measure);
  }, []);
  const covers = place !== null && place.free < MIN_BESIDE_PX;
  const listHeight = {
    "--recap-list-height": `max(5rem, calc(${covers ? `100cqh - ${composerClearance}px` : "70cqh"} - 3rem))`,
  } as CSSProperties;
  return (
    <div
      ref={areaRef}
      className="@container-size pointer-events-none absolute inset-0 z-30 overflow-clip"
    >
      {place === null || (covers && place.height - composerClearance < MIN_ABOVE_PX) ? null : (
        <div
          className="absolute"
          style={
            covers
              ? {
                  ...listHeight,
                  width: place.composer,
                  insetInlineEnd: place.free,
                  bottom: composerClearance,
                }
              : {
                  ...listHeight,
                  width: `min(${place.free - 2 * EDGE_PX}px, 22rem)`,
                  insetInlineEnd: EDGE_PX,
                  bottom: "var(--chat-bottom-gap)",
                }
          }
        >
          {children(covers)}
        </div>
      )}
    </div>
  );
}

function RecapCard({
  threadRef,
  since,
  recap,
  waitingKey,
  covers,
  onClose,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly since: string;
  readonly recap: OrchestrationV2ThreadRecap;
  readonly waitingKey: string | null;
  /** It lies over the chat, so it leaves by itself. */
  readonly covers: boolean;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const waiting = useAtomValue(threadAttentionItemAtom(threadKey(threadRef)));
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const [closing, setClosing] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const swipe = useRef<{ x: number; y: number; axis: SwipeAxis | null } | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  /** A move over a list longer than its room scrolls it, and does not swipe the card away. */
  const scrollsList = (target: EventTarget) => {
    const list = listRef.current;
    return (
      list !== null &&
      list.scrollHeight > list.clientHeight + 1 &&
      isElementOfAnyWindow(target) &&
      list.contains(target)
    );
  };
  const wheel = useRef<{ axis: SwipeAxis; distance: number; at: number } | null>(null);
  const [offset, setOffset] = useState<{ readonly x: number; readonly y: number } | null>(null);
  const [now] = useState(() => Date.now());
  const [showsAll, setShowsAll] = useState(false);
  const results = threadRecapResults(recap);
  // A line that names one hidden result would take the room of that result.
  const shown =
    showsAll || results.length <= RESULTS_AT_A_GLANCE + 1
      ? results
      : results.slice(-RESULTS_AT_A_GLANCE);
  const earlier = results.length - shown.length;
  const lines = threadRecapLines(
    recap,
    waiting?.key === waitingKey ? waiting : null,
    since,
    results.length,
  );
  const updates = lines.length + results.length;
  if (updates === 0) return null;
  const time = formatDayAwareTimestamp(since, timestampFormat, now, undefined, m);
  const close = () => {
    if (closing) return;
    const view = cardRef.current?.ownerDocument.defaultView;
    if (view?.matchMedia("(prefers-reduced-motion: reduce)").matches) onClose();
    else setClosing(true);
  };
  // Right or down only, along the one direction the swipe began in.
  const swiped = (event: PointerEvent) => {
    const start = swipe.current;
    if (start === null) return null;
    const x = event.clientX - start.x;
    const y = event.clientY - start.y;
    if (start.axis === null) {
      if (Math.max(x, y) < Math.max(SWIPE_START_PX, -x, -y)) return null;
      start.axis = x > y ? "x" : "y";
    }
    return start.axis === "x" ? { x: Math.max(0, x), y: 0 } : { x: 0, y: Math.max(0, y) };
  };
  const endSwipe = (event: PointerEvent) => {
    const moved = swiped(event);
    swipe.current = null;
    if (moved !== null && moved.x + moved.y >= SWIPE_CLOSE_PX) close();
    else setOffset(null);
  };
  return (
    <div
      ref={cardRef}
      data-thread-recap
      className={cn(
        "group/recap pointer-events-auto w-full touch-none select-none transition-[opacity,translate] duration-200 ease-out starting:translate-y-2 starting:opacity-0 motion-reduce:transition-none",
        offset !== null && !closing && "transition-none",
        closing && "opacity-0",
        closing && offset === null && "translate-y-2",
      )}
      style={offset === null ? undefined : { translate: `${offset.x}px ${offset.y}px` }}
      onPointerDown={(event) => {
        if (event.button === 0 && !scrollsList(event.target))
          swipe.current = { x: event.clientX, y: event.clientY, axis: null };
      }}
      onPointerMove={(event) => {
        // Released outside the card before it was captured.
        if (event.buttons === 0) swipe.current = null;
        const moved = swiped(event);
        if (moved === null) return;
        // Captured only once it is a swipe, so a press on a line still clicks it.
        if (!event.currentTarget.hasPointerCapture(event.pointerId))
          event.currentTarget.setPointerCapture(event.pointerId);
        setOffset(moved);
      }}
      onPointerUp={endSwipe}
      onPointerCancel={() => {
        swipe.current = null;
        setOffset(null);
      }}
      // A two-finger touchpad swipe arrives as wheel events, negative for fingers moving right or
      // down with the default touchpad setting of Windows and macOS.
      onWheel={(event) => {
        if (scrollsList(event.target)) return;
        const last = wheel.current;
        const goesOn = last !== null && event.timeStamp - last.at <= WHEEL_GESTURE_GAP_MS;
        const axis = goesOn
          ? last.axis
          : Math.abs(event.deltaX) > Math.abs(event.deltaY)
            ? "x"
            : "y";
        const step = axis === "x" ? -event.deltaX : -event.deltaY;
        const distance = Math.max(0, (goesOn ? last.distance : 0) + step);
        wheel.current = { axis, distance, at: event.timeStamp };
        if (distance >= SWIPE_CLOSE_PX) close();
      }}
      onTransitionEnd={(event) => {
        if (closing && event.propertyName === "opacity" && event.target === event.currentTarget)
          onClose();
      }}
    >
      <Alert
        role="region"
        aria-label={gt`What happened since ${{ time }}`}
        surface="glass"
        size="compact"
        controlAlignment="first-line"
      >
        <AlertTitle>{gt`Since ${{ time }}`}</AlertTitle>
        <AlertDescription>
          <ul
            ref={listRef}
            className="-mx-1.5 flex max-h-(--recap-list-height) touch-pan-y flex-col overflow-y-auto overscroll-contain pt-0.5"
          >
            {earlier > 0 ? (
              <li>
                <RecapButton onClick={() => setShowsAll(true)}>
                  <ChevronUpIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 truncate text-muted-foreground">
                    {gt`${plural(
                      { count: earlier },
                      {
                        one: part`${{ count: earlier }} earlier result`,
                        other: part`${{ count: earlier }} earlier results`,
                      },
                    )}`}
                  </span>
                </RecapButton>
              </li>
            ) : null}
            {shown.map((result) => (
              <li key={result.messageId}>
                <RecapResult threadRef={threadRef} result={result} />
              </li>
            ))}
            {lines.map((line) => (
              <li key={line.kind === "commit" ? `commit:${line.place}` : line.kind}>
                <RecapLine threadRef={threadRef} line={line} now={now} />
              </li>
            ))}
          </ul>
        </AlertDescription>
        <AlertAction>
          <span className="relative inline-flex">
            <Button size="icon-xs" variant="ghost-muted" aria-label={gt`Close`} onClick={close}>
              <XIcon />
            </Button>
            {covers ? <CountdownRing results={shown.length} onEnd={close} /> : null}
          </span>
        </AlertAction>
      </Alert>
      <p role="status" className="sr-only">
        {gt`${plural(
          { count: updates },
          {
            one: part`${{ count: updates }} update since ${{ time }}`,
            other: part`${{ count: updates }} updates since ${{ time }}`,
          },
        )}`}
      </p>
    </div>
  );
}

/**
 * The card's timer: hovering or focusing the card pauses it. Two half rings turn out of view one
 * after the other, so the GPU moves them and the page repaints nothing while they do.
 */
function CountdownRing({
  results,
  onEnd,
}: {
  /** Each takes time to read. */
  readonly results: number;
  readonly onEnd: () => void;
}) {
  const half =
    "absolute inset-y-0 w-[200%] rounded-full border-2 border-transparent group-focus-within/recap:animation-paused group-hover/recap:animation-paused";
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute inset-0 text-muted-foreground"
      style={{ "--recap-half-time": `${6 + results}s` } as CSSProperties}
    >
      <span className="absolute inset-y-0 left-1/2 w-1/2 overflow-hidden">
        <span
          className={cn(half, "right-0 animate-recap-first-half border-t-current border-r-current")}
        />
      </span>
      <span className="absolute inset-y-0 left-0 w-1/2 overflow-hidden">
        <span
          className={cn(half, "left-0 animate-recap-second-half border-b-current border-l-current")}
          onAnimationEnd={onEnd}
        />
      </span>
    </span>
  );
}

function RecapButton(props: Omit<ComponentProps<"button">, "type" | "className">) {
  return (
    <button
      type="button"
      className="flex w-full cursor-pointer items-start gap-2 rounded-md px-1.5 py-1 text-start text-foreground text-xs outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      {...props}
    />
  );
}

/** One finished turn: what the user asked, and what the agent says came out. A click goes there. */
function RecapResult({
  threadRef,
  result,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly result: ThreadRecapResult;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { asked } = result;
  return (
    <RecapButton
      onClick={() =>
        openTimelineEntry(
          navigate,
          threadRef,
          result.messageId,
          sideChatParentId(readThreadShell(threadRef)),
        )
      }
    >
      <CheckIcon aria-hidden className="mt-px size-3.5 shrink-0 text-success" />
      <span className="flex min-w-0 flex-col gap-0.5">
        {asked === null ? null : (
          <SharedTooltipTrigger
            render={<span dir="auto" className="truncate text-muted-foreground" />}
            label={asked}
            side="bottom"
          >
            {gt`You: ${{ asked }}`}
          </SharedTooltipTrigger>
        )}
        <SharedTooltipTrigger
          render={<span dir="auto" className="line-clamp-2 min-w-0 wrap-anywhere" />}
          label={result.text}
          side="bottom"
        >
          {result.text}
        </SharedTooltipTrigger>
      </span>
    </RecapButton>
  );
}

function RecapLine({
  threadRef,
  line,
  now,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly line: ThreadRecapLine;
  readonly now: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const openItem = useOpenAttentionItem();
  const openPullRequest = useOpenPrLink(threadRef);
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const openMessage = (messageId: MessageId | null) => {
    if (messageId === null) requestTimelineEnd(threadRef);
    else {
      openTimelineEntry(
        navigate,
        threadRef,
        messageId,
        sideChatParentId(readThreadShell(threadRef)),
      );
    }
  };
  const openDiff = () => useRightPanelStore.getState().open(threadRef, "diff");
  const openCommit = (sha: string | null, messageId: MessageId | null) => {
    if (sha === null) return openMessage(messageId);
    useDiffPanelStore.getState().selectCommit(threadRef, sha, null);
    openDiff();
  };
  const waitingAccount = useLimitWaitAccount(
    threadRef.environmentId,
    line.kind === "waiting" && line.item.kind === "limit" ? line.item : null,
  );
  const otherProviderOnly = useAtomValue(
    serverEnvironment.configValueAtom(threadRef.environmentId),
    (config) => config?.settings.accountSwitchOtherProviderOnly === true,
  );
  const { Icon, tone, text, open } = ((): {
    readonly Icon: ComponentType<{ className?: string; "aria-hidden"?: true }>;
    readonly tone: string;
    readonly text: string;
    readonly open: (event: MouseEvent<HTMLElement>) => void;
  } => {
    switch (line.kind) {
      case "waiting": {
        const { Icon, tone } = ATTENTION_KINDS[line.item.kind];
        return {
          Icon,
          tone,
          text: attentionLine(
            line.item,
            timestampFormat,
            now,
            m,
            waitingAccount,
            otherProviderOnly,
          ),
          open: () => openItem(line.item),
        };
      }
      case "failed":
        return {
          Icon: CircleAlertIcon,
          tone: "text-error",
          text: line.failed.message ?? gt`The last turn failed`,
          open: () => requestTimelineEnd(threadRef),
        };
      case "tasks":
        return {
          Icon: ListChecksIcon,
          tone: "text-success",
          text: gt`${{ done: line.tasks.done }} of ${{ total: line.tasks.total }} tasks done`,
          open: () => openMessage(line.tasks.messageId),
        };
      case "finished": {
        const { count } = line.finished;
        return {
          Icon: CheckIcon,
          tone: "text-success",
          text: gt`${plural(
            { count },
            {
              one: part`Finished ${{ count }} turn`,
              other: part`Finished ${{ count }} turns`,
            },
          )}`,
          open: () => openMessage(line.finished.messageId),
        };
      }
      case "pull-requests": {
        const [first, ...rest] = line.pullRequests;
        const count = line.pullRequests.length;
        return {
          Icon: PULL_REQUEST_STATE_PRESENTATION.open.Icon,
          tone: "text-muted-foreground",
          text:
            rest.length === 0 && first
              ? `#${first.number} ${first.title ?? ""}`.trim()
              : gt`${plural(
                  { count },
                  {
                    one: part`${{ count }} pull request`,
                    other: part`${{ count }} pull requests`,
                  },
                )}`,
          open: (event) => {
            if (rest.length === 0 && first) openPullRequest(event, first.url);
            else useRightPanelStore.getState().open(threadRef, "pull-requests");
          },
        };
      }
      case "working":
        return {
          Icon: MessageSquareTextIcon,
          tone: "text-muted-foreground",
          text: line.text,
          open: () => openMessage(line.messageId),
        };
      case "commit": {
        const { subject, sha, messageId } = line.commit;
        return {
          Icon: GitCommitHorizontalIcon,
          tone: "text-muted-foreground",
          text: subject,
          open: () => openCommit(sha, messageId),
        };
      }
      case "commits": {
        const { count, sha, messageId } = line.commits;
        return {
          Icon: GitCommitHorizontalIcon,
          tone: "text-muted-foreground",
          text: line.more
            ? gt`${plural(
                { count },
                { one: part`${{ count }} more commit`, other: part`${{ count }} more commits` },
              )}`
            : gt`${plural(
                { count },
                { one: part`${{ count }} commit`, other: part`${{ count }} commits` },
              )}`,
          open: () => openCommit(sha, messageId),
        };
      }
      case "files": {
        const { count, runId } = line.files;
        return {
          Icon: FileDiffIcon,
          tone: "text-muted-foreground",
          text: gt`${plural(
            { count },
            { one: part`${{ count }} file changed`, other: part`${{ count }} files changed` },
          )}`,
          open: () => {
            if (runId !== null) useDiffPanelStore.getState().selectTurn(threadRef, runId);
            openDiff();
          },
        };
      }
    }
  })();
  return (
    <RecapButton onClick={open}>
      <Icon aria-hidden className={cn("mt-px size-3.5 shrink-0", tone)} />
      <SharedTooltipTrigger
        render={<span dir="auto" className="min-w-0 truncate" />}
        label={text}
        side="bottom"
      >
        {text}
      </SharedTooltipTrigger>
    </RecapButton>
  );
}
