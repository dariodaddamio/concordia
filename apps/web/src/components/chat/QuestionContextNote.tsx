import type { ProviderMentionSkill } from "@concordia/client-runtime/providerSkills";
import type { ScopedThreadRef } from "@concordia/contracts";
import { shouldPreserveAssistantLineBreaks } from "@concordia/shared/assistantInsights";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { ChevronDownIcon, PanelRightOpenIcon } from "lucide-react";
import { type Ref, useId, useLayoutEffect, useRef, useState } from "react";

import { captureAssistantMessageOpening } from "~/lib/assistantTextSelection";
import { openAssistantCitation, useSideChatParentId } from "~/lib/assistantCitationNavigation";
import { cn } from "~/lib/utils";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useClientSettings } from "../../hooks/useSettings";
import { formatDayAwareTimestamp } from "../../timestampFormat";
import ChatMarkdown from "../ChatMarkdown";
import { Button } from "../ui/button";
import { DecisionScroll } from "./DecisionScroll";
import { MESSAGE_HEADING_LEVEL } from "./TimelineRowParts";
import { replyDirectoriesOnceLoaded } from "./replyDirectories";
import { replyOpening } from "./threadRecap.logic";
import type { QuestionContext, QuestionContextMessage } from "./questionContext.logic";

/** What the agent wrote before a question it attached no evidence to. */
export function QuestionContextNote({
  context,
  taller,
  cwd,
  threadRef,
  skills,
  onLoad,
  onOpenBeside,
}: {
  readonly context: QuestionContext;
  readonly taller: boolean;
  readonly cwd: string | undefined;
  readonly threadRef: ScopedThreadRef;
  readonly skills: ReadonlyArray<ProviderMentionSkill> | undefined;
  readonly onLoad: (gapSeamItemId: string | undefined) => void;
  readonly onOpenBeside?: (() => void) | undefined;
}) {
  const noteRef = useRef<HTMLDivElement>(null);
  const loadRequested = useRef(false);
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- the load button leaves with its state, so keyboard focus moves on to what replaced it
  useLayoutEffect(() => {
    const note = noteRef.current;
    if (!note || !loadRequested.current || context._tag === "loading") return;
    loadRequested.current = false;
    const { activeElement, body } = note.ownerDocument;
    if (activeElement !== null && activeElement !== body && activeElement !== note) return;
    (note.querySelector("button") ?? note).focus({ preventScroll: true });
  }, [context._tag]);

  if (context._tag === "messages") {
    return (
      <div ref={noteRef} className="-mx-2 my-0.5 flex min-h-11 flex-col sm:min-h-8">
        <PreviousMessages
          messages={context.messages}
          taller={taller}
          cwd={cwd}
          threadRef={threadRef}
          skills={skills}
          onOpenBeside={onOpenBeside}
        />
      </div>
    );
  }
  const load = () => {
    loadRequested.current = true;
    // Focus stays in the note while the pressed button is gone.
    noteRef.current?.focus({ preventScroll: true });
    onLoad("gapSeamItemId" in context ? context.gapSeamItemId : undefined);
  };
  return (
    <div
      ref={noteRef}
      tabIndex={-1}
      className="my-1 flex min-h-8 shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-muted-foreground outline-none"
    >
      <span role="status">
        {context._tag === "loading" ? (
          <T>Loading the message before this question</T>
        ) : context._tag === "none" ? (
          <T>The agent wrote nothing before this question.</T>
        ) : context._tag === "notLoaded" ? (
          <T>This message is further up in the chat</T>
        ) : context._tag === "unresolved" ? (
          <T>It isn't clear what the agent wrote right before this question.</T>
        ) : (
          <T>Couldn't load the message before this question</T>
        )}
      </span>
      {context._tag === "notLoaded" || context._tag === "failed" ? (
        <Button type="button" variant="outline" size="xs" onClick={load}>
          {context._tag === "failed" ? <T>Try again</T> : <T>Load earlier messages</T>}
        </Button>
      ) : null}
    </div>
  );
}

function PreviousMessages({
  messages,
  taller,
  cwd,
  threadRef,
  skills,
  onOpenBeside,
}: {
  readonly messages: ReadonlyArray<QuestionContextMessage>;
  readonly taller: boolean;
  readonly cwd: string | undefined;
  readonly threadRef: ScopedThreadRef;
  readonly skills: ReadonlyArray<ProviderMentionSkill> | undefined;
  readonly onOpenBeside: (() => void) | undefined;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const navigate = useNavigate();
  const parentThreadId = useSideChatParentId(threadRef);
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const now = Date.parse(`${useNowMinute()}:00.000Z`);
  const [open, setOpen] = useState(false);
  const lastMessageRef = useRef<HTMLDivElement>(null);
  const contentId = useId();
  const timeOf = (message: QuestionContextMessage) =>
    formatDayAwareTimestamp(message.createdAt, timestampFormat, now, undefined, resolve);
  const last = messages.at(-1);
  if (!last) return null;
  const opening = replyOpening(last.text);
  const heading = gt`The message before this question, ${{ time: timeOf(last) }}`;

  const goToMessage = () => {
    // The jump finds its target in rendered text, which Markdown source does not match.
    const opening = captureAssistantMessageOpening(lastMessageRef.current, last.text);
    if (!opening) return;
    // On a phone the open note would cover the message it goes to.
    setOpen(false);
    openAssistantCitation(
      navigate,
      { version: 1, ...threadRef, messageId: last.id, ...opening },
      parentThreadId,
    );
  };

  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center gap-x-1 pe-1.5">
        <button
          type="button"
          aria-expanded={onOpenBeside ? undefined : open}
          aria-controls={open && !onOpenBeside ? contentId : undefined}
          className="flex min-h-11 min-w-0 flex-1 basis-60 cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-start text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:min-h-8 sm:text-sm"
          onClick={onOpenBeside ?? (() => setOpen((value) => !value))}
        >
          {onOpenBeside ? (
            <PanelRightOpenIcon aria-hidden className="size-3.5 shrink-0" />
          ) : (
            <ChevronDownIcon
              aria-hidden
              className={cn("size-3.5 shrink-0", !open && "-rotate-90 rtl:rotate-90")}
            />
          )}
          {open || opening === "" ? (
            <span className="min-w-0">{heading}</span>
          ) : (
            <span className="min-w-0 truncate">
              <span className="sr-only">{heading}</span>
              <span aria-hidden>
                <T>Before this question:</T>
              </span>{" "}
              <span dir="auto" className="text-foreground">
                {opening}
              </span>
            </span>
          )}
        </button>
        {open && !onOpenBeside ? (
          <div className="max-sm:mb-1 max-sm:ps-6">
            <Button type="button" variant="ghost-muted" size="xs" onClick={goToMessage}>
              <T>Go to message</T>
            </Button>
          </div>
        ) : null}
      </div>
      {open && !onOpenBeside ? (
        <div id={contentId} className="flex min-h-0 flex-col border-t border-border/60">
          <DecisionScroll
            kind="evidence"
            label={heading}
            className={taller ? "max-h-[48dvh]" : "max-h-[min(14rem,32dvh)]"}
          >
            <QuestionContextMessages
              messages={messages}
              cwd={cwd}
              threadRef={threadRef}
              skills={skills}
              lastMessageRef={lastMessageRef}
            />
          </DecisionScroll>
        </div>
      ) : null}
    </>
  );
}

export function QuestionContextMessages({
  messages,
  cwd,
  threadRef,
  skills,
  lastMessageRef,
}: {
  readonly messages: ReadonlyArray<QuestionContextMessage>;
  readonly cwd: string | undefined;
  readonly threadRef: ScopedThreadRef;
  readonly skills: ReadonlyArray<ProviderMentionSkill> | undefined;
  readonly lastMessageRef?: Ref<HTMLDivElement>;
}) {
  const resolve = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const now = Date.parse(`${useNowMinute()}:00.000Z`);
  return (
    <div className="divide-y divide-border/60 px-3 text-sm">
      {messages.map((message, index) => (
        <div key={message.id} className="py-2">
          {messages.length > 1 ? (
            <p className="mb-1 text-xs text-muted-foreground">
              {formatDayAwareTimestamp(message.createdAt, timestampFormat, now, undefined, resolve)}
            </p>
          ) : null}
          <div ref={index === messages.length - 1 ? lastMessageRef : undefined}>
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
        </div>
      ))}
    </div>
  );
}
