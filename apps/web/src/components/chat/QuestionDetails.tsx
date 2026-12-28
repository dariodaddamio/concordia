import type { ScopedThreadRef } from "@concordia/contracts";

import { markdownProseDirection } from "~/textDirection";
import { DecisionEvidence, type DecisionEvidenceContext } from "./DecisionEvidence";
import { usePendingUserInputDraft } from "./usePendingThreadRequests";

export interface QuestionDetailsProps {
  readonly threadRef: ScopedThreadRef;
  readonly context: DecisionEvidenceContext;
  readonly supportsQuestionAttachments: boolean;
}

/** What the question in the chat's box asks to look at. The box itself has the answers. */
export function QuestionDetails({
  threadRef,
  context,
  supportsQuestionAttachments,
}: QuestionDetailsProps) {
  const { activePendingProgress: progress } = usePendingUserInputDraft({
    environmentId: threadRef.environmentId,
    activeThreadId: threadRef.threadId,
    activePendingUserInput: context.request,
    supportsQuestionAttachments,
  });
  const question = progress?.activeQuestion;
  if (!question?.evidence?.blocks?.length) return null;
  return (
    <div
      key={question.id}
      dir={markdownProseDirection(question.question)}
      className="@container/decision h-full space-y-5 overflow-y-auto overscroll-contain px-5 py-4 text-sm wrap-anywhere [--chat-composer-attached-surface:var(--background)]"
    >
      <h2 className="sr-only">{question.question}</h2>
      <DecisionEvidence
        evidence={question.evidence}
        compact={false}
        context={context}
        threadRef={threadRef}
      />
    </div>
  );
}
