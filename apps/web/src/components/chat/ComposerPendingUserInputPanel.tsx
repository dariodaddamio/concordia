import {
  type OrchestrationV2UserInputQuestion,
  type RuntimeRequestId,
  type ScopedThreadRef,
} from "@concordia/contracts";
import { markdownProseDirection, textDirection } from "~/textDirection";
import { T, useGT, useLocale } from "gt-react";
import {
  memo,
  use,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { ArrowLeftIcon, ArrowRightIcon, BookOpenTextIcon } from "lucide-react";
import { BackgroundThreadContext } from "./backgroundThread";
import { useStableCallback } from "~/hooks/useStableCallback";
import { type PendingUserInput } from "../../session-logic";
import {
  resolvePendingUserInputAnswer,
  type PendingUserInputDraftAnswer,
} from "@concordia/client-runtime/state/pending-user-input";
import type { ProviderMentionSkill } from "@concordia/client-runtime/providerSkills";
import { derivePendingUserInputProgress } from "../../pendingUserInput";
import { Button } from "../ui/button";
import { CheckboxMark } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Kbd } from "../ui/kbd";
import { cn, isMacPlatform } from "~/lib/utils";
import { isEditableFocused } from "~/lib/editableFocus";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { isInSideChatPane } from "~/lib/sideChatPane";
import { closeLaterItem } from "../../questionAttachments";
import { ComposerBanner } from "./ComposerBanner";
import { StepDetails, useStepAnswer } from "./StepDetails";
import ChatMarkdown from "../ChatMarkdown";
import {
  useHasSoftwareKeyboard,
  useSoftwareKeyboardOpen,
} from "../../hooks/useSoftwareKeyboardOpen";
import { QuestionExchanges, TakeBackButton, type ReplyState } from "./QuestionExchanges";
import { QuestionNavigation, type QuestionPosition } from "./QuestionNavigation";
import { type ClarificationExchange, optionTexts } from "./questionContext.logic";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { observeResize } from "~/lib/observeResize";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useClientSettings } from "../../hooks/useSettings";
import { formatFullTimestamp, parseTimestampDate } from "../../timestampFormat";

type ClarificationPasteHandler = (
  event: ClipboardEvent<HTMLInputElement>,
  insertText: (value: string) => void,
) => void;

/** What there is to know about the question in view, beside the chat or over the card. */
export interface QuestionContextAccess {
  readonly titles: ReadonlyArray<string>;
  readonly pageId: string;
  readonly shown: boolean;
  readonly onToggle: () => void;
  /** Set where there is no room beside the chat: the page then lies over the question. */
  readonly page?: ReactNode;
  readonly onChooseOption: (option: OrchestrationV2UserInputQuestion["options"][number]) => void;
}

/** What the user asked back on the card and what became of it. */
export interface QuestionClarification {
  readonly exchanges: ReadonlyArray<ClarificationExchange>;
  readonly state: ReplyState;
  /** While the last one is on its way to the server. */
  readonly sending?: boolean | undefined;
  readonly stepsRef?: ((host: HTMLElement | null) => void) | undefined;
  readonly onAnswerWithAskedText?: (() => void) | undefined;
}

interface PendingUserInputPanelProps {
  pendingUserInputs: PendingUserInput[];
  clarification?: QuestionClarification | undefined;
  context?: QuestionContextAccess | undefined;
  chatSkills?: ReadonlyArray<ProviderMentionSkill> | undefined;
  cwd: string | undefined;
  threadRef: ScopedThreadRef;
  disabled?: boolean;
  respondingRequestIds: RuntimeRequestId[];
  answers: Record<string, PendingUserInputDraftAnswer>;
  questionIndex: number;
  /** Set while more than one question waits in the chat. */
  navigation?: QuestionPosition | undefined;
  /** Puts the card away when it changes to something else, for a place in the chat to show. */
  chatWantedBy?: string | null | undefined;
  onAskQuestion?: ((questionId: string, text: string) => Promise<boolean>) | undefined;
  /** Set while the question can be left open on purpose. */
  onSkip?: (() => void) | undefined;
  onPasteClarification?: ClarificationPasteHandler | undefined;
  onToggleOption: (questionId: string, optionValue: string) => void;
  onAdvance: () => void;
  onDismiss: (requestId: RuntimeRequestId) => void;
}

export const ComposerPendingUserInputPanel = memo(function ComposerPendingUserInputPanel({
  pendingUserInputs,
  ...props
}: PendingUserInputPanelProps) {
  const prompt = pendingUserInputs[0];
  if (!prompt) return null;
  return <QuestionCard prompt={prompt} {...props} />;
});

function QuestionCard({
  prompt,
  clarification,
  context,
  chatSkills,
  cwd,
  threadRef,
  disabled = false,
  respondingRequestIds,
  answers,
  questionIndex,
  navigation,
  chatWantedBy = null,
  onAskQuestion,
  onSkip,
  onPasteClarification,
  onToggleOption,
  onAdvance,
  onDismiss,
}: Omit<PendingUserInputPanelProps, "pendingUserInputs"> & {
  readonly prompt: PendingUserInput;
}) {
  const gt = useGT();
  const isResponding = respondingRequestIds.includes(prompt.requestId);
  // Message-mode requests remain answerable after their provider turn ends.
  const responseDisabled =
    disabled || isResponding || prompt.responseCapability === "not_resumable";
  const cardRef = useRef<HTMLDivElement>(null);
  const questionTextId = useId();
  const questionCount = prompt.questions.length;
  const progress = derivePendingUserInputProgress(prompt.questions, answers, questionIndex);
  const { activeQuestion } = progress;
  // An agent that asks again under a new id goes on with the same card.
  const activeQuestionKey = activeQuestion
    ? `${prompt.firstRequestId ?? prompt.requestId}:${activeQuestion.id}`
    : undefined;

  const [putAwayQuestionKey, setPutAwayQuestionKey] = useState<string | null>(null);
  const [seenChatWish, setSeenChatWish] = useState(chatWantedBy);
  if (seenChatWish !== chatWantedBy) {
    setSeenChatWish(chatWantedBy);
    if (chatWantedBy !== null && activeQuestionKey !== undefined) {
      setPutAwayQuestionKey(activeQuestionKey);
    }
  }
  const isPutAway = putAwayQuestionKey !== null && putAwayQuestionKey === activeQuestionKey;
  const contextOver = !isPutAway && context?.shown === true ? context.page : undefined;

  const answeredFromOption = useRef<string>(undefined);
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- keeps the DOM focus on the options when Enter on one brought the next question
  useLayoutEffect(() => {
    if (
      answeredFromOption.current === undefined ||
      answeredFromOption.current === activeQuestionKey
    )
      return;
    answeredFromOption.current = undefined;
    cardRef.current?.querySelector<HTMLElement>("[data-decision-option]")?.focus();
  }, [activeQuestionKey]);
  const chooseOption = (questionId: string, optionValue: string) => {
    if (responseDisabled) return;
    const option = activeQuestion?.options.find(
      (candidate) => (candidate.value ?? candidate.label) === optionValue,
    );
    const taken = progress.selectedOptionValues.includes(optionValue);
    onToggleOption(questionId, optionValue);
    if (option && !taken) context?.onChooseOption(option);
  };
  const backgroundThread = use(BackgroundThreadContext);
  // Under its context the question is out of sight, and an answer cannot be changed.
  const takesShortcuts =
    !responseDisabled && !isPutAway && contextOver === undefined && !backgroundThread;
  const shortcutOptionCount =
    activeQuestion && takesShortcuts ? Math.min(activeQuestion.options.length, 9) : 0;
  useQuestionShortcuts({
    cardRef,
    optionCount: shortcutOptionCount,
    onChoose: (index) => {
      const option = activeQuestion?.options[index];
      if (activeQuestion && option) chooseOption(activeQuestion.id, option.value ?? option.label);
    },
    onEnter: takesShortcuts && progress.canAdvance ? onAdvance : undefined,
    onSkip: takesShortcuts ? onSkip : undefined,
  });
  useColumnLimit(cardRef, !isPutAway && activeQuestionKey !== undefined);

  if (!activeQuestion) return null;

  const header =
    activeQuestion.step === undefined
      ? activeQuestion.header
      : activeQuestion.step.kind === "do"
        ? gt({ context: "heading of a step for the user" })`To do`
        : gt({ context: "heading of something for the user to look at" })`To check`;
  const promptDirection = markdownProseDirection(
    prompt.questions
      .flatMap((question) => [
        question.header,
        question.question,
        ...question.options.flatMap((option) => [option.label, option.description ?? ""]),
      ])
      .join(" "),
  );
  // The repeated card may leave out the question it was about; the exchange then stands on the first.
  const exchanges = (clarification?.exchanges ?? []).filter(
    ({ questionId }) =>
      questionId === activeQuestion.id ||
      (progress.questionIndex === 0 && !prompt.questions.some(({ id }) => id === questionId)),
  );
  const askedLast = exchanges.at(-1);
  const takeBack =
    clarification?.onAnswerWithAskedText &&
    askedLast?.questionId === activeQuestion.id &&
    askedLast === clarification.exchanges.at(-1) &&
    activeQuestion.allowCustomAnswer !== false ? (
      <TakeBackButton
        sendsAnswer={questionCount === 1}
        disabled={responseDisabled}
        // Text typed since then would be lost. The button keeps its place, so typing moves nothing.
        hidden={progress.customAnswer.trim() !== ""}
        onClick={clarification.onAnswerWithAskedText}
      />
    ) : null;

  return (
    <div
      ref={cardRef}
      dir={promptDirection}
      data-question-card={isPutAway ? "away" : "expanded"}
      data-pending-user-input-options={shortcutOptionCount > 0 ? shortcutOptionCount : undefined}
      className="flex min-h-0 flex-col"
    >
      <div className="flex shrink-0 items-center pe-2">
        <ComposerBanner.Row
          render={<button type="button" />}
          aria-expanded={!isPutAway}
          title={isPutAway ? gt`Show the question` : gt`Put the question away and read the chat`}
          data-pending-user-input-toggle={isPutAway ? "collapsed" : "expanded"}
          onClick={() => {
            // One for later waits in its list, not above the message box.
            if (prompt.later) closeLaterItem(threadRef);
            else setPutAwayQuestionKey(isPutAway ? null : (activeQuestionKey ?? null));
          }}
          className={cn(
            "min-h-11 min-w-0 flex-1 ps-1 pe-3 py-1.5 sm:min-h-0 sm:ps-4",
            navigation && "pe-0 sm:pe-1",
          )}
        >
          <ComposerBanner.Content>
            <span
              className={cn("truncate text-muted-foreground", isPutAway && "max-w-1/2")}
              dir={textDirection(header)}
            >
              {header}
            </span>
            <ComposerBanner.Separator />
            {isPutAway ? (
              <span
                className="min-w-0 flex-1 truncate text-start text-foreground"
                dir={markdownProseDirection(activeQuestion.question)}
              >
                {activeQuestion.question}
              </span>
            ) : (
              <AskedTime createdAt={prompt.createdAt} />
            )}
          </ComposerBanner.Content>
          <ComposerBanner.Actions className="gap-0">
            <ComposerBanner.ToggleIcon expanded={!isPutAway} />
          </ComposerBanner.Actions>
        </ComposerBanner.Row>
        {navigation ? <QuestionNavigation {...navigation} disabled={isResponding} /> : null}
        {prompt.dismissible ? (
          <SharedTooltipTrigger
            label={gt`Dismiss question without answering`}
            render={
              <ComposerBanner.Dismiss
                type="button"
                aria-label={gt`Dismiss question without answering`}
                disabled={isResponding}
                data-pending-user-input-dismiss
                className="min-h-11 min-w-11 shrink-0 sm:min-h-0 sm:min-w-0"
                onClick={() => onDismiss(prompt.requestId)}
              />
            }
          />
        ) : null}
      </div>
      {isPutAway ? null : (
        <div className="relative flex min-h-0 flex-1 flex-col">
          <div
            // Another question starts at its top.
            key={activeQuestionKey}
            role="region"
            aria-label={header}
            tabIndex={0}
            // The message box takes no text then.
            data-workspace-focus-default={
              activeQuestion.allowCustomAnswer === false ? true : undefined
            }
            inert={contextOver !== undefined}
            // The card moves its own content only when the user does; see `QuestionExchanges`.
            className={cn(
              "min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pt-1 pb-4 outline-none [overflow-anchor:none] wrap-anywhere focus-visible:ring-1 focus-visible:ring-ring/50 focus-visible:ring-inset sm:px-5.5",
              // Out of the flow, so that the card is as tall as the context that lies over it.
              contextOver !== undefined && "invisible absolute inset-0",
            )}
          >
            <CardNotes
              prompt={prompt}
              answers={answers}
              progress={progress}
              navigation={navigation}
              questionIndex={questionIndex}
              skipPossible={onSkip !== undefined}
            />
            <QuestionText
              id={questionTextId}
              prompt={prompt}
              question={activeQuestion.question}
              cwd={cwd}
              threadRef={threadRef}
              align={promptDirection === "rtl" ? "text-right" : "text-left"}
            />
            {answers[activeQuestion.id]?.skipped ? (
              <p role="status" className="mt-2 text-sm text-muted-foreground">
                <T>You left this question open. The agent is told that you skipped it.</T>
              </p>
            ) : null}
            {activeQuestion.evidence?.reason ? (
              <p className="mt-2 text-sm whitespace-pre-wrap text-foreground">
                {activeQuestion.evidence.reason}
              </p>
            ) : null}
            {activeQuestion.step ? (
              <StepDetails step={activeQuestion.step} className="mt-3" />
            ) : null}
            {context ? <ContextRow context={context} /> : null}
            {exchanges.length > 0 ? (
              <SteadyBelow className="mt-4">
                <QuestionExchanges
                  exchanges={exchanges}
                  state={
                    askedLast === clarification?.exchanges.at(-1)
                      ? (clarification?.state ?? "done")
                      : "done"
                  }
                  sending={clarification?.sending === true}
                  stepsRef={clarification?.stepsRef}
                  takeBack={takeBack}
                  cwd={cwd}
                  threadRef={threadRef}
                  skills={chatSkills}
                />
              </SteadyBelow>
            ) : null}
            <QuestionOptions
              question={activeQuestion}
              labelledBy={questionTextId}
              selectedValues={progress.selectedOptionValues}
              shortcutCount={shortcutOptionCount}
              disabled={responseDisabled}
              cwd={cwd}
              threadRef={threadRef}
              onChoose={(value) => chooseOption(activeQuestion.id, value)}
              onAdvance={() => {
                answeredFromOption.current = activeQuestionKey;
                onAdvance();
              }}
            />
            {onAskQuestion && activeQuestion.allowCustomAnswer === false ? (
              <ChoiceOnlyClarification
                key={activeQuestionKey}
                disabled={responseDisabled || clarification?.state === "replying"}
                onAsk={(text) => onAskQuestion(activeQuestion.id, text)}
                onPaste={onPasteClarification}
                onAnswer={onAdvance}
              />
            ) : null}
          </div>
          {contextOver === undefined ? null : (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="shrink-0 border-b border-border/60 px-2 pb-1.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="max-sm:min-h-11"
                  onClick={context?.onToggle}
                >
                  <ArrowLeftIcon aria-hidden className="rtl:rotate-180" />
                  <span className="[text-box:trim-both_cap_alphabetic]">
                    <T>Back to the question</T>
                  </span>
                </Button>
              </div>
              {contextOver}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** What concerns the card as a whole, when it has several questions. */
function CardNotes({
  prompt,
  answers,
  progress,
  navigation,
  questionIndex,
  skipPossible,
}: {
  readonly prompt: PendingUserInput;
  readonly answers: Record<string, PendingUserInputDraftAnswer>;
  readonly progress: ReturnType<typeof derivePendingUserInputProgress>;
  readonly navigation: QuestionPosition | undefined;
  readonly questionIndex: number;
  readonly skipPossible: boolean;
}) {
  const gt = useGT();
  const questionCount = prompt.questions.length;
  if (questionCount < 2) return null;
  // The last question sends every answer, so it says which one is still missing.
  const missingIndex =
    progress.isLastQuestion && progress.canAdvance && !progress.isComplete
      ? prompt.questions.findIndex(
          (question) =>
            question.required !== false &&
            !answers[question.id]?.skipped &&
            resolvePendingUserInputAnswer(question, answers[question.id]) === null,
        )
      : -1;
  const missingPosition =
    missingIndex < 0
      ? null
      : (navigation?.position ?? questionIndex + 1) - questionIndex + missingIndex;
  // One button sends the whole card, also text that was only typed and left behind with the arrows.
  // There before this one has an answer, so that choosing one moves nothing.
  const alsoSent = progress.isLastQuestion
    ? prompt.questions.slice(0, -1).flatMap((question) => {
        const draft = answers[question.id];
        const entry = { id: question.id, header: question.header };
        if (draft?.skipped)
          return [{ ...entry, answer: gt({ context: "a question left open" })`Skipped` }];
        if (resolvePendingUserInputAnswer(question, draft) === null) return [];
        const typed = draft?.customAnswer?.trim();
        // Typed text is quoted, so that a half-finished note stands out.
        const parts = [
          ...question.options
            .filter((option) => draft?.selectedOptionValues?.includes(option.value ?? option.label))
            .map((option) => option.label),
          ...(typed ? [`“${typed}”`] : []),
        ];
        return [{ ...entry, answer: parts.join(", ") || gt`Nothing chosen` }];
      })
    : [];
  return (
    <div className="mb-2 space-y-2 text-xs">
      <p className="text-muted-foreground">
        {missingPosition !== null
          ? gt`Question ${{ position: missingPosition }} still needs an answer.`
          : skipPossible
            ? gt`The answers to these ${{ count: questionCount }} questions are sent together.`
            : gt`This agent needs an answer to each of these ${{ count: questionCount }} questions. They are sent together.`}
      </p>
      {alsoSent.length > 0 ? (
        <dl
          aria-label={gt`Your other answers, sent with this one`}
          className="space-y-0.5 rounded-md bg-secondary/60 px-2 py-1.5"
        >
          {alsoSent.map(({ id, header, answer }) => (
            <div key={id} className="flex min-w-0 gap-1.5">
              <dt className="max-w-2/5 shrink-0 text-muted-foreground">{header}</dt>
              <dd className="min-w-0" dir={textDirection(answer)}>
                {answer}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}

const QUESTION_TEXT_CLASS = "text-lg leading-tight font-bold text-foreground sm:text-xl";

function QuestionText({
  id,
  prompt,
  question,
  cwd,
  threadRef,
  align,
}: {
  readonly id: string;
  readonly prompt: PendingUserInput;
  readonly question: string;
  readonly cwd: string | undefined;
  readonly threadRef: ScopedThreadRef;
  readonly align: string;
}) {
  return (
    <div id={id} className={QUESTION_TEXT_CLASS}>
      {prompt.responseMode === "tool" ? (
        <p className="whitespace-pre-wrap">{question}</p>
      ) : (
        <ChatMarkdown
          text={question}
          parseRawHtml={false}
          loadInlineMedia={false}
          externalLinksOnly
          cwd={cwd}
          threadRef={threadRef}
          lineBreaks
          className={cn(QUESTION_TEXT_CLASS, align)}
        />
      )}
    </div>
  );
}

function ContextRow({ context }: { readonly context: QuestionContextAccess }) {
  const gt = useGT();
  const { shown, titles } = context;
  const titleLine = titles.join(" · ");
  const state = (visible: boolean, content: ReactNode) => (
    // Both words keep their room, so the row stays still when one takes the other's place.
    <span
      aria-hidden={!visible}
      className={cn("col-start-1 row-start-1 flex items-center gap-1", !visible && "invisible")}
    >
      {content}
    </span>
  );
  return (
    <SharedTooltipTrigger
      label={titleLine}
      render={
        <button
          type="button"
          aria-expanded={shown}
          aria-controls={shown ? context.pageId : undefined}
          onClick={context.onToggle}
          className="mt-3 flex min-h-11 w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg border border-border bg-background px-3 text-start text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:min-h-10"
        />
      }
    >
      <BookOpenTextIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span className="shrink-0 font-medium text-foreground [text-box:trim-both_cap_alphabetic]">
        {gt`Context`}
      </span>
      <span
        className="min-w-0 flex-1 truncate text-muted-foreground [text-box:trim-both_cap_alphabetic] supports-[text-box:trim-both_cap_alphabetic]:py-1.5"
        dir="auto"
      >
        {titleLine}
      </span>
      <span className="grid shrink-0 justify-items-end font-medium text-foreground">
        {/* The panel is on the right in every language, so its arrows do not turn around. */}
        {state(
          !shown,
          <>
            <span className="[text-box:trim-both_cap_alphabetic]">
              {gt({ context: "verb, opens the context of a question" })`Show`}
            </span>
            <ArrowRightIcon aria-hidden className="size-4" />
          </>,
        )}
        {state(
          shown,
          <>
            <ArrowLeftIcon aria-hidden className="size-4" />
            <span className="[text-box:trim-both_cap_alphabetic]">
              {gt({ context: "verb, closes the context of a question" })`Hide`}
            </span>
          </>,
        )}
      </span>
    </SharedTooltipTrigger>
  );
}

function QuestionOptions({
  question,
  labelledBy,
  selectedValues,
  shortcutCount,
  disabled,
  cwd,
  threadRef,
  onChoose,
  onAdvance,
}: {
  readonly question: PendingUserInput["questions"][number];
  readonly labelledBy: string;
  readonly selectedValues: ReadonlyArray<string>;
  readonly shortcutCount: number;
  readonly disabled: boolean;
  readonly cwd: string | undefined;
  readonly threadRef: ScopedThreadRef;
  readonly onChoose: (value: string) => void;
  readonly onAdvance: () => void;
}) {
  const stepAnswer = useStepAnswer();
  if (question.options.length === 0) return null;
  const shortcutPrefix = isMacPlatform(navigator.platform) ? "⌥" : "Alt+";
  return (
    <div
      role="group"
      aria-labelledby={labelledBy}
      className="-mx-2 mt-4 space-y-0.5"
      onKeyDown={(event) => {
        if (disabled || !(event.target instanceof HTMLElement)) return;
        const buttons = Array.from(
          event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-decision-option]"),
        );
        const index = buttons.findIndex((button) => button === event.target);
        if (index === -1) return;
        if (
          event.key === "Enter" &&
          !event.repeat &&
          !event.ctrlKey &&
          !event.metaKey &&
          event.target.ariaPressed === "true"
        ) {
          event.preventDefault();
          onAdvance();
          return;
        }
        const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
        if (step === 0) return;
        event.preventDefault();
        buttons[(index + step + buttons.length) % buttons.length]?.focus();
      }}
    >
      {question.options.map((option, index) => {
        const value = option.value ?? option.label;
        const evidence = question.evidence?.options?.find((entry) => entry.value === value);
        const selected = selectedValues.includes(value);
        return (
          <div key={`${question.id}:${value}`}>
            <button
              type="button"
              data-decision-option
              aria-pressed={selected}
              aria-keyshortcuts={index < shortcutCount ? `Alt+${index + 1}` : undefined}
              disabled={disabled}
              onClick={() => onChoose(value)}
              className={cn(
                "flex min-h-11 w-full items-start gap-2.5 rounded-lg px-2 py-2 text-start text-sm leading-snug outline-none transition-colors duration-150 motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:min-h-0",
                selected ? "bg-primary/8" : "hover:bg-muted/40",
                disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer",
              )}
            >
              {/* As high as the name's line, so the marks stay on it. */}
              <span className="flex h-5 shrink-0 items-center gap-2">
                {question.multiSelect ? (
                  <CheckboxMark checked={selected} variant="contrast" />
                ) : (
                  <OptionRadio checked={selected} />
                )}
                {/* The shortcut already says it to a screen reader. */}
                <span aria-hidden className="min-w-3 text-end text-muted-foreground tabular-nums">
                  {index + 1}
                </span>
              </span>
              <span className="min-w-0 flex-1">
                <span className="font-medium text-foreground" dir={textDirection(option.label)}>
                  {question.step ? stepAnswer(question.step) : option.label}
                </span>
                {option.recommended || evidence?.recommended ? (
                  <>
                    {" "}
                    <span className="inline-block text-xs whitespace-nowrap text-muted-foreground">
                      <T>(recommended)</T>
                    </span>
                  </>
                ) : null}
                {/* A step's own text is for clients that do not show what to run or open. */}
                {(question.step ? [] : optionTexts(option, evidence)).map((text) => (
                  <span
                    key={text}
                    className="mt-0.5 block whitespace-pre-wrap text-muted-foreground"
                    dir={textDirection(text)}
                  >
                    {text}
                  </span>
                ))}
              </span>
              {index < shortcutCount ? (
                <span aria-hidden className="hidden h-5 shrink-0 items-center sm:flex">
                  <Kbd>{`${shortcutPrefix}${index + 1}`}</Kbd>
                </span>
              ) : null}
            </button>
            {/* Outside the button, because it can hold links. */}
            {option.preview ? (
              <ChatMarkdown
                text={option.preview}
                parseRawHtml={false}
                loadInlineMedia={false}
                externalLinksOnly
                cwd={cwd}
                threadRef={threadRef}
                lineBreaks
                className="ps-13 pe-2 pb-1.5 text-xs text-foreground/70"
              />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Keeps what stands below it where the user sees it, when it grows or shrinks above the view. With
 * its own start in view, the start stays and the rest moves on, as in a chat.
 */
function SteadyBelow({
  className,
  children,
}: {
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- answers a change of size with the scroll position, before it is painted
  useLayoutEffect(() => {
    const element = ref.current;
    const scroller = element?.closest<HTMLElement>("[role=region]");
    if (!element || !scroller) return;
    let height = element.offsetHeight;
    return observeResize(element, () => {
      const change = element.offsetHeight - height;
      height += change;
      const box = element.getBoundingClientRect();
      const view = scroller.getBoundingClientRect();
      const endWasInView = box.bottom - change <= view.bottom;
      if (change !== 0 && box.top < view.top && endWasInView) scroller.scrollTop += change;
    });
  }, []);
  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}

/** Lets the card grow with its content up to the header of the chat column, and no further. */
function useColumnLimit(cardRef: RefObject<HTMLDivElement | null>, open: boolean) {
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- keeps the card within the measured room above its message box
  useLayoutEffect(() => {
    const card = cardRef.current;
    const area = card
      ?.closest("[data-chat-column]")
      ?.querySelector<HTMLElement>("[data-chat-conversation]");
    const overlay = card?.closest<HTMLElement>("[data-chat-composer-overlay]");
    if (!open || !card || !area || !overlay) return;
    const measure = () => {
      const others = overlay.getBoundingClientRect().height - card.getBoundingClientRect().height;
      const room = area.getBoundingClientRect().height - others;
      card.style.maxHeight = `${Math.max(MIN_CARD_HEIGHT, Math.floor(room))}px`;
    };
    measure();
    const stopObserving = observeResize([area, overlay], measure);
    return () => {
      stopObserving();
      card.style.removeProperty("max-height");
    };
  }, [cardRef, open]);
}

const MIN_CARD_HEIGHT = 160;

function useQuestionShortcuts({
  cardRef,
  optionCount,
  onChoose,
  onEnter,
  onSkip,
}: {
  readonly cardRef: RefObject<HTMLElement | null>;
  readonly optionCount: number;
  readonly onChoose: (index: number) => void;
  /** Answers, where neither the message box nor a control has the key. */
  readonly onEnter: (() => void) | undefined;
  readonly onSkip: (() => void) | undefined;
}) {
  // The panel's own window: a thread pop-out has its own keys and focus.
  const ownerDocument = useOwnerWindow().document;
  const choose = useEffectEvent(onChoose);
  const skip = useEffectEvent(() => onSkip?.());
  const enter = useEffectEvent(() => onEnter?.());
  const canSkip = onSkip !== undefined;
  const takesEnter = onEnter !== undefined;
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- subscribes a document keydown listener for digit shortcuts while a question is answerable
  useEffect(() => {
    if (optionCount === 0 && !canSkip) return;
    const handler = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const { target } = event;
      if (isInSideChatPane(target)) return;
      const popup =
        target instanceof HTMLElement
          ? target.closest(
              '[role="dialog"], [aria-modal="true"], [role="menu"], [role="combobox"], [data-slot$="popup"]',
            )
          : null;
      if (popup && !popup.contains(cardRef.current)) return;
      if (
        takesEnter &&
        event.key === "Enter" &&
        !(event.repeat || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) &&
        (target === ownerDocument.body ||
          (target instanceof HTMLElement && target.matches("[data-question-card] [role=region]")))
      ) {
        event.preventDefault();
        enter();
        return;
      }
      // Where text can be typed a bare digit types, so there only the modifier selects.
      const digit =
        !event.metaKey && !event.ctrlKey && !event.altKey && !isEditableFocused(target)
          ? Number.parseInt(event.key, 10)
          : isEditableFocused(target) && !isComposerEditorElement(target)
            ? Number.NaN
            : shortcutDigit(event);
      if (digit === 0 && canSkip) {
        event.preventDefault();
        if (!event.repeat) skip();
        return;
      }
      if (Number.isNaN(digit) || digit < 1 || digit > optionCount) return;
      event.preventDefault();
      if (!event.repeat) choose(digit - 1);
    };
    ownerDocument.addEventListener("keydown", handler);
    return () => ownerDocument.removeEventListener("keydown", handler);
  }, [cardRef, optionCount, canSkip, takesEnter, ownerDocument]);
}

const wholeMinutesBetween = (start: Date, endMs: number) =>
  Math.max(0, Math.floor((endMs - start.getTime()) / 60_000));

function AskedTime({ createdAt }: { readonly createdAt: string }) {
  const gt = useGT();
  const locale = useLocale();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const now = Date.parse(`${useNowMinute()}:00.000Z`);
  const asked = parseTimestampDate(createdAt);
  if (!asked) return null;
  const minutes = wholeMinutesBetween(asked, now);
  const elapsed =
    minutes >= 1440
      ? new Intl.RelativeTimeFormat(locale).format(-Math.floor(minutes / 1440), "day")
      : minutes >= 60
        ? new Intl.RelativeTimeFormat(locale).format(-Math.floor(minutes / 60), "hour")
        : new Intl.RelativeTimeFormat(locale).format(-minutes, "minute");
  const exact = formatFullTimestamp(createdAt, timestampFormat);
  const label = minutes === 0 ? gt`Asked just now` : gt`Asked ${{ time: elapsed }}`;
  return (
    <SharedTooltipTrigger
      label={exact}
      render={
        <time
          dateTime={createdAt}
          className="min-w-0 shrink-0 truncate text-xs text-muted-foreground"
        >
          <span aria-hidden>{label}</span>
          <span className="sr-only">{gt`Asked ${{ time: exact }}`}</span>
        </time>
      }
    />
  );
}

function ChoiceOnlyClarification({
  disabled,
  onAsk,
  onAnswer,
  onPaste,
}: {
  readonly disabled: boolean;
  readonly onAsk: (text: string) => Promise<boolean>;
  readonly onAnswer: () => void;
  readonly onPaste?: ClarificationPasteHandler | undefined;
}) {
  const gt = useGT();
  const softwareKeyboardOpen = useSoftwareKeyboardOpen();
  const hasSoftwareKeyboard = useHasSoftwareKeyboard();
  const [text, setText] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const restoreFocusAfterAsk = useRef(false);
  const restoreFocus = useStableCallback(() => {
    const input = inputRef.current;
    if (!restoreFocusAfterAsk.current || !input || input.disabled) return;
    restoreFocusAfterAsk.current = false;
    input.focus();
  });
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- restores DOM focus when the submitted Ask field can be focused again
  useLayoutEffect(() => {
    if (!disabled) restoreFocus();
  }, [disabled, restoreFocus]);
  const canAsk = !disabled && text.trim().length > 0;
  const ask = async () => {
    if (await onAsk(text)) {
      setText((current) => (current === text ? "" : current));
      restoreFocusAfterAsk.current = true;
      restoreFocus();
    }
  };
  return (
    <div className="mt-3 flex items-center gap-2">
      <Input
        ref={inputRef}
        data-decision-clarification-editor
        value={text}
        className="min-h-11 min-w-0 sm:min-h-0"
        aria-label={gt`Ask before deciding`}
        placeholder={gt`Ask before deciding`}
        maxLength={2000}
        disabled={disabled}
        onChange={(event) => setText(event.target.value)}
        onPaste={(event) => {
          const input = event.currentTarget;
          const start = input.selectionStart ?? text.length;
          const end = input.selectionEnd ?? start;
          onPaste?.(event, (inserted) => {
            setText((text.slice(0, start) + inserted + text.slice(end)).slice(0, 2000));
          });
        }}
        onKeyDown={(event) => {
          if (
            event.key !== "Enter" ||
            event.nativeEvent.isComposing ||
            event.nativeEvent.keyCode === 229 ||
            event.repeat ||
            event.shiftKey ||
            event.altKey
          )
            return;
          event.preventDefault();
          event.stopPropagation();
          if (event.ctrlKey || event.metaKey) return onAnswer();
          if (softwareKeyboardOpen || (hasSoftwareKeyboard && event.code === "")) return;
          if (text.trim().length === 0) onAnswer();
          else if (canAsk) void ask();
        }}
      />
      <Button
        type="button"
        aria-keyshortcuts="Enter"
        variant="outline"
        className="min-h-11 sm:min-h-0"
        disabled={!canAsk}
        onClick={() => void ask()}
      >
        <T>Ask</T>
        <Kbd aria-hidden className="hidden md:inline-flex">
          Enter
        </Kbd>
      </Button>
    </div>
  );
}

// Drawn with ui/radio-group's look instead of using its Radio: a radio cannot take a choice back,
// and its arrow keys choose.
function OptionRadio({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "relative inline-flex size-4.5 shrink-0 items-center justify-center rounded-full border border-foreground/55 bg-background not-dark:bg-clip-padding sm:size-4 dark:bg-input/32",
        checked ? "shadow-none" : "shadow-xs/5",
      )}
    >
      {checked ? (
        <span className="-inset-px absolute flex items-center justify-center rounded-full bg-primary before:size-2 before:rounded-full before:bg-primary-foreground sm:before:size-1.5 forced-colors:bg-[Highlight]" />
      ) : null}
    </span>
  );
}

function isComposerEditorElement(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    !isInSideChatPane(target) &&
    target.closest('[data-testid="composer-editor"], [data-decision-clarification-editor]') !== null
  );
}

// Option+digit, plus Control+digit on macOS; the digit comes from event.code. Numpad is excluded
// (Alt+numpad enters character codes on Windows). On macOS, Option+digit that types printable
// ASCII (UK `#`, German `[`) keeps typing; AZERTY Alt+Digit1 reports `&` off macOS and still picks.
function shortcutDigit(event: globalThis.KeyboardEvent): number {
  if (event.metaKey || event.shiftKey) return Number.NaN;
  const isMac = isMacPlatform(navigator.platform);
  const optionDigit = event.altKey && !event.ctrlKey;
  const controlDigit = event.ctrlKey && !event.altKey && isMac;
  if (!optionDigit && !controlDigit) return Number.NaN;
  if (optionDigit && isMac && /^[!-/:-~]$/.test(event.key)) return Number.NaN;
  const match = /^Digit([0-9])$/.exec(event.code);
  return match ? Number(match[1]) : Number.NaN;
}
