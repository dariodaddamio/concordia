import { type RuntimeRequestId, type ScopedThreadRef } from "@concordia/contracts";
import { markdownProseDirection, textDirection } from "~/textDirection";
import { T, useGT, useLocale } from "gt-react";
import {
  Fragment,
  memo,
  use,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ClipboardEvent,
} from "react";
import { flushSync } from "react-dom";
import { BackgroundThreadContext } from "./backgroundThread";
import { useStableCallback } from "~/hooks/useStableCallback";
import { type PendingUserInput } from "../../session-logic";
import {
  resolvePendingUserInputAnswer,
  takesOptionsWithText,
  type PendingUserInputDraftAnswer,
} from "@concordia/client-runtime/state/pending-user-input";
import { derivePendingUserInputProgress } from "../../pendingUserInput";
import { Button } from "../ui/button";
import { CheckboxMark } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Kbd } from "../ui/kbd";
import { cn, isMacPlatform } from "~/lib/utils";
import { isEditableFocused } from "~/lib/editableFocus";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { isInSideChatPane } from "~/lib/sideChatPane";
import { ComposerBanner } from "./ComposerBanner";
import { DecisionEvidence, type DecisionEvidenceContext } from "./DecisionEvidence";
import ChatMarkdown from "../ChatMarkdown";
import {
  useHasSoftwareKeyboard,
  useSoftwareKeyboardOpen,
} from "../../hooks/useSoftwareKeyboardOpen";
import { ChevronsUpDownIcon, PanelRightIcon } from "lucide-react";
import { DecisionMoreButton, DecisionScroll } from "./DecisionScroll";
import { optionTexts, questionHasDetails, shownOptionTexts } from "./questionDetails.logic";
import type { ProviderMentionSkill } from "@concordia/client-runtime/providerSkills";
import { QuestionContextNote } from "./QuestionContextNote";
import { QuestionNavigation, type QuestionPosition } from "./QuestionNavigation";
import type { QuestionContext } from "./questionContext.logic";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { observeResize } from "~/lib/observeResize";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useClientSettings } from "../../hooks/useSettings";
import { formatFullTimestamp, parseTimestampDate } from "../../timestampFormat";

type ClarificationPasteHandler = (
  event: ClipboardEvent<HTMLInputElement>,
  insertText: (value: string) => void,
) => void;

interface PendingUserInputPanelProps {
  pendingUserInputs: PendingUserInput[];
  clarificationReplies?: ReadonlyArray<string> | undefined;
  onAnswerWithAskedText?: (() => void) | undefined;
  questionContext?: QuestionContext | undefined;
  chatSkills?: ReadonlyArray<ProviderMentionSkill> | undefined;
  onLoadQuestionContext?: ((gapSeamItemId: string | undefined) => void) | undefined;
  onOpenQuestionContext?: (() => void) | undefined;
  decisionEvidenceContext?: DecisionEvidenceContext | undefined;
  cwd: string | undefined;
  threadRef: ScopedThreadRef;
  disabled?: boolean;
  respondingRequestIds: RuntimeRequestId[];
  answers: Record<string, PendingUserInputDraftAnswer>;
  questionIndex: number;
  /** Set while more than one question waits in the chat. */
  navigation?: QuestionPosition | undefined;
  explicitAnswer?: boolean;
  onAskQuestion?: ((questionId: string, text: string) => Promise<boolean>) | undefined;
  /** Set while the question can be left open on purpose. */
  onSkip?: (() => void) | undefined;
  onPasteClarification?: ClarificationPasteHandler | undefined;
  /** False when the option could not be taken; the panel then neither selects nor advances. */
  onToggleOption: (questionId: string, optionValue: string) => boolean;
  onAdvance: () => void;
  onDismiss: (requestId: RuntimeRequestId) => void;
}

export const ComposerPendingUserInputPanel = memo(function ComposerPendingUserInputPanel({
  pendingUserInputs,
  clarificationReplies,
  onAnswerWithAskedText,
  questionContext,
  chatSkills,
  onLoadQuestionContext,
  onOpenQuestionContext,
  decisionEvidenceContext,
  cwd,
  threadRef,
  disabled = false,
  respondingRequestIds,
  answers,
  questionIndex,
  navigation,
  explicitAnswer = false,
  onAskQuestion,
  onSkip,
  onPasteClarification,
  onToggleOption,
  onAdvance,
  onDismiss,
}: PendingUserInputPanelProps) {
  if (pendingUserInputs.length === 0) return null;
  const activePrompt = pendingUserInputs[0];
  if (!activePrompt) return null;

  return (
    <ComposerPendingUserInputCard
      key={activePrompt.requestId}
      prompt={activePrompt}
      clarificationReplies={clarificationReplies}
      onAnswerWithAskedText={onAnswerWithAskedText}
      questionContext={questionContext}
      chatSkills={chatSkills}
      onLoadQuestionContext={onLoadQuestionContext}
      onOpenQuestionContext={onOpenQuestionContext}
      decisionEvidenceContext={decisionEvidenceContext}
      cwd={cwd}
      threadRef={threadRef}
      disabled={disabled}
      isResponding={respondingRequestIds.includes(activePrompt.requestId)}
      answers={answers}
      questionIndex={questionIndex}
      navigation={navigation}
      explicitAnswer={explicitAnswer}
      onAskQuestion={onAskQuestion}
      onSkip={onSkip}
      onPasteClarification={onPasteClarification}
      onToggleOption={onToggleOption}
      onAdvance={onAdvance}
      onDismiss={onDismiss}
    />
  );
});

const ComposerPendingUserInputCard = memo(function ComposerPendingUserInputCard({
  prompt,
  clarificationReplies,
  onAnswerWithAskedText,
  questionContext,
  chatSkills,
  onLoadQuestionContext,
  onOpenQuestionContext,
  decisionEvidenceContext,
  cwd,
  threadRef,
  disabled,
  isResponding,
  answers,
  questionIndex,
  navigation,
  explicitAnswer = false,
  onAskQuestion,
  onSkip,
  onPasteClarification,
  onToggleOption,
  onAdvance,
  onDismiss,
}: {
  prompt: PendingUserInput;
  clarificationReplies?: ReadonlyArray<string> | undefined;
  onAnswerWithAskedText?: (() => void) | undefined;
  questionContext?: QuestionContext | undefined;
  chatSkills?: ReadonlyArray<ProviderMentionSkill> | undefined;
  onLoadQuestionContext?: ((gapSeamItemId: string | undefined) => void) | undefined;
  onOpenQuestionContext?: (() => void) | undefined;
  decisionEvidenceContext?: DecisionEvidenceContext | undefined;
  cwd: string | undefined;
  threadRef: ScopedThreadRef;
  disabled: boolean;
  isResponding: boolean;
  answers: Record<string, PendingUserInputDraftAnswer>;
  questionIndex: number;
  /** Set while more than one question waits in the chat. */
  navigation?: QuestionPosition | undefined;
  explicitAnswer?: boolean;
  onAskQuestion?: ((questionId: string, text: string) => Promise<boolean>) | undefined;
  /** Set while the question can be left open on purpose. */
  onSkip?: (() => void) | undefined;
  onPasteClarification?: ClarificationPasteHandler | undefined;
  onToggleOption: (questionId: string, optionValue: string) => boolean;
  onAdvance: () => void;
  onDismiss: (requestId: RuntimeRequestId) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  // Message-mode requests remain answerable after their provider turn ends.
  const canRespond = prompt.responseCapability !== "not_resumable";
  const responseDisabled = disabled || isResponding || !canRespond;
  const autoAdvanceTimerRef = useRef<number | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const optionsRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [bodyCut, setBodyCut] = useState(false);
  const measureBody = useStableCallback(() => {
    const body = bodyRef.current;
    if (body) setBodyCut(body.scrollHeight - body.clientHeight - body.scrollTop > 2);
  });
  const questionTextId = useId();
  const questionCount = prompt.questions.length;
  const advance = useStableCallback(onAdvance);
  const [optimisticSingleSelect, setOptimisticSingleSelect] = useState<{
    questionId: string;
    optionValue: string;
  } | null>(null);
  const [taller, setTaller] = useState(false);
  const [evidenceCut, setEvidenceCut] = useState(false);
  const [focusedChoice, setFocusedChoice] = useState<string | null>(null);
  const [expandedMobileQuestionId, setExpandedMobileQuestionId] = useState<string | null>(null);
  const [collapsedQuestionId, setCollapsedQuestionId] = useState<string | null>(null);
  // Keep question identity stable for its shortcut listener.
  const progress = derivePendingUserInputProgress(prompt.questions, answers, questionIndex);
  const activeQuestion = progress.activeQuestion;
  const textReplacesOptions =
    progress.customAnswer.trim().length > 0 &&
    !(activeQuestion && takesOptionsWithText(activeQuestion));
  // Read before later hooks to preserve the question's compiler cache.
  const draftSelectedOptions = activeQuestion?.options.map(
    (option) =>
      !textReplacesOptions && progress.selectedOptionValues.includes(option.value ?? option.label),
  );
  const isCollapsed = collapsedQuestionId !== null && collapsedQuestionId === activeQuestion?.id;

  if (
    optimisticSingleSelect &&
    activeQuestion &&
    !activeQuestion.multiSelect &&
    (optimisticSingleSelect.questionId !== activeQuestion.id ||
      (!textReplacesOptions &&
        progress.selectedOptionValues.includes(optimisticSingleSelect.optionValue)))
  ) {
    setOptimisticSingleSelect(null);
  }

  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- clears the auto-advance timer when the question changes, input is disabled, or the panel unmounts
  useEffect(() => {
    const clearAutoAdvance = () => {
      if (autoAdvanceTimerRef.current !== null) {
        window.clearTimeout(autoAdvanceTimerRef.current);
        autoAdvanceTimerRef.current = null;
      }
    };
    if (disabled || activeQuestion?.id === undefined) clearAutoAdvance();
    return clearAutoAdvance;
  }, [activeQuestion?.id, disabled]);

  const activeQuestionId = activeQuestion?.id;
  const showAbout = useStableCallback((optionValue?: string) => {
    if (activeQuestion?.about === undefined) return;
    const shows = activeQuestion.options.find(
      (option) => (option.value ?? option.label) === optionValue,
    )?.shows;
    if (optionValue !== undefined && shows === undefined) return;
    decisionEvidenceContext?.onShowAbout?.(prompt.requestId, activeQuestion, shows);
  });
  const details =
    activeQuestion && questionHasDetails(activeQuestion)
      ? decisionEvidenceContext?.details
      : undefined;
  const detailsBeside = details !== undefined;
  const presentQuestion = useStableCallback((withDetails: boolean) => {
    if (!activeQuestion) return;
    // What an option means is worth more than its long text, so it goes in front.
    const optionsShow = activeQuestion.options.some((option) => option.shows !== undefined);
    if (!optionsShow) showAbout();
    if (withDetails) details?.present(prompt.requestId, activeQuestion);
    else decisionEvidenceContext?.details?.retire();
    if (optionsShow) showAbout();
  });
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- puts a new question's details, and what it is about, beside the chat
  useEffect(() => {
    if (activeQuestionId !== undefined) presentQuestion(detailsBeside);
  }, [activeQuestionId, detailsBeside, presentQuestion]);

  // The panel's own window: a thread pop-out has its own keys and focus.
  const ownerDocument = useOwnerWindow().document;

  const handleOptionSelection = (questionId: string, optionValue: string) => {
    if (disabled || isResponding) return;
    showAbout(optionValue);
    if (activeQuestion?.multiSelect || explicitAnswer) {
      onToggleOption(questionId, optionValue);
      return;
    }
    if (!onToggleOption(questionId, optionValue)) return;
    setOptimisticSingleSelect({ questionId, optionValue });
    if (autoAdvanceTimerRef.current !== null) {
      window.clearTimeout(autoAdvanceTimerRef.current);
    }
    autoAdvanceTimerRef.current = window.setTimeout(() => {
      autoAdvanceTimerRef.current = null;
      const hadFocus = optionsRef.current?.contains(ownerDocument.activeElement) ?? false;
      flushSync(advance);
      // The next question's options replace the focused one, so focus would fall to <body>.
      const options = optionsRef.current;
      if (!hadFocus || !options || options.contains(ownerDocument.activeElement)) return;
      (
        options.querySelector<HTMLElement>('[aria-pressed="true"]') ??
        options.querySelector<HTMLElement>("button")
      )?.focus();
    }, 200);
  };

  const selectOptionFromShortcut = useEffectEvent(handleOptionSelection);
  const skipFromShortcut = useEffectEvent(() => onSkip?.());
  const backgroundThread = use(BackgroundThreadContext);
  const shortcutOptionCount =
    activeQuestion && !responseDisabled && !isCollapsed && !backgroundThread
      ? Math.min(activeQuestion.options.length, 9)
      : 0;
  const skipShortcut =
    onSkip !== undefined && !responseDisabled && !isCollapsed && !backgroundThread;
  const answerBoxFocused = useSyncExternalStore(
    (onChange) => subscribeToDocumentFocus(ownerDocument, onChange),
    () => isComposerEditorElement(ownerDocument.activeElement),
  );
  const shortcutBadgePrefix =
    shortcutOptionCount > 0 && answerBoxFocused
      ? isMacPlatform(navigator.platform)
        ? "⌥"
        : "Alt+"
      : "";

  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- subscribes a document keydown listener for digit shortcuts while a question is answerable
  useEffect(() => {
    if (!activeQuestion || (shortcutOptionCount === 0 && !skipShortcut)) return;
    const handler = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const target = event.target;
      if (isInSideChatPane(target)) return;
      // Focus starts in the answer box, where a bare digit types, so a modifier selects there.
      let digit: number;
      if (isComposerEditorElement(target)) {
        digit = answerBoxShortcutDigit(event);
      } else {
        if (event.metaKey || event.ctrlKey || event.altKey) return;
        if (isEditableFocused(target)) return;
        if (
          target instanceof HTMLElement &&
          target.closest(
            '[role="dialog"], [aria-modal="true"], [role="menu"], [role="combobox"], [data-slot$="popup"]',
          )
        ) {
          return;
        }
        digit = Number.parseInt(event.key, 10);
      }
      if (digit === 0 && skipShortcut) {
        event.preventDefault();
        if (!event.repeat) skipFromShortcut();
        return;
      }
      if (Number.isNaN(digit) || digit < 1 || digit > shortcutOptionCount) return;
      const optionIndex = digit - 1;
      if (optionIndex >= activeQuestion.options.length) return;
      const option = activeQuestion.options[optionIndex];
      if (!option) return;
      event.preventDefault();
      if (event.repeat) return;
      selectOptionFromShortcut(activeQuestion.id, option.value ?? option.label);
    };
    ownerDocument.addEventListener("keydown", handler);
    return () => ownerDocument.removeEventListener("keydown", handler);
  }, [activeQuestion, shortcutOptionCount, skipShortcut, ownerDocument]);

  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- keeps the attached card within the measured space above its composer
  useLayoutEffect(() => {
    const card = cardRef.current;
    const cardHeader = headerRef.current;
    const column = card?.closest("[data-chat-column]");
    // Another question brings other parts to observe.
    if (isCollapsed || activeQuestionId === undefined || !card || !cardHeader || !column) return;
    const chatHeader = column.querySelector("[data-chat-header]");
    const form = column.querySelector("[data-chat-composer-form]");
    const window = card.ownerDocument.defaultView;
    const measure = () => {
      const top = chatHeader?.getBoundingClientRect().bottom ?? column.getBoundingClientRect().top;
      const room = card.getBoundingClientRect().bottom - top - cardHeader.offsetHeight - 3;
      card.style.setProperty("--decision-tall-room", `${Math.max(0, Math.floor(room))}px`);
      // The chat keeps room for its last lines. A window too low for both gives it to the card.
      card.style.setProperty(
        "--decision-room",
        `${Math.floor(Math.max(Math.min(room, 160), room - CHAT_ROOM_PX))}px`,
      );
      measureBody();
    };
    measure();
    const body = bodyRef.current;
    const stopObserving = observeResize(
      [column, cardHeader, ...(form ? [form] : []), ...(body ? [body, ...body.children] : [])],
      measure,
    );
    window?.addEventListener("resize", measure);
    return () => {
      stopObserving();
      window?.removeEventListener("resize", measure);
      card.style.removeProperty("--decision-tall-room");
      card.style.removeProperty("--decision-room");
    };
  }, [isCollapsed, measureBody, activeQuestionId]);

  if (!activeQuestion) {
    return null;
  }

  const promptDirection = markdownProseDirection(
    prompt.questions
      .flatMap((question) => [
        question.header,
        question.question,
        ...question.options.flatMap((option) => [option.label, option.description ?? ""]),
      ])
      .join(" "),
  );
  const questionTextAlign = promptDirection === "rtl" ? "text-right" : "text-left";

  const asked = prompt.previousClarification;
  const askedHere = asked?.questionId === activeQuestion.id;
  // The repeated card may leave out the question it was about; the reply then stands on the first.
  const clarification =
    askedHere ||
    (progress.questionIndex === 0 &&
      !prompt.questions.some((question) => question.id === asked?.questionId))
      ? asked
      : undefined;
  const compactClarification = Boolean(clarification && !taller);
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
  const alsoSent =
    progress.isLastQuestion && progress.isComplete
      ? prompt.questions.slice(0, -1).flatMap((question) => {
          const draft = answers[question.id];
          if (draft?.skipped)
            return [
              {
                id: question.id,
                header: question.header,
                answer: gt({ context: "a question left open" })`Skipped`,
              },
            ];
          if (resolvePendingUserInputAnswer(question, draft) === null) return [];
          const typed = draft?.customAnswer?.trim();
          const chosen = question.options
            .filter((option) => draft?.selectedOptionValues?.includes(option.value ?? option.label))
            .map((option) => option.label);
          // Typed text is quoted, so that a half-finished note stands out.
          const parts = [
            ...(typed && !takesOptionsWithText(question) ? [] : chosen),
            ...(typed ? [`“${typed}”`] : []),
          ];
          const answer = parts.join(", ") || gt`Nothing chosen`;
          return [{ id: question.id, header: question.header, answer }];
        })
      : [];
  const cannotAskBack = prompt.responseCapability === "live" && !prompt.supportsClarification;
  const mobileQuestionExpanded = expandedMobileQuestionId === activeQuestion.id;
  const choices = activeQuestion.options.map((option, index) => {
    const value = option.value ?? option.label;
    const evidence = activeQuestion.evidence?.options?.find(
      (candidate) => candidate.value === value,
    );
    const texts = optionTexts(option, evidence);
    const selected =
      (optimisticSingleSelect?.questionId === activeQuestion.id &&
        optimisticSingleSelect.optionValue === value) ||
      draftSelectedOptions?.[index] === true;
    return {
      option,
      value,
      allTexts: texts.join(" "),
      // Picking an answer can send it at once; then nothing may wait to be unfolded.
      shownTexts: shownOptionTexts(texts, selected || !explicitAnswer, locale),
      selected,
      recommended: option.recommended || evidence?.recommended,
    };
  });
  const inspectedChoice =
    choices.find(({ value }) => value === focusedChoice) ??
    choices.findLast(({ selected }) => selected);
  const evidenceInBox = detailsBeside ? undefined : activeQuestion.evidence;
  const hasScrollableEvidence = Boolean(clarification || evidenceInBox?.blocks?.length);
  // It gives evidence the room of the options, so it only helps while evidence is cut off.
  const tallerButton =
    hasScrollableEvidence && (taller || evidenceCut) ? (
      <Button
        type="button"
        variant="ghost-muted"
        size="xs"
        aria-pressed={taller}
        className="min-h-9 shrink-0 sm:min-h-0"
        onClick={() => setTaller((value) => !value)}
      >
        <ChevronsUpDownIcon className="size-3.5" aria-hidden />
        <span className={cn(navigation && taller && "max-sm:sr-only")}>
          {taller ? gt`Show less` : gt`Show more`}
        </span>
      </Button>
    ) : null;
  const detailsButton =
    details && !details.inFront ? (
      <Button
        type="button"
        variant="ghost-muted"
        size="xs"
        className="shrink-0"
        onClick={() => details.open(activeQuestion)}
      >
        <PanelRightIcon className="size-3.5" aria-hidden />
        <T>Details</T>
      </Button>
    ) : null;

  return (
    <Collapsible
      ref={cardRef}
      dir={promptDirection}
      open={!isCollapsed}
      data-pending-user-input-options={shortcutOptionCount > 0 ? shortcutOptionCount : undefined}
      onOpenChange={(open) => {
        setCollapsedQuestionId(open ? null : activeQuestion.id);
      }}
    >
      <div ref={headerRef} className="flex items-center pe-2">
        <CollapsibleTrigger
          render={<ComposerBanner.Row render={<button type="button" />} />}
          title={
            isCollapsed
              ? gt`Show the question and its options`
              : gt`Hide the question and its options`
          }
          data-pending-user-input-toggle={isCollapsed ? "collapsed" : "expanded"}
          className={cn(
            "min-h-11 min-w-0 flex-1 ps-1 pe-3 py-1.5 sm:min-h-0 sm:ps-4",
            navigation && "pe-0 sm:pe-1",
            taller && "min-h-8 max-[359px]:pe-1.5",
          )}
        >
          <ComposerBanner.Content
            className={cn(
              taller &&
                "overflow-hidden max-[359px]:[&>[data-slot=composer-banner-separator]]:hidden",
            )}
          >
            <span
              className={cn(
                "min-w-0 text-muted-foreground",
                isCollapsed
                  ? "max-w-1/2 truncate"
                  : taller
                    ? "truncate max-[359px]:sr-only"
                    : cn(
                        "wrap-anywhere",
                        navigation && "line-clamp-2",
                        compactClarification && "max-sm:truncate",
                      ),
              )}
              dir={textDirection(activeQuestion.header)}
            >
              {activeQuestion.header}
            </span>
            {!isCollapsed ? (
              <>
                {/* Beside the arrows a narrow card has no room for it; the line below shows it. */}
                <span
                  className={cn(
                    "flex min-w-0 shrink-0 items-center gap-1 *:data-[slot=composer-banner-separator]:mx-0",
                    navigation && "@max-[520px]:hidden",
                  )}
                >
                  <ComposerBanner.Separator />
                  <AskedTime createdAt={prompt.createdAt} compact={taller} />
                </span>
                {cannotAskBack && !taller ? (
                  <span className="hidden min-w-0 truncate text-muted-foreground @[560px]:inline">
                    <ComposerBanner.Separator />
                    <T>This agent cannot take a question here.</T>
                  </span>
                ) : null}
              </>
            ) : null}
            {isCollapsed ? (
              <>
                <ComposerBanner.Separator />
                <span
                  className={cn("min-w-0 flex-1 truncate text-secondary-label", questionTextAlign)}
                  dir={markdownProseDirection(activeQuestion.question)}
                >
                  {activeQuestion.question}
                </span>
              </>
            ) : null}
          </ComposerBanner.Content>
          <ComposerBanner.Actions className="gap-0">
            <ComposerBanner.ToggleIcon expanded={!isCollapsed} />
          </ComposerBanner.Actions>
        </CollapsibleTrigger>
        {taller && !isCollapsed ? tallerButton : null}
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
                className={cn(
                  "min-h-11 min-w-11 shrink-0 sm:min-h-0 sm:min-w-0",
                  taller && "min-h-8 min-w-8",
                )}
                onClick={() => onDismiss(prompt.requestId)}
              />
            }
          />
        ) : null}
      </div>
      <CollapsiblePanel animate={!taller}>
        <ComposerBanner.Body
          ref={bodyRef}
          onScroll={measureBody}
          className={cn(
            "@container/decision flex min-h-0 flex-col overflow-y-auto ps-3 pe-3 pb-1 wrap-anywhere sm:ps-5.5 sm:pe-4",
            taller
              ? "max-h-[var(--decision-tall-room,calc(100dvh-8rem))]"
              : "max-h-[min(73dvh,calc(100dvh-10rem),var(--decision-room,100dvh))]",
          )}
        >
          {navigation && !taller ? (
            <div
              className={cn(
                "mb-1 flex shrink-0 items-center justify-between gap-2",
                questionCount === 1 && "@[480px]/decision:hidden",
              )}
            >
              <div className="text-xs text-muted-foreground">
                <span className="@[480px]/decision:hidden">
                  <AskedTime createdAt={prompt.createdAt} compact={false} />
                  {questionCount > 1 ? <ComposerBanner.Separator /> : null}
                </span>
                {questionCount > 1 ? (
                  <span>
                    {missingPosition === null
                      ? onSkip === undefined
                        ? gt`This agent needs an answer to each of these ${{ count: questionCount }} questions. They are sent together.`
                        : gt`The answers to these ${{ count: questionCount }} questions are sent together.`
                      : gt`Question ${{ position: missingPosition }} still needs an answer.`}
                  </span>
                ) : null}
              </div>
              {questionCount > 1 ? tallerButton : null}
            </div>
          ) : null}
          {alsoSent.length > 0 && !taller ? (
            <dl
              aria-label={gt`Your other answers, sent with this one`}
              className="mb-2 flex max-h-[18dvh] shrink-0 flex-col gap-0.5 overflow-y-auto rounded-md bg-secondary/60 px-2 py-1.5 text-xs"
            >
              {alsoSent.map(({ id, header, answer }) => (
                <div key={id} className="flex min-w-0 gap-1.5">
                  <dt className="max-w-2/5 shrink-0 truncate text-muted-foreground">{header}</dt>
                  <dd className="min-w-0 truncate" dir={textDirection(answer)}>
                    {answer}
                  </dd>
                </div>
              ))}
            </dl>
          ) : null}
          <div className="flex shrink-0 items-start gap-2">
            <div
              id={questionTextId}
              className={cn(
                "min-w-0 flex-1 leading-tight font-bold text-foreground",
                taller ? "text-base max-[359px]:text-sm sm:text-lg" : "text-lg sm:text-xl",
              )}
            >
              <DecisionScroll
                key={"question:" + activeQuestion.id}
                kind="text"
                className="max-h-[max(18dvh,7rem)]"
              >
                {prompt.responseMode === "tool" ? (
                  <>
                    {compactClarification ? (
                      <button
                        type="button"
                        aria-expanded={mobileQuestionExpanded}
                        onClick={() =>
                          setExpandedMobileQuestionId(
                            mobileQuestionExpanded ? null : activeQuestion.id,
                          )
                        }
                        className={cn(
                          "block w-full text-start text-base/5 sm:hidden",
                          !mobileQuestionExpanded && "truncate",
                        )}
                      >
                        {activeQuestion.question}
                      </button>
                    ) : null}
                    <p
                      className={cn(
                        "whitespace-pre-wrap wrap-anywhere",
                        compactClarification && "hidden sm:block",
                      )}
                    >
                      {activeQuestion.question}
                    </p>
                  </>
                ) : (
                  <ChatMarkdown
                    text={activeQuestion.question}
                    parseRawHtml={false}
                    loadInlineMedia={false}
                    externalLinksOnly
                    cwd={cwd}
                    threadRef={threadRef}
                    lineBreaks
                    className={cn(
                      "leading-tight font-bold text-foreground",
                      taller ? "text-base max-[359px]:text-sm sm:text-lg" : "text-lg sm:text-xl",
                      questionTextAlign,
                    )}
                  />
                )}
              </DecisionScroll>
            </div>
            {questionCount === 1 && !taller ? tallerButton : null}
            {detailsButton}
          </div>
          {cannotAskBack ? (
            <p
              className={cn(
                "mt-1 shrink-0 text-xs text-muted-foreground",
                !taller && "@[522px]/decision:hidden",
              )}
            >
              <T>This agent cannot take a question here.</T>
            </p>
          ) : null}
          {answers[activeQuestion.id]?.skipped ? (
            <p role="status" className="mt-1 shrink-0 text-sm text-muted-foreground">
              <T>You left this question open. The agent is told that you skipped it.</T>
            </p>
          ) : null}
          {activeQuestion.evidence?.reason ? (
            <DecisionScroll
              key={"reason:" + activeQuestion.id}
              kind="text"
              className={cn(
                "mt-2 max-h-[max(14dvh,6rem)] shrink-0 text-sm text-foreground",
                taller && "max-sm:mt-1 max-[359px]:text-2xs/3 min-[359px]:max-xl:text-xs",
              )}
            >
              <p className="whitespace-pre-wrap">{activeQuestion.evidence.reason}</p>
            </DecisionScroll>
          ) : null}
          {hasScrollableEvidence ? (
            <DecisionScroll
              key={"evidence:" + activeQuestion.id}
              kind="evidence"
              label={gt`Evidence`}
              onCutChange={setEvidenceCut}
              className={cn(
                "mt-2 min-h-16 border-y border-border/60",
                taller
                  ? "min-h-[calc(40dvh+1.75rem)] sm:min-h-[calc(50dvh+1.875rem)] max-[359px]:mt-1"
                  : cn(
                      "shrink-[999]",
                      compactClarification &&
                        "max-sm:mt-1 max-sm:min-h-[calc-size(auto,min(size,13rem))] xl:min-h-[calc-size(auto,min(size,20rem))]",
                    ),
              )}
            >
              <div
                className={cn(
                  "space-y-4 py-2 text-sm",
                  taller && "space-y-2",
                  compactClarification && "max-sm:space-y-1.5 max-sm:py-1",
                )}
              >
                {clarification ? (
                  <ClarificationNote
                    key={clarification.text}
                    question={clarification.text}
                    replies={clarificationReplies}
                    awaitsRepeat={prompt.awaitsRepeat === true}
                    compactPhone={compactClarification}
                    sendsAnswer={questionCount === 1}
                    disabled={responseDisabled}
                    // Text typed since then would be lost.
                    onAnswer={
                      askedHere &&
                      activeQuestion.allowCustomAnswer !== false &&
                      progress.customAnswer.trim() === ""
                        ? onAnswerWithAskedText
                        : undefined
                    }
                  />
                ) : null}
                {evidenceInBox ? (
                  <DecisionEvidence
                    evidence={evidenceInBox}
                    compact={taller}
                    context={decisionEvidenceContext}
                    threadRef={threadRef}
                  />
                ) : null}
              </div>
            </DecisionScroll>
          ) : null}
          {questionContext &&
          onLoadQuestionContext &&
          ((onOpenQuestionContext && questionContext._tag === "messages" && !clarification) ||
            (!hasScrollableEvidence && !detailsBeside)) ? (
            <QuestionContextNote
              key={"context:" + activeQuestion.id}
              context={questionContext}
              skills={chatSkills}
              taller={taller}
              cwd={cwd}
              threadRef={threadRef}
              onLoad={onLoadQuestionContext}
              onOpenBeside={onOpenQuestionContext}
            />
          ) : null}
          <DecisionScroll
            key={"options:" + activeQuestion.id}
            kind="options"
            label={activeQuestion.header}
            unbounded={taller}
            className={cn(
              "-ms-2 sm:-ms-1.5",
              taller ? "shrink-0" : "max-h-[min(19rem,36dvh)] min-h-16 sm:max-h-[min(21rem,34dvh)]",
            )}
          >
            {/* Rows span the header row's width so the radios align with the question text and the shortcut column sits under the dismiss button. */}
            <div
              ref={optionsRef}
              role="group"
              aria-labelledby={questionTextId}
              onKeyDown={(event) => {
                if (!explicitAnswer || responseDisabled) return;
                if (
                  event.key === "Enter" &&
                  !event.repeat &&
                  event.target instanceof HTMLElement &&
                  !event.ctrlKey &&
                  !event.metaKey &&
                  event.target.matches('[data-decision-option][aria-pressed="true"]')
                ) {
                  event.preventDefault();
                  onAdvance();
                  return;
                }
                const direction =
                  event.key === "ArrowDown" || event.key === "ArrowRight"
                    ? 1
                    : event.key === "ArrowUp" || event.key === "ArrowLeft"
                      ? -1
                      : 0;
                if (direction === 0) return;
                const buttons = Array.from(
                  event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-decision-option]"),
                );
                const index = buttons.findIndex((button) => button === event.target);
                if (index === -1) return;
                const next = buttons[(index + direction + buttons.length) % buttons.length];
                event.preventDefault();
                next?.focus();
                if (!activeQuestion.multiSelect) next?.click();
              }}
              className={cn(
                taller
                  ? "mt-0.5 sm:grid sm:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] sm:gap-x-2 xl:grid-cols-2"
                  : "mt-1.5",
              )}
            >
              {choices.map(
                (
                  { option, value: optionValue, shownTexts, selected: isSelected, recommended },
                  index,
                ) => {
                  const className = cn(
                    questionTextAlign,
                    "group flex min-h-11 w-full items-start gap-2.5 rounded-md bg-transparent py-1.5 pe-2 ps-2 sm:ps-1.5 outline-none transition-colors duration-150 motion-reduce:transition-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-primary/25",
                    taller ? "min-h-7 items-center gap-1.5 py-0.5" : "sm:min-h-0 sm:py-2",
                    isSelected ? "bg-primary/8" : "hover:bg-muted/30",
                    (disabled || isResponding) && "opacity-50 cursor-not-allowed",
                    !disabled && !isResponding && "cursor-pointer",
                  );
                  // The h-5 slots match the label's line box, so the indicator and shortcut stay on its first line.
                  const content = (
                    <>
                      <span className="pointer-events-none flex h-5 shrink-0 items-center">
                        {activeQuestion.multiSelect ? (
                          <CheckboxMark checked={isSelected} variant="contrast" />
                        ) : (
                          <OptionRadio checked={isSelected} />
                        )}
                      </span>
                      <div
                        className={cn(
                          "min-w-0 flex-1 text-sm leading-snug",
                          taller && "truncate text-xs",
                        )}
                      >
                        <span
                          className="font-medium text-foreground"
                          dir={textDirection(option.label)}
                        >
                          {option.label}
                        </span>
                        {!taller && recommended ? (
                          <>
                            {" "}
                            <span className="inline-block whitespace-nowrap text-xs text-muted-foreground">
                              <T>(recommended)</T>
                            </span>
                          </>
                        ) : null}
                        {taller
                          ? null
                          : shownTexts.map((text) => (
                              <span
                                key={text}
                                className="mt-0.5 block text-muted-foreground"
                                dir={textDirection(text)}
                              >
                                {text}
                              </span>
                            ))}
                      </div>
                      {index < shortcutOptionCount ? (
                        <span
                          className={cn(
                            "hidden h-5 w-12 shrink-0 items-center justify-end sm:flex",
                            taller && "max-xl:w-10",
                          )}
                        >
                          <Kbd>{`${shortcutBadgePrefix}${index + 1}`}</Kbd>
                        </span>
                      ) : null}
                    </>
                  );
                  // The preview sits outside the button: it can hold links, and a click on a single-select option advances.
                  return (
                    <div key={`${activeQuestion.id}:${optionValue}`}>
                      <button
                        type="button"
                        data-decision-option
                        aria-pressed={isSelected}
                        aria-label={taller ? option.label : undefined}
                        onFocus={() => {
                          if (taller) setFocusedChoice(optionValue);
                          showAbout(optionValue);
                        }}
                        onBlur={taller ? () => setFocusedChoice(null) : undefined}
                        disabled={disabled || isResponding}
                        onClick={() => {
                          handleOptionSelection(activeQuestion.id, optionValue);
                        }}
                        className={className}
                      >
                        {content}
                      </button>
                      {!taller && option.preview ? (
                        <ChatMarkdown
                          text={option.preview}
                          parseRawHtml={false}
                          loadInlineMedia={false}
                          externalLinksOnly
                          cwd={cwd}
                          threadRef={threadRef}
                          lineBreaks
                          className="ps-9 pe-2 pb-1.5 text-xs text-foreground/70 sm:ps-8"
                        />
                      ) : null}
                    </div>
                  );
                },
              )}
            </div>
            {taller && inspectedChoice ? (
              <div
                className="mt-1 max-h-12 overflow-y-auto overscroll-contain border-t border-border/60 px-2 py-1 text-xs text-foreground"
                tabIndex={0}
              >
                <p className="font-medium">
                  {inspectedChoice.option.label}
                  {inspectedChoice.recommended ? (
                    <>
                      {" "}
                      <T>(recommended)</T>
                    </>
                  ) : null}
                </p>
                {inspectedChoice.allTexts ? <p>{inspectedChoice.allTexts}</p> : null}
                {inspectedChoice.option.preview ? (
                  <ChatMarkdown
                    text={inspectedChoice.option.preview}
                    parseRawHtml={false}
                    loadInlineMedia={false}
                    externalLinksOnly
                    cwd={cwd}
                    threadRef={threadRef}
                    lineBreaks
                  />
                ) : null}
              </div>
            ) : null}
          </DecisionScroll>
          {onAskQuestion && activeQuestion.allowCustomAnswer === false ? (
            <ChoiceOnlyClarification
              key={activeQuestion.id}
              disabled={responseDisabled}
              onAsk={(text) => onAskQuestion(activeQuestion.id, text)}
              onPaste={onPasteClarification}
              onAnswer={onAdvance}
            />
          ) : null}
          {bodyCut ? (
            <DecisionMoreButton
              label={gt`More below`}
              className="sticky -bottom-1 z-10 bg-(--chat-composer-attached-surface,var(--card))"
              onClick={() => {
                const body = bodyRef.current;
                body?.scrollBy({ top: Math.max(40, body.clientHeight - 44) });
              }}
            />
          ) : null}
        </ComposerBanner.Body>
      </CollapsiblePanel>
    </Collapsible>
  );
});

/** The last row of the chat and a line or two before it. */
const CHAT_ROOM_PX = 120;

const wholeMinutesBetween = (start: Date, endMs: number) =>
  Math.max(0, Math.floor((endMs - start.getTime()) / 60_000));

function AskedTime({
  createdAt,
  compact,
}: {
  readonly createdAt: string;
  readonly compact: boolean;
}) {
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
          className={cn(
            "min-w-0 shrink-0 truncate text-xs text-muted-foreground",
            compact && "max-[359px]:shrink max-[359px]:text-2xs",
          )}
        >
          <span aria-hidden>{label}</span>
          <span className="sr-only">{gt`Asked ${{ time: exact }}`}</span>
        </time>
      }
    />
  );
}

function ClarificationNote({
  question,
  replies,
  awaitsRepeat,
  compactPhone,
  sendsAnswer,
  disabled,
  onAnswer,
}: {
  readonly question: string;
  readonly replies: ReadonlyArray<string> | undefined;
  readonly awaitsRepeat: boolean;
  readonly compactPhone: boolean;
  /** The click sends the card; otherwise it fills in this question. */
  readonly sendsAnswer: boolean;
  readonly disabled: boolean;
  readonly onAnswer: (() => void) | undefined;
}) {
  const [expanded, setExpanded] = useState(false);
  const [clipped, setClipped] = useState(false);
  const replyRef = useRef<HTMLDivElement>(null);
  const replyId = useId();
  const earlier = replies?.slice(0, -1) ?? [];
  const last = replies?.at(-1);
  const allText = replies?.join("\n");
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- a resize can change whether the reply wraps past two lines
  useLayoutEffect(() => {
    const replyElement = replyRef.current;
    if (!allText || !replyElement || expanded) return;
    return observeResize(replyElement, () => {
      setClipped(
        Array.from(replyElement.children).some((part) => part.scrollHeight > part.clientHeight + 1),
      );
    });
  }, [allText, expanded]);
  return (
    <div aria-live="polite" className="space-y-1 rounded-md bg-muted/35 px-2 py-1.5 text-xs">
      <div className="flex items-start gap-2">
        <p className="line-clamp-2 min-w-0 flex-1 wrap-anywhere text-foreground">
          <span className="font-medium">
            <T>You asked</T>
          </span>{" "}
          {question}
        </p>
        {onAnswer ? (
          <Button
            type="button"
            variant="outline"
            size="xs"
            className="min-h-9 shrink-0 sm:min-h-0"
            disabled={disabled}
            onClick={onAnswer}
          >
            {sendsAnswer ? <T>Send as answer</T> : <T>Use as answer</T>}
          </Button>
        ) : null}
      </div>
      {awaitsRepeat && last === undefined ? (
        <p className="text-muted-foreground">
          <T>The agent has your question. Its reply will be here.</T>
        </p>
      ) : null}
      {last !== undefined ? (
        <div className="relative">
          {/* Folded, the last text keeps its lines and the earlier ones get the line it leaves. */}
          <div
            id={replyId}
            ref={replyRef}
            className={cn(
              "flex flex-col",
              expanded ? "gap-1.5" : "max-h-[2lh]",
              compactPhone && !expanded && "max-sm:max-h-[1lh]",
            )}
          >
            {earlier.length > 0 ? (
              <div className={expanded ? "space-y-1.5" : "line-clamp-1"}>
                {earlier.map((text) => (
                  <Fragment key={text}>
                    <p className={cn("whitespace-pre-wrap wrap-anywhere", !expanded && "inline")}>
                      {text}
                    </p>{" "}
                  </Fragment>
                ))}
              </div>
            ) : null}
            <p
              className={cn(
                "shrink-0 whitespace-pre-wrap wrap-anywhere",
                !expanded && "line-clamp-2 pe-16",
                compactPhone && !expanded && "max-sm:line-clamp-1",
              )}
            >
              {last}
            </p>
          </div>
          {clipped || expanded ? (
            <button
              type="button"
              aria-expanded={expanded}
              aria-controls={replyId}
              className={cn(
                "text-xs font-medium text-primary underline underline-offset-2",
                !expanded && "absolute end-0 bottom-0",
              )}
              onClick={() => setExpanded((value) => !value)}
            >
              {expanded ? <T>Show less</T> : <T>Show all</T>}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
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
    <div className="mt-1 flex shrink-0 items-center gap-2">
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

// Drawn with ui/radio-group's look instead of using its Radio: Radio only checks inside a
// RadioGroup, whose arrow keys select options and would trip the single-select auto-advance.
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

function subscribeToDocumentFocus(doc: Document, onChange: () => void) {
  doc.addEventListener("focusin", onChange);
  doc.addEventListener("focusout", onChange);
  return () => {
    doc.removeEventListener("focusin", onChange);
    doc.removeEventListener("focusout", onChange);
  };
}

// Option+digit, plus Control+digit on macOS; the digit comes from event.code. Numpad is excluded
// (Alt+numpad enters character codes on Windows). On macOS, Option+digit that types printable
// ASCII (UK `#`, German `[`) keeps typing; AZERTY Alt+Digit1 reports `&` off macOS and still picks.
function answerBoxShortcutDigit(event: globalThis.KeyboardEvent): number {
  if (event.metaKey || event.shiftKey) return Number.NaN;
  const isMac = isMacPlatform(navigator.platform);
  const optionDigit = event.altKey && !event.ctrlKey;
  const controlDigit = event.ctrlKey && !event.altKey && isMac;
  if (!optionDigit && !controlDigit) return Number.NaN;
  if (optionDigit && isMac && /^[!-/:-~]$/.test(event.key)) return Number.NaN;
  const match = /^Digit([0-9])$/.exec(event.code);
  return match ? Number(match[1]) : Number.NaN;
}
