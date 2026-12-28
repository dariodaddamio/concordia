import { msg, T, useMessages } from "gt-react";
import { ChevronRightIcon, ExternalLinkIcon } from "lucide-react";

import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";

const TERMS_GUIDE_URL =
  "https://github.com/dariodaddamio/concordia/blob/main/docs/user/accounts.md#what-the-terms-say";

const REASONS = {
  commands: msg(
    "Agents work on your computer with your rights. Without asking, they are fastest, but a wrong command can delete or change files. Work that is in Git can be brought back, other files often cannot.",
  ),
  limit: msg(
    "A chat can move to another account by itself when the first one is used up. With Claude and Codex that is one plan at each company. With two accounts at the same company, you go on past the limit of one plan. OpenAI's terms forbid getting around limits, Anthropic's don't mention this case, and either could suspend an account. So this is your decision.",
  ),
  alerts: msg(
    "Agents often work for many minutes. An alert tells you when a chat is done or needs an answer, so you can do something else meanwhile. It applies to this device, and only while Concordia is open.",
  ),
  time: msg(
    "An agent does not notice time passing. If you write at midnight and come back at eight, it goes on as if a minute had gone by. With the time, it can tell that work from last night may be done or out of date. This adds one short line to each message, which only the agent gets.",
  ),
  usage: msg(
    "For the Usage page, Concordia reads the chat history that your agents keep on your computer. To know how much of your plan is used, your agents ask Anthropic and OpenAI with the sign-in they already have. The list of cloud agents comes from Anthropic in the same way. None of this sends your chats or your code.",
  ),
};

/** Why a decision is the person's own. Folded, and below the answers so that opening it moves none. */
export function WhyWeAsk({ question }: { readonly question: keyof typeof REASONS }) {
  const m = useMessages();
  return (
    <Collapsible>
      <CollapsibleTrigger className="group/why inline-flex items-center gap-1 rounded-sm text-muted-foreground text-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
        <ChevronRightIcon
          aria-hidden
          className="size-3.5 shrink-0 transition-transform duration-150 group-data-panel-open/why:rotate-90 motion-reduce:transition-none"
        />
        <T>Why we ask this</T>
      </CollapsibleTrigger>
      <CollapsiblePanel animate={false}>
        <div className="flex flex-col gap-2 ps-4.5 pt-1.5 text-muted-foreground text-sm">
          <p className="max-w-2xl text-pretty">{m(REASONS[question])}</p>
          {question === "limit" ? (
            <a
              href={TERMS_GUIDE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 self-start rounded-sm underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <T>What the terms say</T>
              <ExternalLinkIcon aria-hidden className="size-3.5" />
            </a>
          ) : null}
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}
