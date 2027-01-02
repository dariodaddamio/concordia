import type { AttentionItem } from "@concordia/client-runtime/state/attention";
import type { ScopedThreadRef } from "@concordia/contracts";
import { useNavigate } from "@tanstack/react-router";

import { openTimelineEntry, sideChatParentId } from "../../lib/assistantCitationNavigation";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { resolveThreadOpenRoute } from "../../lib/sideChatPane";
import { choosePendingUserInput } from "../../questionAttachments";
import { readThreadShell } from "../../state/entities";
import { revealThreadPopout } from "../../threadPopoutStore";
import { requestTimelineEnd } from "../chat/timelineEndRequests";

/** Opens a thread at its last row. */
export function useOpenAttentionThread() {
  const navigate = useNavigate();
  const view = useOwnerWindow();
  return (threadRef: ScopedThreadRef) => {
    requestTimelineEnd(threadRef);
    if (revealThreadPopout(threadRef)) return;
    void navigate({
      to: "/$environmentId/$threadId",
      params: resolveThreadOpenRoute(threadRef, readThreadShell(threadRef), view !== window),
    });
  };
}

/** Opens the thread of an item at the card that waits. */
export function useOpenAttentionItem() {
  const navigate = useNavigate();
  const openThread = useOpenAttentionThread();
  return (item: AttentionItem) => {
    const threadRef = { environmentId: item.environmentId, threadId: item.threadId };
    const entryId =
      item.kind === "flag" ? item.messageId : item.kind === "question" ? item.cardId : null;
    if (entryId !== null) {
      openTimelineEntry(navigate, threadRef, entryId, sideChatParentId(readThreadShell(threadRef)));
      return;
    }
    // Another card of the chat may have been opened before.
    if (item.kind === "question") choosePendingUserInput(threadRef, item.requestId);
    // Approvals and failures are the last rows; a question sits above the composer.
    openThread(threadRef);
  };
}
