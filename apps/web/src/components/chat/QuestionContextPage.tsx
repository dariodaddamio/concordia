import type { ProviderMentionSkill } from "@concordia/client-runtime/providerSkills";
import type { ScopedThreadRef } from "@concordia/contracts";
import { shouldPreserveAssistantLineBreaks } from "@concordia/shared/assistantInsights";
import { T, useGT, useMessages } from "gt-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useClientSettings } from "../../hooks/useSettings";
import { useStableCallback } from "../../hooks/useStableCallback";
import { observeResize } from "../../lib/observeResize";
import { cn } from "../../lib/utils";
import { markdownProseDirection, textDirection } from "../../textDirection";
import { formatDayAwareTimestamp } from "../../timestampFormat";
import ChatMarkdown from "../ChatMarkdown";
import { Button } from "../ui/button";
import { DecisionEvidence, type DecisionEvidenceContext } from "./DecisionEvidence";
import { QuestionShownItems } from "./QuestionShownItems";
import type { QuestionContextMessage, QuestionContextPart } from "./questionContext.logic";
import { replyDirectoriesOnceLoaded } from "./replyDirectories";
import { MESSAGE_HEADING_LEVEL } from "./TimelineRowParts";
import { TimelineMinimap } from "./TimelineMinimap";
import type { TimelineMinimapItem } from "./timelineMinimapItems";

const LIT_MS = 1_200;
/** Room for the marks beside the text; a phone scrolls without them. */
const MARKS = { left: 10, width: 28 };

/** An item of what the agent showed, brought into view when `key` changes. */
export interface RevealedItem {
  readonly itemId: string;
  readonly key: number;
}

export interface QuestionContextPageProps {
  readonly id?: string;
  readonly threadRef: ScopedThreadRef;
  readonly parts: ReadonlyArray<QuestionContextPart>;
  readonly question: string;
  readonly evidence: DecisionEvidenceContext;
  readonly cwd: string | undefined;
  readonly skills: ReadonlyArray<ProviderMentionSkill> | undefined;
  readonly onLoadWritten: (gapSeamItemId: string | undefined) => void;
  readonly revealed?: RevealedItem | null | undefined;
  /** Stands above the parts, such as an answered question's own options. */
  readonly children?: ReactNode;
}

/** Everything there is to know about one question, on one page to scroll through. */
export function QuestionContextPage({
  id,
  threadRef,
  parts,
  question,
  evidence,
  cwd,
  skills,
  onLoadWritten,
  revealed = null,
  children,
}: QuestionContextPageProps) {
  const gt = useGT();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const marksRef = useRef<{ setCurrentIndex(index: number | null): void } | null>(null);
  const [strips] = useState(() => new Map<string, HTMLSpanElement>());
  const [lit, setLit] = useState<{ readonly id: string; readonly key: number } | null>(null);

  const markInView = useStableCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const frame = scroller.getBoundingClientRect();
    let first: number | null = null;
    for (const [index, element] of partElements(scroller).entries()) {
      const box = element.getBoundingClientRect();
      const inView = box.bottom > frame.top + 24 && box.top < frame.bottom - 24;
      if (inView && first === null) first = index;
      strips.get(element.dataset.contextPart ?? "")?.setAttribute("data-in-view", String(inView));
    }
    marksRef.current?.setCurrentIndex(first);
  });
  const partKey = parts.map((part) => part.id).join("\n");
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- the marks follow the real scroll position and size of the page
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || partKey === "") return;
    scroller.addEventListener("scroll", markInView, { passive: true });
    const stop = observeResize([scroller, ...partElements(scroller)], markInView);
    return () => {
      scroller.removeEventListener("scroll", markInView);
      stop();
    };
  }, [markInView, partKey]);

  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- ends the short light on a part that was jumped to
  useEffect(() => {
    if (lit === null) return;
    const timer = setTimeout(() => setLit(null), LIT_MS);
    return () => clearTimeout(timer);
  }, [lit]);

  const scrollTo = (element: HTMLElement | null | undefined) => {
    const scroller = scrollerRef.current;
    if (!scroller || !element) return;
    const smooth = !scroller.ownerDocument.defaultView?.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    // `scrollIntoView` would also move the panels around the page.
    scroller.scrollBy({
      top: element.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 12,
      behavior: smooth ? "smooth" : "auto",
    });
  };
  const jumpTo = (partId: string) => {
    scrollTo(partElement(scrollerRef.current, partId));
    setLit((current) => ({ id: partId, key: (current?.key ?? 0) + 1 }));
  };

  const reveal = useStableCallback((item: RevealedItem) => {
    const element = scrollerRef.current?.querySelector<HTMLElement>(
      `[data-shown-item="${CSS.escape(item.itemId)}"]`,
    );
    if (!element) return;
    scrollTo(element);
    setLit((current) => ({ id: item.itemId, key: (current?.key ?? 0) + 1 }));
  });
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- scrolls to what the option means that the user just chose
  useEffect(() => {
    if (revealed !== null) reveal(revealed);
  }, [revealed, reveal]);

  const marks: ReadonlyArray<TimelineMinimapItem> = parts.map((part, rowIndex) => ({
    id: part.id,
    rowIndex,
    userText: part.title,
    assistantText: null,
  }));
  const hasMarks = marks.length > 1;
  return (
    <div
      id={id}
      className="@container/context relative flex min-h-0 flex-1 flex-col [--chat-header-height:0px]"
    >
      <div
        ref={scrollerRef}
        role="region"
        aria-label={gt`Context`}
        tabIndex={0}
        dir={markdownProseDirection(question)}
        data-question-context
        data-workspace-focus-default
        className={cn(
          "@container/decision min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-5 py-4 text-sm outline-none wrap-anywhere focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [--chat-composer-attached-surface:var(--background)]",
          // The marks are on the left in every language.
          hasMarks && "@[30rem]/context:pl-12",
        )}
      >
        {children}
        {parts.map((part) => (
          <section
            key={part.id}
            data-context-part={part.id}
            aria-labelledby={`${id ?? "context"}-${part.id}`}
            className="border-t border-border/60 pt-4 first:border-t-0 first:pt-0"
          >
            <h3
              id={`${id ?? "context"}-${part.id}`}
              dir={textDirection(part.title)}
              className={cn(
                "-mx-1.5 mb-2 w-fit max-w-full rounded-md px-1.5 text-sm font-semibold text-foreground transition-colors duration-500",
                lit?.id === part.id && "bg-primary/15",
              )}
            >
              {part.title}
            </h3>
            {part.kind === "written" ? (
              part.written._tag === "messages" ? (
                <WrittenMessages
                  messages={part.written.messages}
                  cwd={cwd}
                  threadRef={threadRef}
                  skills={skills}
                />
              ) : (
                <WrittenElsewhere context={part.written} onLoad={onLoadWritten} />
              )
            ) : part.kind === "shown" ? (
              <QuestionShownItems
                threadRef={threadRef}
                show={part.show}
                litItemId={lit?.id ?? null}
                onExpandImage={evidence.onExpandImage}
              />
            ) : (
              <DecisionEvidence
                block={part.block}
                blockIndex={part.blockIndex}
                context={evidence}
                threadRef={threadRef}
              />
            )}
          </section>
        ))}
      </div>
      {hasMarks ? (
        <div className="hidden @[30rem]/context:contents">
          <TimelineMinimap
            ref={(marksHandle) => {
              marksRef.current = marksHandle;
            }}
            items={marks}
            stripMap={strips}
            hasPersistentGutter
            hitStrip={MARKS}
            labels={{
              jumpTo: (title) => gt`Go to: ${{ title }}`,
              previous: gt`Previous part`,
              next: gt`Next part`,
            }}
            onWheel={(event) => {
              event.preventDefault();
              scrollerRef.current?.scrollBy({ top: event.deltaY });
            }}
            onSelect={(item) => jumpTo(item.id)}
          />
        </div>
      ) : null}
    </div>
  );
}

const partElements = (scroller: HTMLElement) =>
  Array.from(scroller.querySelectorAll<HTMLElement>("[data-context-part]"));

const partElement = (scroller: HTMLElement | null, partId: string) =>
  scroller?.querySelector<HTMLElement>(`[data-context-part="${CSS.escape(partId)}"]`);

function WrittenMessages({
  messages,
  cwd,
  threadRef,
  skills,
}: {
  readonly messages: ReadonlyArray<QuestionContextMessage>;
  readonly cwd: string | undefined;
  readonly threadRef: ScopedThreadRef;
  readonly skills: ReadonlyArray<ProviderMentionSkill> | undefined;
}) {
  const resolve = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const now = Date.parse(`${useNowMinute()}:00.000Z`);
  return (
    <div className="space-y-4">
      {messages.map((message) => (
        <div key={message.id}>
          {messages.length > 1 ? (
            <p className="mb-1 text-xs text-muted-foreground">
              {formatDayAwareTimestamp(message.createdAt, timestampFormat, now, undefined, resolve)}
            </p>
          ) : null}
          <ChatMarkdown
            text={message.text}
            renderInsights
            {...(skills === undefined ? {} : { skills })}
            loadInlineMedia={false}
            cwd={cwd}
            agentDirectories={() => replyDirectoriesOnceLoaded(threadRef, message.id, cwd)}
            threadRef={threadRef}
            lineBreaks={shouldPreserveAssistantLineBreaks(message.text)}
            headingLevelOffset={MESSAGE_HEADING_LEVEL}
          />
        </div>
      ))}
    </div>
  );
}

/** The message is further up than the chat has loaded, so the page fetches it once by itself. */
function WrittenElsewhere({
  context,
  onLoad,
}: {
  readonly context: Extract<QuestionContextPart, { kind: "written" }>["written"];
  readonly onLoad: (gapSeamItemId: string | undefined) => void;
}) {
  const load = useStableCallback(() =>
    onLoad("gapSeamItemId" in context ? context.gapSeamItemId : undefined),
  );
  const requested = useRef(false);
  const missing = context._tag === "notLoaded";
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- fetches rows of the chat that the open page needs
  useEffect(() => {
    if (!missing || requested.current) return;
    requested.current = true;
    load();
  }, [missing, load]);
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-muted-foreground">
      <span role="status">
        {context._tag === "failed" ? (
          <T>Couldn't load the message before this question</T>
        ) : context._tag === "loading" ? (
          <T>Loading the message before this question</T>
        ) : (
          <T>This message is further up in the chat</T>
        )}
      </span>
      {context._tag === "loading" ? null : (
        <Button type="button" variant="outline" size="xs" onClick={load}>
          {context._tag === "failed" ? <T>Try again</T> : <T>Load earlier messages</T>}
        </Button>
      )}
    </div>
  );
}
