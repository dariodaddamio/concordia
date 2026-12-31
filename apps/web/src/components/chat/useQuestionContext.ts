import type { BesideChatShow, ScopedThreadRef } from "@concordia/contracts";
import type { ThreadStructure } from "@concordia/client-runtime/state/shell";
import {
  initialQuestionIndex,
  userInputDraftKey,
} from "@concordia/client-runtime/state/thread-requests";
import {
  isCompleteTurnItemRow,
  type ThreadHistoryMeta,
} from "@concordia/client-runtime/state/threads";
import { useMessages } from "gt-react";
import { use, useEffect, useId, useRef, useState } from "react";

import { useMediaQuery } from "../../hooks/useMediaQuery";
import { useStableCallback } from "../../hooks/useStableCallback";
import { usePendingUserInputQuestionIndex } from "../../questionAttachments";
import {
  rightPanelHostRef,
  selectThreadRightPanelState,
  useRightPanelStore,
  WAITING_QUESTION_ID,
} from "../../rightPanelStore";
import type { PendingUserInput } from "../../session-logic";
import { findEarlierShow } from "../beside/besideChat.logic";
import { useBesideChatActions } from "../beside/useBesideChatActions";
import { HiddenThreadContext } from "./backgroundThread";
import type { QuestionContextPageProps, RevealedItem } from "./QuestionContextPage";
import { questionContextParts, type QuestionContext } from "./questionContext.logic";

/**
 * Finds what an agent showed for questions, by its name and as it was when it asked: an agent can
 * show something new under the same name later.
 */
export function useQuestionShows({
  threadRef,
  abouts,
  beforeOrdinal,
  rows,
  historyGaps,
}: {
  readonly threadRef: ScopedThreadRef | null;
  readonly abouts: ReadonlyArray<string>;
  readonly beforeOrdinal: number | undefined;
  readonly rows: ThreadStructure["visibleTurnItems"];
  readonly historyGaps: ThreadHistoryMeta["gaps"];
}): ReadonlyMap<string, BesideChatShow> {
  const { readVersions } = useBesideChatActions();
  const [read, setRead] = useState<ReadonlyMap<string, BesideChatShow>>(() => new Map());
  const loadedRows =
    threadRef === null || abouts.length === 0 ? [] : rows.filter(isCompleteTurnItemRow);
  const wanted =
    threadRef === null || beforeOrdinal === undefined
      ? []
      : abouts.map((showId) => {
          const near = findEarlierShow(loadedRows, threadRef.threadId, showId, beforeOrdinal);
          const loaded =
            near !== undefined &&
            !historyGaps?.some(
              (gap) => gap.afterOrdinal < beforeOrdinal && gap.ordinal > near.ordinal,
            );
          const key = JSON.stringify([
            threadRef.environmentId,
            threadRef.threadId,
            showId,
            beforeOrdinal,
          ]);
          return { showId, key, show: loaded ? near.show : undefined };
        });
  const readShow = useStableCallback(async (key: string) => {
    const showId = wanted.find((entry) => entry.key === key)?.showId;
    if (threadRef === null || beforeOrdinal === undefined || showId === undefined) return;
    const result = await readVersions({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, showId, beforeOrdinal },
    });
    const show = result._tag === "Success" ? result.value.at(-1)?.show : undefined;
    if (show) setRead((current) => new Map(current).set(key, show));
  });
  const missing = wanted.flatMap(({ key, show }) => (show === undefined ? [key] : [])).join("\n");
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- asks the server for shows from above the loaded rows
  useEffect(() => {
    for (const key of missing.split("\n")) if (key !== "") void readShow(key);
  }, [missing, readShow]);
  return new Map(
    wanted.flatMap((entry) => {
      const show = entry.show ?? read.get(entry.key);
      return show === undefined ? [] : [[entry.showId, show] as const];
    }),
  );
}

/**
 * The page with everything about the question in view, and where it stands: in the panel beside the
 * chat, or over the question where the panel would cover the chat. In the panel it opens by itself
 * once for each question and leaves with it.
 */
export function useQuestionContext({
  threadRef,
  request,
  written,
  rows,
  ordinal,
  historyGaps,
  ready,
  panelBeside,
  page,
}: {
  /** Null for drafts, which have no questions yet. */
  readonly threadRef: ScopedThreadRef | null;
  readonly request: PendingUserInput | null;
  readonly written: QuestionContext | undefined;
  readonly rows: ThreadStructure["visibleTurnItems"];
  readonly ordinal: number | undefined;
  readonly historyGaps: ThreadHistoryMeta["gaps"];
  /** The chat has loaded, so a missing question is a question that is over. */
  readonly ready: boolean;
  /** False where the panel lies over the chat. */
  readonly panelBeside: boolean;
  readonly page: Pick<QuestionContextPageProps, "cwd" | "skills" | "onLoadWritten"> &
    Pick<QuestionContextPageProps["evidence"], "messages" | "onExpandImage"> & {
      readonly onAddToAnswer: (text: string) => boolean;
    };
}) {
  const resolve = useMessages();
  const hidden = use(HiddenThreadContext);
  const pageId = useId();
  const draftKey = userInputDraftKey(
    threadRef?.environmentId ?? "",
    threadRef?.threadId ?? null,
    request?.requestId,
  );
  const index = usePendingUserInputQuestionIndex(
    (state) => state[draftKey] ?? initialQuestionIndex(request),
  );
  const question = request?.questions[Math.min(index, request.questions.length - 1)];
  const about = question?.about;
  const shows = useQuestionShows({
    threadRef,
    abouts: about === undefined ? [] : [about],
    beforeOrdinal: ordinal,
    rows,
    historyGaps,
  });
  const show = about === undefined ? undefined : shows.get(about);
  const parts = question ? questionContextParts({ question, written, show }, resolve) : [];
  const questionKey =
    request && question ? `${request.firstRequestId ?? request.requestId}:${question.id}` : null;
  const hasContext = questionKey !== null && parts.length > 0;

  // A side chat sits in the panel itself, so its question's page would cover it. In a narrow
  // window the panel leaves the chat too thin to read.
  const roomBeside = useMediaQuery("xl");
  const inPanel =
    threadRef !== null &&
    panelBeside &&
    roomBeside &&
    !hidden &&
    rightPanelHostRef(threadRef) === threadRef;
  const shownInPanel = useRightPanelStore((state) => {
    if (threadRef === null) return false;
    const panel = selectThreadRightPanelState(state.byThreadKey, threadRef);
    return panel.isOpen && panel.activeSurfaceId === WAITING_QUESTION_ID;
  });
  const [overQuestionKey, setOverQuestionKey] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<(RevealedItem & { readonly for: string }) | null>(null);

  // Taken away without the user's doing, so it may come back by itself.
  const tookAway = useRef(new Set<string>());
  const presentedFor = useRef<string | null>(null);
  const present = useStableCallback((key: string) => {
    if (threadRef === null || !question) return;
    const panels = useRightPanelStore.getState();
    const again = tookAway.current.delete(key);
    if (!panels.claimShowCall(threadRef, `context:${key}`) && !again) return;
    panels.openQuestion(threadRef, question.header, "question");
    presentedFor.current = key;
  });
  const takeAway = useStableCallback(() => {
    if (threadRef === null) return;
    const panels = useRightPanelStore.getState();
    if (shownInPanel && presentedFor.current !== null) tookAway.current.add(presentedFor.current);
    presentedFor.current = null;
    panels.retireQuestion(threadRef);
  });
  const presentKey = ready && inPanel && hasContext ? questionKey : null;
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- the page in the panel's store comes and goes with the question in view
  useEffect(() => {
    if (presentKey !== null) present(presentKey);
    else if (ready && !hidden) takeAway();
  }, [presentKey, ready, hidden, present, takeAway]);

  if (!hasContext || threadRef === null || !request || !question) return undefined;
  const pageProps: QuestionContextPageProps = {
    id: pageId,
    threadRef,
    parts,
    question: question.question,
    cwd: page.cwd,
    skills: page.skills,
    onLoadWritten: page.onLoadWritten,
    revealed: revealed?.for === questionKey ? revealed : null,
    evidence: {
      messages: page.messages,
      onExpandImage: page.onExpandImage,
      open: { requestId: request.requestId, question, onAddToAnswer: page.onAddToAnswer },
    },
  };
  return {
    page: pageProps,
    inPanel,
    shown: inPanel ? shownInPanel : overQuestionKey === questionKey,
    titles: parts.map(({ title }) => title),
    onToggle: () => {
      if (!inPanel) {
        setOverQuestionKey(overQuestionKey === questionKey ? null : questionKey);
        return;
      }
      const panels = useRightPanelStore.getState();
      if (shownInPanel) {
        panels.retireQuestion(threadRef);
      } else {
        panels.openQuestion(threadRef, question.header, "user");
        presentedFor.current = questionKey;
      }
    },
    onChooseOption: ({ shows }: { readonly shows?: string | undefined }) => {
      if (shows === undefined) return;
      setRevealed((current) => ({
        itemId: shows,
        key: (current?.key ?? 0) + 1,
        for: questionKey,
      }));
    },
  };
}
