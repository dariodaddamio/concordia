import type {
  FinishedChat,
  FinishedFile,
  FinishedShown,
} from "@concordia/client-runtime/state/finished-work";
import type { ScopedThreadRef } from "@concordia/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";

import { openTimelineEntry, sideChatParentId } from "../../lib/assistantCitationNavigation";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { resolveThreadOpenRoute } from "../../lib/sideChatPane";
import { rightPanelHostRef, useRightPanelStore } from "../../rightPanelStore";
import { readThreadShell } from "../../state/entities";
import { markFilesOpened } from "../../state/finishedWork";
import { turnItemRead } from "../../state/orchestration";
import { useAtomCommand } from "../../state/use-atom-command";
import { revealThreadPopout } from "../../threadPopoutStore";
import { showOf } from "../beside/besideChat.logic";
import { useBesideChatActions } from "../beside/useBesideChatActions";
import { requestTimelineEnd } from "../chat/timelineEndRequests";
import { toastManager } from "../ui/toast";

/** More tabs than this at once would bury the files instead of showing them. */
const MAX_FILE_TABS = 8;

export function useOpenFinishedWork() {
  const gt = useGT();
  const navigate = useNavigate();
  const view = useOwnerWindow();
  const { open } = useBesideChatActions();
  const readItem = useAtomCommand(turnItemRead, { reportFailure: false });

  /** Brings a chat to the front and returns the one whose panel shows its things. */
  const goTo = (ref: ScopedThreadRef): ScopedThreadRef => {
    const params = resolveThreadOpenRoute(ref, readThreadShell(ref), view !== window);
    if (!revealThreadPopout(ref)) {
      void navigate({ to: "/$environmentId/$threadId", params });
    }
    return params;
  };

  const openResult = ({ ref, result }: FinishedChat) => {
    if (result) {
      openTimelineEntry(navigate, ref, result.messageId, sideChatParentId(readThreadShell(ref)));
      return;
    }
    requestTimelineEnd(ref);
    goTo(ref);
  };

  const openShown = async (chat: FinishedChat, item: FinishedShown) => {
    // This one was asked for, so what else the chat showed does not open over it.
    const { claimShowCall } = useRightPanelStore.getState();
    for (const { owner, turnItemId } of chat.shown) {
      claimShowCall(rightPanelHostRef(owner), turnItemId);
    }
    const host = goTo(item.owner);
    const read = await readItem({
      environmentId: item.owner.environmentId,
      input: { threadId: item.threadId ?? item.owner.threadId, itemId: item.turnItemId },
    });
    const show =
      read._tag === "Success" && read.value.item !== null ? showOf(read.value.item) : undefined;
    if (show === undefined) {
      toastManager.add({ type: "error", title: gt`This could not be opened` });
      return;
    }
    await open(host, show, "user", item.itemId);
  };

  const openFiles = (files: ReadonlyArray<FinishedFile>) => {
    const [first] = files;
    if (first === undefined) return;
    // Files of a task on another machine open there, not beside the chat that gave it.
    const opened = files
      .filter(
        ({ owner }) =>
          owner.environmentId === first.owner.environmentId &&
          owner.threadId === first.owner.threadId,
      )
      .slice(0, MAX_FILE_TABS);
    const host = goTo(first.owner);
    const { openFile } = useRightPanelStore.getState();
    // The last one opened is in front, and the newest should be.
    for (const { path } of opened.toReversed()) openFile(host, path);
    markFilesOpened(
      first.owner,
      opened.map(({ key }) => key),
    );
  };

  return { openResult, openShown, openFiles };
}
