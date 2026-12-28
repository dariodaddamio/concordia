import type {
  BesideChatShow,
  OrchestrationV2UserInputQuestion,
  ScopedThreadRef,
} from "@concordia/contracts";
import type { ThreadStructure } from "@concordia/client-runtime/state/shell";
import {
  isCompleteTurnItemRow,
  type ThreadHistoryMeta,
} from "@concordia/client-runtime/state/threads";
import { useGT } from "gt-react";
import { use, useEffect, useRef } from "react";

import { useMediaQuery } from "~/hooks/useMediaQuery";
import { useStableCallback } from "~/hooks/useStableCallback";
import {
  rightPanelHostRef,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "~/rightPanelStore";

import { HiddenThreadContext } from "../chat/backgroundThread";
import { findEarlierShow, finishedShowIds, latestShowCalls } from "./besideChat.logic";
import { useBesideChatActions } from "./useBesideChatActions";

const RECENT_MS = 12 * 60 * 60_000;

/**
 * Opens what the thread's agent shows, once per call and only while this chat is on screen. The
 * panel's store holds the rules for tabs the user closed and for a side chat they type in.
 */
export function useBesideChat({
  threadRef,
  rows,
  enabled,
  question,
  questionOrdinal,
  historyGaps,
}: {
  /** Null for drafts, which have no items yet. */
  readonly threadRef: ScopedThreadRef | null;
  readonly rows: ThreadStructure["visibleTurnItems"];
  /** Off where the panel covers the chat, so nothing opens over it by itself. */
  readonly enabled: boolean;
  readonly question: {
    readonly requestId: string;
    readonly questions: ReadonlyArray<OrchestrationV2UserInputQuestion>;
  } | null;
  readonly questionOrdinal: number | undefined;
  readonly historyGaps: ThreadHistoryMeta["gaps"];
}) {
  const gt = useGT();
  const hidden = use(HiddenThreadContext);
  const { open, readVersions } = useBesideChatActions();
  const active = enabled && !hidden && threadRef !== null;
  const calls = active
    ? latestShowCalls(rows.filter(isCompleteTurnItemRow)).filter(
        ({ ordinal, show }) =>
          questionOrdinal === undefined ||
          ordinal <= questionOrdinal ||
          !question?.questions.some(({ about }) => about === show.id),
      )
    : [];
  const callKey = calls.map((call) => call.id).join("\n");
  const requestId = question?.requestId;
  const readsQuestion = useStableCallback(
    (id: string, threadId: string) => active && requestId === id && threadRef.threadId === threadId,
  );
  const showRequest = useRef(0);
  useRetireFinishedShows(active ? threadRef : null, rows);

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

  /**
   * Brings what a question is about to the front, once per question, and `itemId` whenever the
   * user points at an option.
   */
  const showAbout = useStableCallback(
    (requestId: string, question: OrchestrationV2UserInputQuestion, itemId?: string) => {
      if (!active || threadRef === null || question.about === undefined) return;
      const host = rightPanelHostRef(threadRef);
      const panels = useRightPanelStore.getState();
      if (questionOrdinal === undefined) return;
      if (
        itemId === undefined &&
        !panels.claimShowCall(host, `question:${requestId}:${question.id}`)
      ) {
        return;
      }
      const sequence = ++showRequest.current;
      const earlier = findEarlierShow(
        rows.filter(isCompleteTurnItemRow),
        threadRef.threadId,
        question.about,
        questionOrdinal,
      );
      if (
        earlier !== undefined &&
        !historyGaps?.some(
          (gap) => gap.afterOrdinal < questionOrdinal && gap.ordinal > earlier.ordinal,
        )
      ) {
        void open(threadRef, earlier.show, "question", itemId, earlier.itemId);
        return;
      }
      void readVersions({
        environmentId: threadRef.environmentId,
        input: {
          threadId: threadRef.threadId,
          showId: question.about,
          beforeOrdinal: questionOrdinal,
        },
      }).then((result) => {
        const version = result._tag === "Success" ? result.value.at(-1) : undefined;
        if (
          version &&
          sequence === showRequest.current &&
          readsQuestion(requestId, threadRef.threadId)
        ) {
          void open(threadRef, version.show, "question", itemId, version.itemId);
        }
      });
    },
  );

  const showPictures = useStableCallback((show: BesideChatShow, itemId: string) => {
    if (threadRef !== null) void open(threadRef, show, "user", itemId);
  });

  // A side chat sits in the panel itself, so its question's details would cover it. In a narrow
  // window the panel leaves the chat too thin to read, so the question keeps its details there.
  const roomBeside = useMediaQuery("xl");
  const ownsPanel = active && roomBeside && rightPanelHostRef(threadRef) === threadRef;
  const detailsInFront = useRightPanelStore((state) => {
    if (threadRef === null) return false;
    const panel = selectThreadRightPanelState(state.byThreadKey, threadRef);
    return panel.isOpen && panel.activeSurfaceId === "question";
  });
  const presentDetails = useStableCallback(
    (requestId: string, question: OrchestrationV2UserInputQuestion) => {
      if (threadRef === null) return;
      const panels = useRightPanelStore.getState();
      if (panels.claimShowCall(threadRef, `details:${requestId}:${question.id}`)) {
        panels.openQuestion(threadRef, question.header, "question");
      }
    },
  );
  const openDetails = useStableCallback((question: OrchestrationV2UserInputQuestion) => {
    if (threadRef !== null) {
      useRightPanelStore.getState().openQuestion(threadRef, question.header, "user");
    }
  });
  const openContext = useStableCallback(() => {
    if (threadRef !== null) {
      useRightPanelStore
        .getState()
        .openQuestion(threadRef, gt`Before this question`, "user", "question-context");
    }
  });
  const retireDetails = useStableCallback(() => {
    if (threadRef !== null) useRightPanelStore.getState().retireQuestion(threadRef);
  });
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- the chat decides when a tab saved in the panel's store is over
  useEffect(() => {
    if (active && !(requestId !== undefined && ownsPanel)) retireDetails();
  }, [active, ownsPanel, requestId, retireDetails]);

  return {
    showAbout,
    showPictures: active ? showPictures : undefined,
    openContext: ownsPanel ? openContext : undefined,
    details: ownsPanel
      ? {
          inFront: detailsInFront,
          present: presentDetails,
          open: openDetails,
          retire: retireDetails,
        }
      : undefined,
  };
}

/** Takes a show away once the user has answered or moved on, until the agent shows something new. */
function useRetireFinishedShows(
  threadRef: ScopedThreadRef | null,
  rows: ThreadStructure["visibleTurnItems"],
) {
  const { closePage } = useBesideChatActions();
  const panel = useRightPanelStore((state) =>
    threadRef === null
      ? null
      : selectThreadRightPanelState(state.byThreadKey, rightPanelHostRef(threadRef)),
  );
  const finishedKey =
    panel === null ? "" : finishedShowIds(rows.filter(isCompleteTurnItemRow), panel).join("\n");
  const retire = useStableCallback((showIds: ReadonlyArray<string>) => {
    if (threadRef === null) return;
    const host = rightPanelHostRef(threadRef);
    for (const tabId of useRightPanelStore.getState().retireShows(host, showIds)) {
      closePage(host, tabId);
    }
  });
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- the chat's history decides when a tab saved in the panel's store is over
  useEffect(() => {
    if (finishedKey !== "") retire(finishedKey.split("\n"));
  }, [finishedKey, retire]);
}
