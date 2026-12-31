import {
  AuthOrchestrationOperateScope,
  type LaterItemState,
  type OrchestrationV2TurnItem,
  type ScopedThreadRef,
} from "@concordia/contracts";
import { T, useGT } from "gt-react";
import { InboxIcon } from "lucide-react";
import { useState } from "react";

import { showPendingUserInputQuestion } from "../../questionAttachments";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { Button } from "../ui/button";
import { WorkLogRow } from "./WorkLog";

/** Where the agent left something for when the user has time, and the way to it from the chat. */
export function LaterItemRow({
  item,
  state,
  threadRef,
}: {
  readonly item: Extract<OrchestrationV2TurnItem, { type: "user_input_request" }>;
  readonly state: LaterItemState;
  /** Null for a guest, who cannot answer. */
  readonly threadRef: ScopedThreadRef | null;
}) {
  const gt = useGT();
  const what = item.questions.map(({ question }) => question).join(" / ");
  const label =
    state === "open"
      ? gt`When you have time: ${{ what }}`
      : state === "dismissed"
        ? gt`You dismissed: ${{ what }}`
        : state === "withdrawn"
          ? gt`No longer needed: ${{ what }}`
          : gt`Done by itself: ${{ what }}`;
  return (
    <WorkLogRow
      icon={<InboxIcon aria-hidden className="size-4 text-muted-foreground" />}
      wrapLabel
      label={<span dir="auto">{label}</span>}
      trailing={
        threadRef === null ? null : state === "open" ? (
          <Button
            size="xs"
            variant="ghost-muted"
            onClick={() => showPendingUserInputQuestion(threadRef, item.requestId, 0)}
          >
            {gt({ context: "verb, opens a question or a step" })`Open`}
          </Button>
        ) : state === "dismissed" ? (
          <RestoreButton threadRef={threadRef} requestId={item.requestId} />
        ) : null
      }
    />
  );
}

function RestoreButton({
  threadRef: { environmentId, threadId },
  requestId,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly requestId: Extract<OrchestrationV2TurnItem, { type: "user_input_request" }>["requestId"];
}) {
  const allowed = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const restore = useOrchestrationCommand(threadEnvironment.restoreLaterItem);
  const [restoring, setRestoring] = useState(false);
  return (
    <Button
      size="xs"
      variant="ghost-muted"
      disabled={!allowed || restoring}
      onClick={() => {
        setRestoring(true);
        void restore({ environmentId, input: { threadId, requestId } }).then(() =>
          setRestoring(false),
        );
      }}
    >
      <T>Bring back</T>
    </Button>
  );
}
