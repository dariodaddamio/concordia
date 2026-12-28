import { thrownErrorMessage } from "@concordia/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@concordia/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type OrchestrationV2RestartLoss,
  restartLossFlagId,
  type ScopedThreadRef,
} from "@concordia/contracts";
import { msg, useGT, useMessages } from "gt-react";
import { RotateCcwIcon } from "lucide-react";
import { useState } from "react";

import type { MessageResolver } from "../../i18n/messages";
import { newMessageId } from "../../lib/utils";
import { readThreadShell } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { InlineButton } from "../ui/button";
import { toastManager } from "../ui/toast";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";

/** What a restart took from a chat, in one line. */
export function restartLossLine(
  loss: OrchestrationV2RestartLoss,
  resolve: MessageResolver,
): string {
  if (loss.turn === "unsent") {
    return resolve(msg("Concordia restarted before the agent got your message"));
  }
  if (loss.turn === "cut") return resolve(msg("Concordia restarted and cut this turn off"));
  return resolve(msg("Concordia restarted and stopped background work"));
}

const restartLossWork = (loss: OrchestrationV2RestartLoss) =>
  loss.work.map(({ label }) => label).join(", ");

/** The one button that starts again what a restart took. */
export function RestartLossAction({
  threadRef,
  loss,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly loss: OrchestrationV2RestartLoss;
}) {
  const gt = useGT();
  const m = useMessages();
  const allowed = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const resumeQueue = useOrchestrationCommand(threadEnvironment.resumeThreadQueue, {
    reportFailure: false,
  });
  const [pending, setPending] = useState(false);
  const { environmentId, threadId } = threadRef;
  const startAgain = async () => {
    const thread = readThreadShell(threadRef);
    if (thread === null) return;
    setPending(true);
    const result =
      loss.turn === "unsent"
        ? await resumeQueue({ environmentId, input: { threadId } })
        : await startTurn({
            environmentId,
            input: {
              threadId,
              manualContinuationOfRunId: loss.runId,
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
      title: gt`Could not start it again`,
      description:
        thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`An error occurred.`,
    });
  };
  return (
    <InlineButton
      touchTarget="padded"
      disabled={!allowed || pending}
      onClick={() => void startAgain()}
    >
      {loss.turn === "unsent" ? gt`Send now` : gt`Start again`}
    </InlineButton>
  );
}

export function useRestartLossBannerItem(
  threadRef: ScopedThreadRef | null,
  loss: OrchestrationV2RestartLoss | null | undefined,
): ComposerBannerStackItem | null {
  const m = useMessages();
  const gt = useGT();
  const dismiss = useOrchestrationCommand(threadEnvironment.dismissAttentionFlag);
  if (threadRef === null || loss == null || loss.goesOn) return null;
  const work = restartLossWork(loss);
  return {
    id: restartLossFlagId(loss),
    variant: "warning",
    icon: <RotateCcwIcon />,
    title: restartLossLine(loss, m),
    ...(work === "" ? {} : { description: gt`Stopped: ${{ work }}` }),
    actions: (
      <span className="px-1">
        <RestartLossAction key={loss.runId} threadRef={threadRef} loss={loss} />
      </span>
    ),
    dismissLabel: gt`Dismiss`,
    onDismiss: () => {
      void dismiss({
        environmentId: threadRef.environmentId,
        input: { threadId: threadRef.threadId, flagId: restartLossFlagId(loss) },
      });
    },
  };
}
