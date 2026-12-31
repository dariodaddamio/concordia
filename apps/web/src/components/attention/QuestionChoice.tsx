import { thrownErrorMessage } from "@concordia/client-runtime/errors";
import type { LaterEntry } from "@concordia/client-runtime/state/attention";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@concordia/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type OrchestrationV2UserStep,
  type RuntimeRequestId,
  type ScopedThreadRef,
} from "@concordia/contracts";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { useStepAnswer } from "../chat/StepDetails";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

/** The answers of a plain question or a step; one click sends. */
export function QuestionChoice({
  threadRef: { environmentId, threadId },
  requestId,
  choice,
  step,
  question,
  onSayMore,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly requestId: RuntimeRequestId;
  readonly choice: NonNullable<LaterEntry["item"]["choice"]>;
  readonly step: Pick<OrchestrationV2UserStep, "kind"> | null;
  readonly question: string;
  /** Opens the card, where the user can type. */
  readonly onSayMore: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const stepAnswer = useStepAnswer();
  const allowed = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const respond = useOrchestrationCommand(threadEnvironment.respondToUserInput, {
    reportFailure: false,
  });
  const [answer, setAnswer] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const send = async (label: string) => {
    if (answer !== null) return;
    setAnswer(label);
    setError(null);
    const result = await respond({
      environmentId,
      input: { threadId, requestId, answers: { [choice.questionId]: label } },
    });
    // The row stays as sent until the server takes the question away.
    if (result._tag === "Success") return;
    setAnswer(null);
    if (isAtomCommandInterrupted(result)) return;
    setError(
      thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`Failed to submit user input.`,
    );
  };
  return (
    <div className="flex flex-col gap-1">
      <div role="group" aria-label={question} className="flex flex-wrap gap-1.5">
        {choice.options.map(({ label, description }) => (
          <SharedTooltipTrigger
            key={label}
            render={<span className="flex" />}
            label={description}
            side="bottom"
          >
            <Button
              size="xs"
              variant={answer === label ? "secondary" : "outline"}
              aria-description={description}
              disabled={!allowed || answer !== null}
              onClick={() => void send(label)}
            >
              {step === null ? label : stepAnswer(step)}
            </Button>
          </SharedTooltipTrigger>
        ))}
        {step?.kind === "check" ? (
          <Button size="xs" variant="ghost-muted" disabled={answer !== null} onClick={onSayMore}>
            <T>Say what to change</T>
          </Button>
        ) : null}
      </div>
      {error === null ? null : (
        <p role="alert" className="text-destructive-foreground text-xs">
          {error}
        </p>
      )}
    </div>
  );
}
