import { lazy, Suspense } from "react";

import { DialogWindow } from "../DialogWindow";
import { closeRulesReview, useRulesReviewRequest } from "./rulesReviewStore";

const RulesReviewDialog = lazy(() =>
  import("./RulesReviewDialog").then((module) => ({ default: module.RulesReviewDialog })),
);

/** Hosted once at the root, so chats, Settings and the command palette open the same review. */
export function RulesReviewDialogHost() {
  const request = useRulesReviewRequest((state) => state.request);
  if (request === null) return null;
  return (
    <DialogWindow key={request.key} onWindowClosed={() => closeRulesReview(request.key)}>
      <Suspense fallback={null}>
        <RulesReviewDialog />
      </Suspense>
    </DialogWindow>
  );
}
