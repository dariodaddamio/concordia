import { useShallow } from "zustand/react/shallow";

import { useComposerDraftStore } from "../../composerDraftStore";
import {
  questionAttachmentDraftId,
  useQuestionAttachmentPreparation,
} from "../../questionAttachments";
import type { Review } from "./review.logic";

/** The draft that holds the pictures of an item's comment. */
export function reviewPictureTarget(review: Review, questionId: string) {
  return questionAttachmentDraftId(
    review.threadRef.environmentId,
    review.threadRef.threadId,
    review.requestId,
    questionId,
  );
}

/** How many pictures each item's comment holds, also those still being prepared. */
export function useReviewPictureCounts(review: Review): ReadonlyArray<number> {
  const targets = review.questions.map((question) => reviewPictureTarget(review, question.id));
  const images = useComposerDraftStore(
    useShallow((state) =>
      targets.map((target) => state.draftsByThreadKey[target]?.images.length ?? 0),
    ),
  );
  const preparing = useQuestionAttachmentPreparation(
    useShallow((state) => targets.map((target) => state.counts[target] ?? 0)),
  );
  return images.map((count, index) => count + (preparing[index] ?? 0));
}
