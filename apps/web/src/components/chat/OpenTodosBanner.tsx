import type { OrchestrationV2LaterItem, ScopedThreadRef } from "@concordia/contracts";
import { part, plural, useGT } from "gt-react";
import { InboxIcon } from "lucide-react";

import { choosePendingUserInput } from "../../questionAttachments";
import { InlineButton } from "../ui/button";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";

/** How many things this chat leaves the user to do, with the way to the oldest one's card. */
export function useOpenTodosBannerItem(
  threadRef: ScopedThreadRef | null,
  items: ReadonlyArray<OrchestrationV2LaterItem> | undefined,
): ComposerBannerStackItem | null {
  const gt = useGT();
  const open = (items ?? []).filter(({ dismissedAt }) => dismissedAt === undefined);
  const oldest = open.toSorted((left, right) => left.createdAt.localeCompare(right.createdAt))[0];
  if (threadRef === null || oldest === undefined) return null;
  return {
    id: "open-todos",
    variant: "default",
    icon: <InboxIcon />,
    title: gt`${plural(
      { count: open.length },
      {
        one: part`${{ count: open.length }} to-do for you in this chat`,
        other: part`${{ count: open.length }} to-dos for you in this chat`,
      },
    )}`,
    actions: (
      <span className="px-1">
        <InlineButton
          touchTarget="padded"
          onClick={() => choosePendingUserInput(threadRef, oldest.requestId)}
        >
          {gt({ context: "verb, opens a question or a step" })`Open`}
        </InlineButton>
      </span>
    ),
  };
}
