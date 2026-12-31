import type { LaterEntry } from "@concordia/client-runtime/state/attention";
import { useNavigate } from "@tanstack/react-router";

import { useOwnerWindow } from "../../lib/ownerWindow";
import { resolveThreadOpenRoute } from "../../lib/sideChatPane";
import { choosePendingUserInput } from "../../questionAttachments";
import { readThreadShell } from "../../state/entities";
import { revealThreadPopout } from "../../threadPopoutStore";

/** Opens the chat of an item for later with its card above the message box. */
export function useOpenLaterItem() {
  const navigate = useNavigate();
  const view = useOwnerWindow();
  return ({ environmentId, threadId, item }: LaterEntry) => {
    const threadRef = { environmentId, threadId };
    choosePendingUserInput(threadRef, item.requestId);
    if (revealThreadPopout(threadRef)) return;
    void navigate({
      to: "/$environmentId/$threadId",
      params: resolveThreadOpenRoute(threadRef, readThreadShell(threadRef), view !== window),
    });
  };
}
