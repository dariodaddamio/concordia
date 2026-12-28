import { T, useMessages } from "gt-react";
import { ListChecksIcon } from "lucide-react";

import { Button } from "../ui/button";
import { type Review, reviewPart, reviewRecordLabel, reviewVerdictSummary } from "./review.logic";
import { openReview } from "./reviewOverlay";

/** Stands in the chat for the numbered text the agent got with the answers. */
export function ReviewRecord({
  review,
  messageId,
}: {
  readonly review: Review;
  readonly messageId: string;
}) {
  const m = useMessages();
  const part = reviewPart(review, messageId);
  return (
    <div className="flex justify-end">
      <div
        data-review-record
        className="flex max-w-[85%] flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl bg-secondary px-4 py-3 text-sm"
      >
        <ListChecksIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0">
          <p className="font-medium">{reviewRecordLabel(part, m)}</p>
          <p className="text-muted-foreground wrap-anywhere">{reviewVerdictSummary(part, m)}</p>
        </div>
        <Button
          size="sm"
          variant="outline"
          onClick={() => openReview(review.threadRef, review.requestId, review)}
        >
          <T>Open review</T>
        </Button>
      </div>
    </div>
  );
}
