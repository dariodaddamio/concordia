import type { ProviderMentionSkill } from "@concordia/client-runtime/providerSkills";
import type { ThreadStructure } from "@concordia/client-runtime/state/shell";
import type { ScopedThreadRef } from "@concordia/contracts";
import { clarificationWindows } from "@concordia/client-runtime/state/thread-requests";
import * as DateTime from "effect/DateTime";
import { useMessages } from "gt-react";

import { AnsweredQuestions, type AnsweredQuestionItem } from "./AnsweredQuestion";
import type { ExpandedImagePreview } from "./ExpandedImagePreview";
import { QuestionContextPage } from "./QuestionContextPage";
import {
  clarificationExchanges,
  questionContextParts,
  selectQuestionContext,
} from "./questionContext.logic";
import { QuestionExchanges } from "./QuestionExchanges";
import { useQuestionShows } from "./useQuestionContext";

export interface AnsweredQuestionPageProps {
  readonly threadRef: ScopedThreadRef;
  readonly itemId: string;
  readonly projection: ThreadStructure | null;
  readonly history: Parameters<typeof selectQuestionContext>[0]["history"];
  readonly cwd: string | undefined;
  readonly skills: ReadonlyArray<ProviderMentionSkill> | undefined;
  readonly onLoadWritten: (gapSeamItemId: string | undefined) => void;
  readonly onExpandImage: (preview: ExpandedImagePreview) => void;
}

/** An answered card once more: its questions with the user's answers marked, and their context. */
export function AnsweredQuestionPage({ itemId, projection, ...props }: AnsweredQuestionPageProps) {
  const item = projection?.turnItems.find((candidate) => candidate.id === itemId);
  if (projection === null || item?.type !== "user_input_request") return null;
  return <AnsweredQuestionContent {...props} item={item} projection={projection} />;
}

function AnsweredQuestionContent({
  item,
  projection,
  history,
  threadRef,
  cwd,
  skills,
  onLoadWritten,
  onExpandImage,
}: Omit<AnsweredQuestionPageProps, "itemId" | "projection"> & {
  readonly item: AnsweredQuestionItem;
  readonly projection: ThreadStructure;
}) {
  const resolve = useMessages();
  const written = selectQuestionContext({
    projection,
    history,
    question: {
      requestId: item.requestId,
      createdAt: DateTime.formatIso(item.startedAt ?? item.updatedAt),
    },
  });
  // One show can be about several questions of a card. The page has it once, at the first of them.
  const abouts = item.questions.map(({ about }) => about);
  const shows = useQuestionShows({
    threadRef,
    abouts: [...new Set(abouts.filter((about) => about !== undefined))],
    beforeOrdinal: item.ordinal,
    rows: projection.visibleTurnItems,
    historyGaps: history.gaps,
  });
  const parts = item.questions.flatMap((question, index) =>
    questionContextParts(
      {
        question,
        written: index === 0 ? written : undefined,
        show:
          question.about !== undefined && abouts.indexOf(question.about) === index
            ? shows.get(question.about)
            : undefined,
      },
      resolve,
    ).map((part) => ({ ...part, id: `${index}-${part.id}` })),
  );
  const asked =
    projection.runtimeRequests.find(({ id }) => id === item.requestId)?.clarification ??
    item.previousClarification;
  const exchanges = clarificationExchanges(projection, {
    ...(asked === undefined ? {} : { previousClarification: asked }),
    ...clarificationWindows(
      item,
      item.completedAt === null ? Infinity : DateTime.toEpochMillis(item.completedAt),
    ),
  });
  return (
    <QuestionContextPage
      id={`question-${item.id}`}
      threadRef={threadRef}
      parts={parts}
      question={item.questions[0]?.question ?? ""}
      cwd={cwd}
      skills={skills}
      onLoadWritten={onLoadWritten}
      evidence={{ messages: projection.messages, onExpandImage }}
    >
      <AnsweredQuestions item={item} environmentId={threadRef.environmentId} withAllOptions />
      {exchanges.length > 0 ? (
        <QuestionExchanges
          exchanges={exchanges}
          state="done"
          cwd={cwd}
          threadRef={threadRef}
          skills={skills}
        />
      ) : null}
    </QuestionContextPage>
  );
}
