import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@concordia/client-runtime/environment";
import { threadKey } from "@concordia/client-runtime/state/entities";
import type { MessageId, ScopedThreadRef } from "@concordia/contracts";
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
  type MouseEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";

import { useDiffPanelStore } from "../../diffPanelStore";
import { usePrimarySettings } from "../../hooks/useSettings";
import { useStableCallback } from "../../hooks/useStableCallback";
import { openTimelineEntry, sideChatParentId } from "../../lib/assistantCitationNavigation";
import { useOpenPrLink } from "../../lib/openPullRequestLink";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { cn } from "../../lib/utils";
import { requestWorkspaceFocus } from "../../lib/workspaceFocus";
import { useRightPanelStore } from "../../rightPanelStore";
import { threadAttentionItemAtom } from "../../state/attention";
import { readThreadShell, useLimitWaitAccount, useQuietThreadShell } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { useThreadRecapStore } from "../../threadRecapStore";
import { formatDayAwareTimestamp } from "../../timestampFormat";
import { ATTENTION_KINDS, attentionLine } from "../attention/attentionPresentation";
import { useOpenAttentionItem } from "../attention/useOpenAttentionItem";
import { PULL_REQUEST_STATE_PRESENTATION } from "../pullRequest/pullRequestIcons";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { ThreadDetailsControl } from "./ThreadDetailsControl";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import { THREAD_DETAILS_PANEL_ICON_CLASS } from "./threadDetailsPanelStyles";
import {
  type ThreadRecapLine,
  type ThreadRecapResult,
  threadRecapContent,
} from "./threadRecap.logic";
import { requestTimelineEnd } from "./timelineEndRequests";

/** What fits at a glance; earlier results open with one click. */
const RESULTS_AT_A_GLANCE = 6;
/** How long the pointer rests before the section may come or go, so it is not on its way to a row. */
const POINTER_REST_MS = 300;

/** The kind of input that can hover: a tap leaves `:hover` behind on the last thing it touched. */
const HOVER_QUERY = "(hover: hover)";

/**
 * Holds back a change of what the recap lists while the pointer is over the panel, on its way
 * somewhere, or in a menu of the panel. The recap stands first, so everything below it moves.
 */
function useSettledRecap<Shown extends { readonly key: string }>(
  wanted: Shown,
  rootRef: RefObject<HTMLElement | null>,
) {
  const [settled, setSettled] = useState(wanted);
  const settle = useStableCallback(() => setSettled(wanted));
  const isPending = settled.key !== wanted.key;
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- waits for the pointer to rest outside the panel, which only the page's own events tell
  useEffect(() => {
    const card = rootRef.current?.closest("[data-thread-details-card]");
    const view = card?.ownerDocument.defaultView;
    if (!isPending || !card || !view) return;
    let timer: number | undefined;
    const wait = () => {
      view.clearTimeout(timer);
      timer = view.setTimeout(() => {
        const isPointedAt = view.matchMedia(HOVER_QUERY).matches && card.matches(":hover");
        if (!isPointedAt && card.querySelector("[data-popup-open]") === null) settle();
      }, POINTER_REST_MS);
    };
    const events = ["pointermove", "pointerout", "pointerdown", "keydown"] as const;
    for (const event of events) view.addEventListener(event, wait, true);
    wait();
    return () => {
      view.clearTimeout(timer);
      for (const event of events) view.removeEventListener(event, wait, true);
    };
  }, [isPending, rootRef, settle]);
  return { shown: isPending ? settled : wanted, settle };
}

/** What happened in the thread while the user was away: the first section of its details panel. */
export function ThreadDetailsRecap({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const m = useMessages();
  const view = useOwnerWindow();
  const entry = useThreadRecapStore((state) => state.byThreadKey[scopedThreadKey(threadRef)]);
  const wroteAt = useQuietThreadShell(threadRef)?.latestUserAuthoredMessageAt ?? null;
  const waiting = useAtomValue(threadAttentionItemAtom(threadKey(threadRef)));
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const [now] = useState(() => Date.now());
  const [showsAll, setShowsAll] = useState(false);
  const [closedKey, setClosedKey] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  const content =
    entry === undefined || entry.wroteAt !== wroteAt
      ? null
      : threadRecapContent(
          entry.recap,
          waiting?.key === entry.waitingKey ? waiting : null,
          entry.since,
        );
  const wanted =
    entry === undefined || content === null
      ? { key: "", since: null, results: [], lines: [] }
      : {
          key: [
            entry.since,
            ...content.results.map((result) => result.messageId),
            ...content.lines.map((line) => line.kind),
          ].join(),
          since: entry.since,
          ...content,
        };
  const { shown, settle } = useSettledRecap(wanted, rootRef);
  const isShown = shown.since !== null;
  const isTold = isShown && shown.key === wanted.key;
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- records that the recap was on screen, which happens when the panel opens, not in a handler of its own
  useEffect(() => {
    if (isTold) useThreadRecapStore.getState().markSeen(threadRef);
  }, [isTold, threadRef]);

  if (!isShown) return <div ref={rootRef} hidden />;
  const { results, lines } = shown;
  // A line that names one hidden result would take the room of that result.
  const listed =
    showsAll || results.length <= RESULTS_AT_A_GLANCE + 1
      ? results
      : results.slice(-RESULTS_AT_A_GLANCE);
  const earlier = results.length - listed.length;
  const time = formatDayAwareTimestamp(shown.since, timestampFormat, now, undefined, m);
  const close = (event: MouseEvent) => {
    useThreadRecapStore.getState().remove(threadRef);
    // Its room stays until the pointer leaves the panel, or the row below would slide under it.
    setClosedKey(shown.key);
    if (event.detail !== 0) return;
    // Pressed with the keyboard, so no pointer waits here.
    settle();
    requestWorkspaceFocus({ area: "details" }, view.document);
  };
  // A panel opened over the chat would hide the place a line leads to.
  const closePopover = () =>
    useRightPanelStore.getState().setThreadPanelOpen(threadRef, "popover", false);
  return (
    <div
      ref={rootRef}
      data-thread-recap
      className={cn("border-border/65 border-b", closedKey === shown.key && !isTold && "invisible")}
    >
      <ThreadDetailsSection
        headingId="thread-details-recap-heading"
        title={gt`Since ${{ time }}`}
        actions={
          <ThreadDetailsControl
            size="icon-xs"
            variant="ghost"
            part="icon"
            aria-label={gt`Close`}
            onClick={close}
          >
            <XIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
          </ThreadDetailsControl>
        }
      >
        <ul className="flex max-h-72 flex-col overflow-y-auto overscroll-contain">
          {earlier > 0 ? (
            <li>
              <RecapButton onClick={() => setShowsAll(true)}>
                <ChevronUpIcon aria-hidden className={THREAD_DETAILS_PANEL_ICON_CLASS} />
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
          {listed.map((result) => (
            <li key={result.messageId}>
              <RecapResult threadRef={threadRef} result={result} onOpen={closePopover} />
            </li>
          ))}
          {lines.map((line) => (
            <li key={line.kind === "commit" ? `commit:${line.place}` : line.kind}>
              <RecapLine threadRef={threadRef} line={line} now={now} onOpen={closePopover} />
            </li>
          ))}
        </ul>
      </ThreadDetailsSection>
    </div>
  );
}

function RecapButton(props: Pick<ComponentProps<"button">, "onClick" | "children">) {
  return <ThreadDetailsControl size="xs" variant="ghost" part="text" {...props} />;
}

/** One finished turn: what the user asked, and what the agent says came out. A click goes there. */
function RecapResult({
  threadRef,
  result,
  onOpen,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly result: ThreadRecapResult;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { asked } = result;
  return (
    <RecapButton
      onClick={() => {
        onOpen();
        openTimelineEntry(
          navigate,
          threadRef,
          result.messageId,
          sideChatParentId(readThreadShell(threadRef)),
        );
      }}
    >
      <CheckIcon aria-hidden className="size-4 shrink-0 text-success" />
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
  onOpen,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly line: ThreadRecapLine;
  readonly now: number;
  readonly onOpen: () => void;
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
    <RecapButton
      onClick={(event) => {
        onOpen();
        open(event);
      }}
    >
      <Icon aria-hidden className={cn("size-4 shrink-0", tone)} />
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
