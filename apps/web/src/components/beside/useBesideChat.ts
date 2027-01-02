import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2UserInputQuestion,
  ScopedThreadRef,
} from "@concordia/contracts";
import type { ThreadStructure } from "@concordia/client-runtime/state/shell";
import { isCompleteTurnItemRow } from "@concordia/client-runtime/state/threads";
import { use, useEffect } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import {
  rightPanelHostRef,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "~/rightPanelStore";
import { type SentAnswer, withSentAnswers } from "~/session-logic";

import { HiddenThreadContext } from "../chat/backgroundThread";
import { finishedShowIds, latestShowCalls } from "./besideChat.logic";
import { closeShowPage } from "./closeShowPage";
import { useBesideChatActions } from "./useBesideChatActions";

const RECENT_MS = 12 * 60 * 60_000;

/**
 * Opens what the thread's agent shows, once per call and only while this chat is on screen. The
 * panel's store holds the rules for tabs the user closed and for a side chat they type in.
 */
export function useBesideChat({
  threadRef,
  rows,
  messages,
  enabled,
  panelBeside,
  question,
  sentAnswers,
}: {
  /** Null for drafts, which have no items yet. */
  readonly threadRef: ScopedThreadRef | null;
  readonly rows: ThreadStructure["visibleTurnItems"];
  readonly messages: ReadonlyArray<OrchestrationV2ConversationMessage>;
  readonly enabled: boolean;
  /** False where the panel covers the chat, so nothing opens over it by itself. */
  readonly panelBeside: boolean;
  /** Its page has what the agent showed for it, so that opens no tab of its own meanwhile. */
  readonly question: {
    readonly questions: ReadonlyArray<OrchestrationV2UserInputQuestion>;
  } | null;
  /** They take their question away before `rows` has them. */
  readonly sentAnswers: ReadonlyArray<SentAnswer>;
}) {
  const hidden = use(HiddenThreadContext);
  const { open } = useBesideChatActions();
  const active = enabled && !hidden && threadRef !== null;
  const calls =
    active && panelBeside
      ? latestShowCalls(
          withSentAnswers(rows.filter(isCompleteTurnItemRow), sentAnswers),
          messages,
        ).filter(({ show }) => !question?.questions.some(({ about }) => about === show.id))
      : [];
  const callKey = calls.map((call) => call.id).join("\n");
  useRetireFinishedShows(active ? threadRef : null, rows, messages);

  const present = useStableCallback(() => {
    if (threadRef === null) return;
    const host = rightPanelHostRef(threadRef);
    const { claimShowCall } = useRightPanelStore.getState();
    // One call can replace another's show; only the last version is worth opening.
    const fresh = new Map<string, (typeof calls)[number]>();
    for (const call of calls) {
      if (Date.now() - call.at < RECENT_MS && claimShowCall(host, call.id)) {
        fresh.set(call.show.id, call);
      }
    }
    void (async () => {
      for (const call of fresh.values())
        await open(threadRef, call.show, "agent", undefined, call.id);
    })();
  });
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- opens a show beside the chat once, when it arrives
  useEffect(() => {
    if (callKey !== "") present();
  }, [callKey, present]);
}

/** Takes a show away once the user has answered or moved on, until the agent shows something new. */
function useRetireFinishedShows(
  threadRef: ScopedThreadRef | null,
  rows: ThreadStructure["visibleTurnItems"],
  messages: ReadonlyArray<OrchestrationV2ConversationMessage>,
) {
  const panel = useRightPanelStore((state) =>
    threadRef === null
      ? null
      : selectThreadRightPanelState(state.byThreadKey, rightPanelHostRef(threadRef)),
  );
  const finishedKey =
    panel === null
      ? ""
      : finishedShowIds(rows.filter(isCompleteTurnItemRow), panel, messages).join("\n");
  const retire = useStableCallback((showIds: ReadonlyArray<string>) => {
    if (threadRef === null) return;
    const host = rightPanelHostRef(threadRef);
    for (const tabId of useRightPanelStore.getState().retireShows(host, showIds)) {
      void closeShowPage(host, tabId);
    }
  });
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- the chat's history decides when a tab saved in the panel's store is over
  useEffect(() => {
    if (finishedKey !== "") retire(finishedKey.split("\n"));
  }, [finishedKey, retire]);
}
