import type { OrchestrationV2TurnItem, ScopedThreadRef } from "@concordia/contracts";
import { readQuestionAnswer } from "@concordia/shared/questionAnswers";
import { entryById } from "@concordia/shared/reviewCard";
import { T, useGT, useMessages } from "gt-react";
import { ArrowRightIcon, CheckIcon, ChevronDownIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { useAssetUrls } from "../../assets/assetUrls";
import { CAP_CENTERED } from "../../lib/capCentered";
import { cn } from "../../lib/utils";
import { rightPanelHostRef, useRightPanelStore } from "../../rightPanelStore";
import { textDirection } from "../../textDirection";
import { useAnswerState } from "../../state/answerProgress";
import { Button } from "../ui/button";
import { ANSWER_STATES, RetryAnswer } from "./AnswerStatus";
import { optionTexts } from "./questionContext.logic";

export type AnsweredQuestionItem = Extract<OrchestrationV2TurnItem, { type: "user_input_request" }>;
type Question = AnsweredQuestionItem["questions"][number];

/** Longer than this, or with more questions, an answered card folds. */
const LONG_TEXT = 1_600;
const MANY_QUESTIONS = 4;

/** An answered card in the chat: what was asked and answered, and the way to everything else. */
export function AnsweredQuestionCard({
  item,
  threadRef,
  environmentId,
  answerHasOwnMessage,
  onToggle,
}: {
  readonly item: AnsweredQuestionItem;
  /** Null where the chat has no panel of its own, as for a guest. */
  readonly threadRef: ScopedThreadRef | null;
  readonly environmentId: ScopedThreadRef["environmentId"];
  /** The typed text stands in the user's message below. */
  readonly answerHasOwnMessage: boolean;
  /** Before the card changes its height. */
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const [unfolded, setUnfolded] = useState(false);
  const [optionsHere, setOptionsHere] = useState(false);
  const length = item.questions.reduce(
    (sum, question) =>
      sum +
      question.question.length +
      answerOf(item, question).typed.length +
      answerOf(item, question).chosen.reduce(
        (all, option) => all + (option.description?.length ?? 0),
        0,
      ),
    0,
  );
  // Asked on a card an agent waits for, they are in no message of the chat.
  const askedBack =
    (item.responseMode === "tool" || item.questionAnswer === undefined) &&
    item.previousClarification
      ? [...(item.earlierClarifications ?? []), item.previousClarification].map(({ text }) => text)
      : [];
  const folds = length > LONG_TEXT || item.questions.length > MANY_QUESTIONS;
  const host = threadRef === null ? null : rightPanelHostRef(threadRef);
  // A side chat sits in the panel itself, so its options open in place.
  const inPanel = host !== null && host === threadRef;
  const hasMore =
    item.questions.some(({ options, evidence, about }) =>
      Boolean(options.length || evidence?.blocks?.length || about),
    ) || (item.precedingMessages?.length ?? 0) > 0;
  return (
    <div
      data-answered-question-card
      data-thread-find-text="true"
      className="my-1 rounded-xl border border-border/70 px-3.5 py-3 text-sm"
    >
      <div className={cn(folds && !unfolded && "max-h-72 overflow-hidden mask-b-from-80%")}>
        <AnsweredQuestions
          item={item}
          environmentId={environmentId}
          withAllOptions={optionsHere}
          typedElsewhere={answerHasOwnMessage}
        />
        {askedBack.map((text, index) => (
          <p
            // oxlint-disable-next-line react/no-array-index-key -- An answered card's follow-ups no longer change.
            key={index}
            className="mt-2 text-muted-foreground wrap-anywhere"
            dir={textDirection(text)}
          >
            {gt`You asked back: “${{ text }}”`}
          </p>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-1 gap-y-1 empty:hidden">
        {folds ? (
          <Button
            type="button"
            size="xs"
            variant="ghost-muted"
            className="-ms-2 max-sm:min-h-11"
            aria-expanded={unfolded}
            onClick={() => {
              onToggle();
              setUnfolded(!unfolded);
            }}
          >
            <ChevronDownIcon aria-hidden className={cn(unfolded && "rotate-180")} />
            {unfolded ? <T>Fold</T> : <T>Show everything</T>}
          </Button>
        ) : null}
        {!hasMore ? null : inPanel ? (
          <Button
            type="button"
            size="xs"
            variant="ghost-muted"
            className={cn("max-sm:min-h-11", !folds && "-ms-2")}
            onClick={() =>
              useRightPanelStore
                .getState()
                .openAnsweredQuestion(host, item.questions[0]?.header ?? gt`Question`, item.id)
            }
          >
            <T>Options and context</T>
            <ArrowRightIcon aria-hidden className="rtl:rotate-180" />
          </Button>
        ) : (
          <Button
            type="button"
            size="xs"
            variant="ghost-muted"
            className={cn("max-sm:min-h-11", !folds && "-ms-2")}
            aria-expanded={optionsHere}
            onClick={() => {
              onToggle();
              setOptionsHere(!optionsHere);
              setUnfolded(true);
            }}
          >
            <ChevronDownIcon aria-hidden className={cn(optionsHere && "rotate-180")} />
            {optionsHere ? <T>Only my answer</T> : <T>All options</T>}
          </Button>
        )}
      </div>
      {threadRef === null ? null : <AnswerStatus item={item} threadRef={threadRef} />}
    </div>
  );
}

/** What became of the answer, and the way to send it again after its turn broke off. */
function AnswerStatus({
  item,
  threadRef,
}: {
  readonly item: AnsweredQuestionItem;
  readonly threadRef: ScopedThreadRef;
}) {
  const m = useMessages();
  const state = useAnswerState(threadRef, item.requestId);
  if (state === null || item.questionAnswer === undefined) return null;
  const { Icon, tone, label } = ANSWER_STATES[state];
  return (
    <div
      data-answer-state={state}
      className="mt-2 flex min-h-6 flex-wrap items-center gap-x-3 gap-y-1 text-xs"
    >
      <span className={cn("flex items-center gap-1.5", tone)}>
        <Icon aria-hidden className="size-3.5 shrink-0" />
        {m(label)}
      </span>
      <RetryAnswer threadRef={threadRef} requestId={item.requestId} state={state} />
    </div>
  );
}

const answerOf = (item: AnsweredQuestionItem, question: Question) =>
  readQuestionAnswer(question, entryById(item.questionAnswer?.answers, question.id));

/** Each question of a card with the user's answer. */
export function AnsweredQuestions({
  item,
  environmentId,
  withAllOptions,
  typedElsewhere = false,
}: {
  readonly item: AnsweredQuestionItem;
  readonly environmentId: ScopedThreadRef["environmentId"];
  /** Shows the options that were not chosen, too. */
  readonly withAllOptions: boolean;
  readonly typedElsewhere?: boolean;
}) {
  return (
    <div className="space-y-4">
      {item.questions.map((question) => (
        <OneAnswer
          key={question.id}
          item={item}
          question={question}
          environmentId={environmentId}
          withAllOptions={withAllOptions}
          typedElsewhere={typedElsewhere}
        />
      ))}
      {item.questionAnswer === undefined ? (
        <Quiet>
          <T>Closed without an answer.</T>
        </Quiet>
      ) : null}
    </div>
  );
}

function OneAnswer({
  item,
  question,
  environmentId,
  withAllOptions,
  typedElsewhere,
}: {
  readonly item: AnsweredQuestionItem;
  readonly question: Question;
  readonly environmentId: ScopedThreadRef["environmentId"];
  readonly withAllOptions: boolean;
  readonly typedElsewhere: boolean;
}) {
  const { chosen, typed, skipped } = answerOf(item, question);
  const attachments = entryById(item.questionAnswer?.attachmentsByQuestionId, question.id) ?? [];
  const options = question.options.flatMap((option, index) =>
    withAllOptions || chosen.includes(option)
      ? [{ option, position: index + 1, isAnswer: chosen.includes(option) }]
      : [],
  );
  return (
    <div className="space-y-1.5">
      <p
        className="font-medium whitespace-pre-wrap text-foreground wrap-anywhere"
        dir={textDirection(question.question)}
      >
        {question.question}
      </p>
      {options.length > 0 ? (
        <ul className="space-y-1.5">
          {options.map(({ option, position, isAnswer }) => {
            const evidence = question.evidence?.options?.find(
              (entry) => entry.value === (option.value ?? option.label),
            );
            return (
              <li
                key={position}
                className={cn(
                  "flex items-start gap-2 rounded-md",
                  withAllOptions && "px-2 py-1.5",
                  withAllOptions && isAnswer && "bg-primary/8",
                )}
              >
                <span className="flex h-5 w-4 shrink-0 items-center justify-center">
                  {isAnswer ? (
                    <CheckIcon aria-hidden className="size-3.5 text-foreground" />
                  ) : (
                    <span className={cn("text-muted-foreground tabular-nums", CAP_CENTERED)}>
                      {position}
                    </span>
                  )}
                </span>
                <span className={cn("min-w-0 flex-1 leading-snug wrap-anywhere", CAP_CENTERED)}>
                  <span
                    className={cn(isAnswer ? "font-medium text-foreground" : "text-foreground/80")}
                    dir={textDirection(option.label)}
                  >
                    {option.label}
                  </span>
                  {isAnswer && withAllOptions ? (
                    <span className="text-xs text-muted-foreground">
                      {" "}
                      <T>(your answer)</T>
                    </span>
                  ) : null}
                  {optionTexts(option, evidence).map((text) => (
                    <span
                      key={text}
                      className="mt-0.5 block whitespace-pre-wrap text-muted-foreground"
                      dir={textDirection(text)}
                    >
                      {text}
                    </span>
                  ))}
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
      {skipped ? (
        <Quiet>
          <T>You left this question open.</T>
        </Quiet>
      ) : item.questionAnswer !== undefined &&
        chosen.length === 0 &&
        typed === "" &&
        attachments.length === 0 ? (
        <Quiet>
          <T>None selected</T>
        </Quiet>
      ) : null}
      {typed !== "" && !typedElsewhere ? (
        <p
          className="border-s-2 border-border ps-3 whitespace-pre-wrap text-foreground wrap-anywhere"
          dir={textDirection(typed)}
        >
          {typed}
        </p>
      ) : null}
      {attachments.length > 0 ? (
        <AnswerFiles attachments={attachments} environmentId={environmentId} />
      ) : null}
    </div>
  );
}

const Quiet = ({ children }: { readonly children: ReactNode }) => (
  <p className="text-muted-foreground">{children}</p>
);

function AnswerFiles({
  attachments,
  environmentId,
}: {
  readonly attachments: NonNullable<
    AnsweredQuestionItem["questionAnswer"]
  >["attachmentsByQuestionId"][string];
  readonly environmentId: ScopedThreadRef["environmentId"];
}) {
  const urls = useAssetUrls(
    environmentId,
    attachments.map(({ id }) => ({ _tag: "attachment" as const, attachmentId: id })),
  );
  return (
    <div className="flex flex-wrap gap-2">
      {attachments.map((attachment, index) => (
        <a
          key={attachment.id}
          href={urls[index] ?? undefined}
          target="_blank"
          rel="noreferrer"
          className="text-sm underline"
        >
          {attachment.type === "image" && urls[index] ? (
            <img
              src={urls[index]}
              alt={attachment.name}
              className="h-20 max-w-32 rounded object-contain"
            />
          ) : (
            attachment.name
          )}
        </a>
      ))}
    </div>
  );
}
