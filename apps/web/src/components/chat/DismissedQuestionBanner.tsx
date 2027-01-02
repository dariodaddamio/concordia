import {
  AuthOrchestrationOperateScope,
  type OrchestrationV2AppThread,
  type RuntimeRequestId,
  type ScopedThreadRef,
} from "@concordia/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@concordia/client-runtime/state/runtime";
import { thrownErrorMessage } from "@concordia/client-runtime/errors";
import { scopedThreadKey } from "@concordia/client-runtime/environment";
import { useGT, useMessages } from "gt-react";
import { InboxIcon } from "lucide-react";
import { useState } from "react";

import {
  choosePendingUserInput,
  forgetClosedCard,
  useClosedCards,
} from "../../questionAttachments";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { InlineButton } from "../ui/button";
import { toastManager } from "../ui/toast";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";

export const DISMISSED_QUESTION_BANNER_ID = "dismissed-question";

/**
 * Stands where the card of an item for later was, until the user undoes closing it or closes this.
 * The card closed before it follows then.
 */
export function useDismissedQuestionBannerItem(
  threadRef: ScopedThreadRef | null,
  thread: Pick<OrchestrationV2AppThread, "id" | "laterItems"> | undefined,
): ComposerBannerStackItem | null {
  const gt = useGT();
  const closed = useClosedCards((cards) =>
    threadRef === null ? undefined : cards[scopedThreadKey(threadRef)],
  );
  if (threadRef === null || thread?.id !== threadRef.threadId) return null;
  const dismissed = thread.laterItems?.filter((entry) => entry.dismissedAt !== undefined);
  const requestId = closed?.findLast((id) => dismissed?.some((entry) => entry.requestId === id));
  const item = dismissed?.find((entry) => entry.requestId === requestId);
  if (item === undefined) return null;
  return {
    id: DISMISSED_QUESTION_BANNER_ID,
    variant: "default",
    icon: <InboxIcon />,
    title: gt`You dismissed: ${{ what: item.prompt }}`,
    actions: (
      <span className="px-1">
        <UndoDismissal key={item.requestId} threadRef={threadRef} requestId={item.requestId} />
      </span>
    ),
    dismissLabel: gt`Dismiss`,
    onDismiss: () => forgetClosedCard(threadRef, item.requestId),
  };
}

function UndoDismissal({
  threadRef,
  requestId,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly requestId: RuntimeRequestId;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, threadId } = threadRef;
  const allowed = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const restore = useOrchestrationCommand(threadEnvironment.restoreLaterItem);
  const [restoring, setRestoring] = useState(false);
  return (
    <InlineButton
      touchTarget="padded"
      disabled={!allowed || restoring}
      onClick={() => {
        setRestoring(true);
        void restore({ environmentId, input: { threadId, requestId } }).then((result) => {
          setRestoring(false);
          if (result._tag === "Success") {
            forgetClosedCard(threadRef, requestId);
            // Its card opens again, not only its line in the list. Before this, choosing it would
            // hide another open card for one that may not come back.
            choosePendingUserInput(threadRef, requestId);
            return;
          }
          if (isAtomCommandInterrupted(result)) return;
          toastManager.add({
            type: "error",
            title: gt`Could not bring the card back`,
            description: thrownErrorMessage(squashAtomCommandFailure(result), m),
          });
        });
      }}
    >
      {gt`Undo`}
    </InlineButton>
  );
}
