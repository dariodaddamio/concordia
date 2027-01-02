import type { BesideChatShow, ScopedThreadRef } from "@concordia/contracts";
import { part, plural, T, useGT } from "gt-react";
import { ArrowRightIcon } from "lucide-react";

import { textDirection } from "~/textDirection";

import { CAP_CENTERED } from "../../lib/capCentered";
import { cn } from "../../lib/utils";
import { BesideShowIcon } from "./BesideChatIcon";
import { besideShowAddress } from "./besideChat.logic";
import { useBesideChatActions } from "./useBesideChatActions";

/** What an agent showed: its place in the chat. The items themselves open beside the chat. */
export function BesideChatCard({
  threadRef,
  show,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly show: BesideChatShow;
}) {
  const gt = useGT();
  const { open } = useBesideChatActions();
  const count = show.items.length;
  const address = besideShowAddress(show);
  const detail =
    address !== null
      ? (URL.parse(address)?.host ?? address)
      : count > 1
        ? gt`${plural({ count }, { one: part`${{ count }} item`, other: part`${{ count }} items` })}`
        : null;
  return (
    <button
      type="button"
      onClick={() => void open(threadRef, show, "user")}
      className="group/page flex w-full max-w-md cursor-pointer items-center gap-3 rounded-lg border border-border/70 bg-card px-3 py-2 text-start text-sm outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <BesideShowIcon show={show} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span className="flex min-w-0 flex-1 items-baseline gap-2">
        <span
          className={cn("truncate font-medium text-foreground", CAP_CENTERED)}
          dir={textDirection(show.title)}
        >
          {show.title}
        </span>
        {detail === null ? null : (
          <span className="shrink-0 text-xs text-muted-foreground">{detail}</span>
        )}
      </span>
      <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground group-hover/page:text-foreground">
        <span className={CAP_CENTERED}>
          <T>Show beside the chat</T>
        </span>
        <ArrowRightIcon aria-hidden className="size-3.5 rtl:rotate-180" />
      </span>
    </button>
  );
}
