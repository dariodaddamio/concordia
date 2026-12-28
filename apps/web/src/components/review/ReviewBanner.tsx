import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@concordia/client-runtime/environment";
import type { ThreadStructure } from "@concordia/client-runtime/state/shell";
import * as DateTime from "effect/DateTime";
import { part, plural, T, useGT } from "gt-react";
import { ListChecksIcon } from "lucide-react";
import { lazy, Suspense, useEffect } from "react";

import { Button } from "../ui/button";
import type { ComposerBannerStackItem } from "../chat/ComposerBannerStack";
import { type Review, reviewItemState } from "./review.logic";
import { reviewDraftKey, useReviewDraft } from "./reviewDrafts";
import { announceWaitingReview, closeReview, openReview, openReviewAtom } from "./reviewOverlay";
import { useReviewPictureCounts } from "./useReviewPictureCounts";

// The viewer brings the diff and file viewers with it, which a chat without a review never needs.
const ReviewDialog = lazy(() => import("./ReviewDialog"));

export function reviewBannerItem(review: Review): ComposerBannerStackItem {
  return {
    id: `review:${review.requestId}`,
    variant: "default",
    icon: <ListChecksIcon />,
    title: <ReviewBannerTitle count={review.questions.length} />,
    description: <ReviewProgress review={review} />,
    actions: (
      <Button size="xs" onClick={() => openReview(review.threadRef, review.requestId)}>
        <T>Open review</T>
      </Button>
    ),
  };
}

function ReviewBannerTitle({ count }: { readonly count: number }) {
  const gt = useGT();
  return gt`${plural(
    { count },
    { one: part`${{ count }} thing to review`, other: part`${{ count }} things to review` },
  )}`;
}

function ReviewProgress({ review }: { readonly review: Review }) {
  const gt = useGT();
  const draft = useReviewDraft(reviewDraftKey(review.threadRef, review.requestId));
  const pictures = useReviewPictureCounts(review);
  const states = review.questions.map((question, index) =>
    reviewItemState(review, question.id, draft.items[question.id], pictures[index] ?? 0),
  );
  const sent = states.filter((state) => state === "sent").length;
  const ready = states.filter((state) => state === "ready").length;
  if (ready > 0) {
    return gt`${plural(
      { ready },
      { one: part`${{ ready }} answer not sent`, other: part`${{ ready }} answers not sent` },
    )}`;
  }
  return sent > 0 ? gt`${{ sent }} sent, the rest is open` : gt`The agent waits for your verdict`;
}

/** The first chat message the agent finished after the user's last question about an item. */
function reviewReply(
  review: Review,
  messages: ThreadStructure["messages"] | undefined,
): string | undefined {
  const window = review.pending?.clarificationWindow;
  if (window === undefined) return undefined;
  const message = messages?.find(
    (candidate) =>
      candidate.role === "assistant" &&
      candidate.text.trim().length > 0 &&
      DateTime.toEpochMillis(candidate.updatedAt) >= window.after &&
      (candidate.id !== window.anchor?.messageId || candidate.text.length > window.anchor.end),
  );
  return message?.text
    .slice(message.id === window.anchor?.messageId ? window.anchor.end : 0)
    .trim();
}

export function ReviewDialogHost({
  threadKey,
  reviews,
  projection,
}: {
  readonly threadKey: string;
  readonly reviews: ReadonlyArray<Review>;
  readonly projection: ThreadStructure | null;
}) {
  const open = useAtomValue(openReviewAtom);
  const waitingId = reviews[0]?.requestId;
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- tells the command palette, which renders outside the chat, that a review waits here
  useEffect(
    () => (waitingId === undefined ? undefined : announceWaitingReview(threadKey, waitingId)),
    [threadKey, waitingId],
  );
  if (open?.threadKey !== threadKey) return null;
  const review = reviews.find(({ requestId }) => requestId === open.requestId) ?? open.closed;
  if (review === undefined || scopedThreadKey(review.threadRef) !== threadKey) return null;
  return (
    <Suspense fallback={null}>
      <ReviewDialog
        key={review.requestId}
        review={review}
        reply={reviewReply(review, projection?.messages)}
        savedModel={projection?.thread.modelSelection}
        onClose={closeReview}
      />
    </Suspense>
  );
}
