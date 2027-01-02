import type { ProviderMentionSkill } from "@concordia/client-runtime/providerSkills";
import type { ScopedThreadRef } from "@concordia/contracts";
import { shouldPreserveAssistantLineBreaks } from "@concordia/shared/assistantInsights";
import { T, useGT } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";

import { cn } from "../../lib/utils";
import { textDirection } from "../../textDirection";
import ChatMarkdown from "../ChatMarkdown";
import { Button } from "../ui/button";
import type { ClarificationExchange } from "./questionContext.logic";
import { MESSAGE_HEADING_LEVEL } from "./TimelineRowParts";

/** `replying` while the agent works on it, `silent` once it ended without a reply. */
export type ReplyState = "replying" | "silent" | "done";

interface ReplyProps {
  readonly cwd: string | undefined;
  readonly threadRef: ScopedThreadRef;
  readonly skills: ReadonlyArray<ProviderMentionSkill> | undefined;
}

/** The questions the user asked back on a card: the last one in full, those before it folded. */
export function QuestionExchanges({
  exchanges,
  state,
  sending = false,
  stepsRef,
  takeBack,
  ...reply
}: ReplyProps & {
  readonly exchanges: ReadonlyArray<ClarificationExchange>;
  readonly state: ReplyState;
  readonly sending?: boolean;
  /** Where the timeline shows the agent's steps while it replies. */
  readonly stepsRef?: ((host: HTMLElement | null) => void) | undefined;
  /** Makes the last question the answer instead. */
  readonly takeBack?: ReactNode;
}) {
  const gt = useGT();
  const askedRef = useRef<HTMLDivElement>(null);
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- scrolls to the question the user just sent, as the chat does with a message
  useLayoutEffect(() => {
    if (sending) askedRef.current?.scrollIntoView({ block: "nearest" });
  }, [sending]);
  const last = exchanges.at(-1);
  if (last === undefined) return null;
  return (
    <section aria-label={gt`Your questions to the agent`} className="space-y-3 text-sm">
      {exchanges.slice(0, -1).map((exchange, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- Earlier exchanges are only added to.
        <EarlierExchange key={index} exchange={exchange} {...reply} />
      ))}
      <div ref={askedRef} className="scroll-m-3 space-y-1">
        <AskedBubble text={last.text} />
        {takeBack ? <div className="flex justify-end">{takeBack}</div> : null}
      </div>
      {state === "replying" ? <div ref={stepsRef} data-question-steps className="min-h-6" /> : null}
      <div aria-live="polite">
        {state === "replying" ? null : last.replies.length > 0 ? (
          <Replies replies={last.replies} {...reply} />
        ) : state === "silent" ? (
          <p className="text-muted-foreground">
            <T>The agent stopped before it replied. You can ask again or answer.</T>
          </p>
        ) : null}
      </div>
    </section>
  );
}

function AskedBubble({ text }: { readonly text: string }) {
  return (
    <div className="flex justify-end">
      <p
        dir={textDirection(text)}
        className="max-w-[80%] rounded-2xl bg-message px-3 py-2 whitespace-pre-wrap text-message-foreground wrap-anywhere"
      >
        {text}
      </p>
    </div>
  );
}

function Replies({
  replies,
  cwd,
  threadRef,
  skills,
}: ReplyProps & { readonly replies: ReadonlyArray<string> }) {
  return (
    <div className="space-y-3">
      {replies.map((text) => (
        <ChatMarkdown
          key={text}
          text={text}
          renderInsights
          {...(skills === undefined ? {} : { skills })}
          loadInlineMedia={false}
          cwd={cwd}
          threadRef={threadRef}
          lineBreaks={shouldPreserveAssistantLineBreaks(text)}
          headingLevelOffset={MESSAGE_HEADING_LEVEL}
        />
      ))}
    </div>
  );
}

function EarlierExchange({
  exchange,
  ...reply
}: ReplyProps & { readonly exchange: ClarificationExchange }) {
  const [open, setOpen] = useState(false);
  const contentId = useId();
  const Chevron = open ? ChevronDownIcon : ChevronRightIcon;
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? contentId : undefined}
        onClick={() => setOpen(!open)}
        className="flex w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-md text-start text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring max-sm:min-h-11"
      >
        <Chevron aria-hidden className={cn("size-3.5 shrink-0", !open && "rtl:rotate-180")} />
        <span className="shrink-0 [text-box:trim-both_cap_alphabetic]">
          <T>Earlier:</T>
        </span>
        <span
          className={cn(
            "min-w-0 [text-box:trim-both_cap_alphabetic] supports-[text-box:trim-both_cap_alphabetic]:py-1.25",
            !open && "truncate",
          )}
          dir={textDirection(exchange.text)}
        >
          {exchange.text}
        </span>
      </button>
      {open ? (
        <div id={contentId} className="mt-2 ps-5">
          <Replies replies={exchange.replies} {...reply} />
        </div>
      ) : null}
    </div>
  );
}

export function TakeBackButton({
  sendsAnswer,
  disabled,
  hidden,
  onClick,
}: {
  /** The click sends the card; otherwise it fills in this question. */
  readonly sendsAnswer: boolean;
  readonly disabled: boolean;
  readonly hidden: boolean;
  readonly onClick: () => void;
}) {
  return (
    <Button
      type="button"
      variant="ghost-muted"
      size="xs"
      className={cn("max-sm:min-h-11", hidden && "invisible")}
      disabled={disabled}
      onClick={onClick}
    >
      {sendsAnswer ? <T>Send as answer</T> : <T>Use as answer</T>}
    </Button>
  );
}
