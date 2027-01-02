import { thrownErrorMessage } from "@concordia/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@concordia/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type OrchestrationV2AnswerState,
  type RuntimeRequestId,
  type ScopedThreadRef,
} from "@concordia/contracts";
import { msg, T, useGT, useMessages } from "gt-react";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CirclePauseIcon,
  CircleSlashIcon,
  ClockIcon,
  type LucideIcon,
  RotateCcwIcon,
  SendIcon,
} from "lucide-react";
import { useState } from "react";

import { useEnvironment } from "../../state/environments";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { Button } from "../ui/button";

/** What became of an answer. The turn's end is all that is known, so no label promises success. */
export const ANSWER_STATES: Record<
  OrchestrationV2AnswerState,
  { readonly Icon: LucideIcon; readonly tone: string; readonly label: string }
> = {
  sent: { Icon: SendIcon, tone: "text-muted-foreground", label: msg("Sent") },
  queued: {
    Icon: ClockIcon,
    tone: "text-muted-foreground",
    label: msg("Sent, waits in the queue"),
  },
  working: { Icon: CircleDashedIcon, tone: "text-info-foreground", label: msg("Being worked on") },
  ended: {
    Icon: CircleCheckIcon,
    tone: "text-muted-foreground",
    label: msg("Finished: the agent's turn is over"),
  },
  failed: {
    Icon: CircleAlertIcon,
    tone: "text-error-foreground",
    label: msg("Failed: the agent's turn broke off"),
  },
  stopped: {
    Icon: CirclePauseIcon,
    tone: "text-warning-foreground",
    label: msg("Stopped before the agent's turn was over"),
  },
  unsent: {
    Icon: CircleSlashIcon,
    tone: "text-warning-foreground",
    label: msg("Taken back before the agent got it"),
  },
};

const canRetry = (state: OrchestrationV2AnswerState) =>
  state === "failed" || state === "stopped" || state === "unsent";

/** Gives the agent the same answer again. Nothing to show where that is not possible. */
export function RetryAnswer({
  threadRef: { environmentId, threadId },
  requestId,
  state,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly requestId: RuntimeRequestId;
  readonly state: OrchestrationV2AnswerState;
}) {
  const gt = useGT();
  const m = useMessages();
  const machine = useEnvironment(environmentId);
  const allowed = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const resend = useOrchestrationCommand(threadEnvironment.resendAnswer, { reportFailure: false });
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!canRetry(state) || machine?.serverConfig?.environment.capabilities.answerResend !== true) {
    return null;
  }
  const retry = async () => {
    setSending(true);
    setError(null);
    const result = await resend({ environmentId, input: { threadId, requestId } });
    setSending(false);
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
    setError(thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`An error occurred.`);
  };
  return (
    <>
      <Button
        size="xs"
        variant="outline"
        disabled={!allowed || sending || machine.connection.phase !== "connected"}
        onClick={() => void retry()}
      >
        <RotateCcwIcon aria-hidden />
        <T>Try again</T>
      </Button>
      {error === null ? null : (
        <p role="alert" className="text-destructive-foreground text-xs">
          {error}
        </p>
      )}
    </>
  );
}
