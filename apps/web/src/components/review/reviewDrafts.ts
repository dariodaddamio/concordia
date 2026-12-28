import {
  onThreadRequestsResolved,
  pruneResolvedUserInputDrafts,
  userInputDraftKey,
} from "@concordia/client-runtime/state/thread-requests";
import { scopeThreadRef } from "@concordia/client-runtime/environment";
import { ReviewPin, type ScopedThreadRef } from "@concordia/contracts";
import * as Schema from "effect/Schema";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { useComposerDraftStore } from "../../composerDraftStore";
import { subscribeLocalStorageKey } from "../../hooks/useLocalStorage";
import { resolveStorage } from "../../lib/storage";
import { randomUUID } from "../../lib/utils";
import { carryDisplacedCustomAnswerIntoPrompt } from "../../pendingUserInput";
import { tellAnsweredElsewhere } from "../../questionAttachments";

const ReviewPinDraft = Schema.Struct({ ...ReviewPin.fields, id: Schema.String });
export type ReviewPinDraft = typeof ReviewPinDraft.Type;

const ReviewItemDraft = Schema.Struct({
  /** Names the item when its unsent text has to move to the composer. */
  title: Schema.optionalKey(Schema.String),
  verdict: Schema.optionalKey(Schema.String),
  comment: Schema.optionalKey(Schema.String),
  pins: Schema.optionalKey(Schema.Array(ReviewPinDraft)),
  /** A question about the item that was not asked yet. */
  question: Schema.optionalKey(Schema.String),
});
export type ReviewItemDraft = typeof ReviewItemDraft.Type;

const ReviewDraft = Schema.Struct({
  items: Schema.Record(Schema.String, ReviewItemDraft),
  /** The item last looked at. */
  current: Schema.optionalKey(Schema.String),
});
export type ReviewDraft = typeof ReviewDraft.Type;

interface ReviewDraftState {
  readonly drafts: Readonly<Record<string, ReviewDraft>>;
}

const isReviewDraft = Schema.is(ReviewDraft);
const EMPTY_DRAFT: ReviewDraft = { items: {} };

const useReviewDraftStore = create<ReviewDraftState>()(
  persist((): ReviewDraftState => ({ drafts: {} }), {
    name: "concordia:review-drafts:v1",
    storage: createJSONStorage(() =>
      resolveStorage(typeof localStorage !== "undefined" ? localStorage : undefined),
    ),
    merge: (persisted, current) => ({
      ...current,
      drafts: Object.fromEntries(
        Object.entries((persisted as Partial<ReviewDraftState> | null)?.drafts ?? {}).filter(
          (entry) => isReviewDraft(entry[1]),
        ),
      ),
    }),
  }),
);

const storageKey = useReviewDraftStore.persist?.getOptions().name;
if (typeof window !== "undefined" && storageKey) {
  const unsubscribe = subscribeLocalStorageKey(storageKey, () => {
    void useReviewDraftStore.persist?.rehydrate();
  });
  import.meta.hot?.dispose(unsubscribe);
}

export function reviewDraftKey(threadRef: ScopedThreadRef, requestId: string): string {
  return userInputDraftKey(threadRef.environmentId, threadRef.threadId, requestId);
}

export function useReviewDraft(key: string): ReviewDraft {
  return useReviewDraftStore((state) => state.drafts[key] ?? EMPTY_DRAFT);
}

export function readReviewDraft(key: string): ReviewDraft {
  return useReviewDraftStore.getState().drafts[key] ?? EMPTY_DRAFT;
}

function updateDraft(key: string, update: (draft: ReviewDraft) => ReviewDraft): void {
  useReviewDraftStore.setState(({ drafts }) => ({
    drafts: { ...drafts, [key]: update(drafts[key] ?? EMPTY_DRAFT) },
  }));
}

export function setReviewCurrentItem(key: string, questionId: string): void {
  updateDraft(key, (draft) => ({ ...draft, current: questionId }));
}

export function updateReviewItemDraft(
  key: string,
  question: { readonly id: string; readonly header: string },
  update: (draft: ReviewItemDraft) => ReviewItemDraft,
): void {
  updateDraft(key, (draft) => ({
    ...draft,
    items: {
      ...draft.items,
      [question.id]: { ...update(draft.items[question.id] ?? {}), title: question.header },
    },
  }));
}

/** Drops drafts that were sent, unless the item changed since `sent` was read. */
export function clearSentReviewDrafts(
  key: string,
  sent: Readonly<Record<string, ReviewItemDraft | undefined>>,
): void {
  updateDraft(key, (draft) => ({
    ...draft,
    items: Object.fromEntries(
      Object.entries(draft.items).filter(
        ([id, item]) => !Object.hasOwn(sent, id) || sent[id] !== item,
      ),
    ),
  }));
}

export function newReviewPin(pin: Omit<ReviewPinDraft, "id" | "comment">): ReviewPinDraft {
  return { ...pin, id: randomUUID(), comment: "" };
}

/** `formatReviewAnswer` puts each comment after a colon and ends its line. */
const holdsReviewText = (sent: string, text: string) =>
  sent === text || `${sent}\n`.includes(`: ${text}\n`);

/** What the user typed on one item and `sentTexts` do not hold, headed by the item's title. */
function unsentItemText(item: ReviewItemDraft, sentTexts: ReadonlyArray<string>): string {
  const typed = [item.comment, ...(item.pins ?? []).map((pin) => pin.comment), item.question]
    .map((text) => text?.trim() ?? "")
    .filter((text) => text.length > 0 && !sentTexts.some((sent) => holdsReviewText(sent, text)));
  if (typed.length === 0) return "";
  return [...(item.title ? [`${item.title}:`] : []), ...typed].join("\n");
}

/** Returns whether there was any. */
function moveUnsentTextToComposer(
  threadRef: ScopedThreadRef,
  draft: ReviewDraft | undefined,
  sentTexts: ReadonlyArray<string> = [],
): boolean {
  const unsent = Object.values(draft?.items ?? {}).map((item) => unsentItemText(item, sentTexts));
  if (!unsent.some((text) => text.length > 0)) return false;
  const store = useComposerDraftStore.getState();
  const prompt = store.getComposerDraft(threadRef)?.prompt ?? "";
  store.setPrompt(threadRef, unsent.reduce(carryDisplacedCustomAnswerIntoPrompt, prompt));
  return true;
}

/** Closing a review by hand is no reason to lose what was typed into it. */
export function returnReviewDraftToComposer(threadRef: ScopedThreadRef, requestId: string): void {
  const key = reviewDraftKey(threadRef, requestId);
  const draft = useReviewDraftStore.getState().drafts[key];
  moveUnsentTextToComposer(threadRef, draft);
  useReviewDraftStore.setState(({ drafts }) => {
    const { [key]: _moved, ...rest } = drafts;
    return { drafts: rest };
  });
}

// The agent can also stop, another device can send the last answers, or an app that was away finds
// the review gone. Pasted pictures move with the question attachment drafts they are stored as.
onThreadRequestsResolved((event) => {
  const { environmentId, threadId, pendingRequestIds, unansweredRequestIds } = event;
  const { drafts } = useReviewDraftStore.getState();
  const threadRef = scopeThreadRef(environmentId, threadId);
  for (const requestId of unansweredRequestIds) {
    moveUnsentTextToComposer(threadRef, drafts[reviewDraftKey(threadRef, requestId)]);
  }
  for (const { requestId, sentTexts } of event.answeredRequests) {
    const draft = drafts[reviewDraftKey(threadRef, requestId)];
    if (moveUnsentTextToComposer(threadRef, draft, sentTexts)) tellAnsweredElsewhere(threadRef);
  }
  const retained = pruneResolvedUserInputDrafts(drafts, environmentId, threadId, pendingRequestIds);
  if (retained !== drafts) useReviewDraftStore.setState({ drafts: retained });
});
