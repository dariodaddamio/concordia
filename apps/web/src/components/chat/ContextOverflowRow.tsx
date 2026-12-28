import { thrownErrorMessage } from "@concordia/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@concordia/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type OrchestrationV2ContextOverflowNotice,
  type RunId,
  type ScopedThreadRef,
} from "@concordia/contracts";
import type { TimestampFormat } from "@concordia/contracts/settings";
import { useGT, useMessages } from "gt-react";
import { MapIcon } from "lucide-react";
import { useState } from "react";

import { newMessageId } from "../../lib/utils";
import { useThreadShell } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { InlineButton } from "../ui/button";
import { toastManager } from "../ui/toast";
import { TimelineRowTimestamp } from "./TimelineRowParts";
import { WorkLogRow } from "./WorkLog";

/** What became of a message whose turn no longer fit the context. */
export function ContextOverflowRow({
  notice,
  runId,
  threadRef,
  createdAt,
  timestampFormat,
}: {
  readonly notice: OrchestrationV2ContextOverflowNotice;
  readonly runId: RunId | null;
  readonly threadRef: ScopedThreadRef | null;
  readonly createdAt: string;
  readonly timestampFormat: TimestampFormat;
}) {
  const gt = useGT();
  const { outcome } = notice;
  return (
    <WorkLogRow
      data-v2-item-type="context_overflow"
      wrapLabel
      icon={
        <span className="flex size-4 items-center justify-center text-icon-muted">
          <MapIcon aria-hidden className="block size-4 shrink-0 stroke-2" />
        </span>
      }
      label={
        <span className="wrap-anywhere">
          {outcome === "resent"
            ? gt`The context was full, so your message was sent again in a fresh session.`
            : outcome === "changes_started"
              ? gt`The context was full. The agent had already started to work on your message and may have changed something, so it was not sent again by itself.`
              : gt`Your message did not fit a fresh session either. Shorten it, or split the work into smaller steps.`}
        </span>
      }
      trailing={
        <TimelineRowTimestamp
          createdAt={createdAt}
          timestampFormat={timestampFormat}
          alwaysVisible
        />
      }
    >
      {outcome === "changes_started" && threadRef !== null && runId !== null ? (
        <SendAgain threadRef={threadRef} runId={runId} />
      ) : null}
    </WorkLogRow>
  );
}

/** Offered until the chat has moved on. */
function SendAgain({
  threadRef,
  runId,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly runId: RunId;
}) {
  const gt = useGT();
  const m = useMessages();
  const thread = useThreadShell(threadRef);
  const allowed = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const [pending, setPending] = useState(false);
  if (thread === null || thread.latestRun?.runId !== runId || thread.archivedAt !== null)
    return null;
  const send = async () => {
    setPending(true);
    const result = await startTurn({
      environmentId: threadRef.environmentId,
      input: {
        threadId: threadRef.threadId,
        manualContinuationOfRunId: runId,
        message: { messageId: newMessageId(), role: "user", text: "", attachments: [] },
        runtimeMode: thread.runtimeMode,
        interactionMode: thread.interactionMode,
        dispatchMode: "start",
      },
    });
    setPending(false);
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
    toastManager.add({
      type: "error",
      title: gt`Could not send it again`,
      description:
        thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`An error occurred.`,
    });
  };
  return (
    <div className="ms-7.5 pb-1 text-sm">
      <InlineButton touchTarget="padded" disabled={!allowed || pending} onClick={() => void send()}>
        {gt`Send again in a fresh session`}
      </InlineButton>
    </div>
  );
}
