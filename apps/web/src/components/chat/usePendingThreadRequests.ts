import { useMessages, msg } from "gt-react";
import { nameMentionedOptions } from "@concordia/client-runtime/composer-option-mentions";
import { containsDecisionSecret } from "@concordia/client-runtime/secret-request";
import { requestConfirmDialog } from "~/confirmDialog";
import { scopedThreadKey, scopeThreadRef } from "@concordia/client-runtime/environment";
import { thrownErrorMessage } from "@concordia/client-runtime/errors";

import type { ThreadStructure } from "@concordia/client-runtime/state/shell";
import {
  answersForProvider,
  isTypedAnswer,
  SKIPPED_QUESTION_ANSWER,
} from "@concordia/shared/questionAnswers";
import { readSentAnswer } from "@concordia/client-runtime/work-log/user-input";
import {
  AuthOrchestrationOperateScope,
  decisionAnswerMessageId,
  type EnvironmentId,
  type ProviderApprovalDecision,
  type RuntimeRequestId,
  type ScopedThreadRef,
  type ThreadId,
  type UserInputAttachments,
} from "@concordia/contracts";
import {
  derivePendingThreadRequests,
  initialQuestionIndex,
  questionAnswerModel,
  seedUserInputDraftAnswers,
  userInputDraftKey,
} from "@concordia/client-runtime/state/thread-requests";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@concordia/client-runtime/state/runtime";
import { useRef, useState, type RefObject, type SetStateAction } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  type ComposerThreadDraftState,
  type DraftId,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { useStableCallback } from "../../hooks/useStableCallback";
import {
  getUploadedAttachments,
  refreshExpiredAttachmentUploads,
  useAttachmentUploadStore,
} from "../../lib/attachmentUploadQueue";
import { composerDraftContentChanged } from "./composerSend.logic";
import {
  buildPendingUserInputAnswers,
  canSkipPendingUserInputQuestion,
  setPendingUserInputCustomAnswer,
  takesOptionsWithText,
  skippedPendingUserInputQuestionIds,
  togglePendingUserInputOptionSelection,
  withoutAskedText,
  type PendingUserInputDraftAnswer,
} from "@concordia/client-runtime/state/pending-user-input";
import {
  carryDisplacedCustomAnswerIntoPrompt,
  withdrawDisplacedCustomAnswerFromPrompt,
  derivePendingUserInputProgress,
  answerContextRecords,
  projectPendingUserInputAnswer,
  threadContextsReferencedByAnswer,
} from "../../pendingUserInput";
import {
  changeQuestionAttachmentPreparation,
  hasActiveVoiceInputForQuestionRequest,
  markAnswerSent,
  moveDraftAttachments,
  questionAttachmentDraftId,
  rememberClosedCard,
  setQuestionAttachmentsAside,
  showPendingUserInputQuestion,
  useChosenUserInputRequest,
  usePendingUserInputAnswers,
  usePendingUserInputQuestionIndex,
  useQuestionAttachmentPreparation,
} from "../../questionAttachments";
import {
  derivePendingApprovals,
  derivePendingUserInputs,
  type PendingUserInput,
  type SentAnswer,
} from "../../session-logic";
import type { ChatMessage } from "../../types";
import { optimisticMessageAttachments } from "../ChatView.logic";
import { readEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { toastManager } from "../ui/toast";

import { pendingReview, type Review } from "../review/review.logic";
import type { ChatComposerHandle } from "./ChatComposer";
import { returnPreparingComposerImagesFromThread } from "./preparingComposerImages";
import { notifyIfDraftWorkPending } from "./pendingDraftWork";

const EMPTY_PENDING_USER_INPUT_ANSWERS: Record<string, PendingUserInputDraftAnswer> = {};
const NO_PENDING_REQUESTS = { approvals: [], userInputs: [] } as const;
const NO_PENDING_APPROVALS: ReturnType<typeof derivePendingApprovals> = [];
const NO_OPEN_INPUTS: {
  readonly pendingUserInputs: ReturnType<typeof derivePendingUserInputs>;
  readonly pendingReviews: ReadonlyArray<Review>;
} = { pendingUserInputs: [], pendingReviews: [] };

/** A review has its own window, so the composer stays free for messages while one is open. */
function splitReviews(
  inputs: ReturnType<typeof derivePendingUserInputs>,
  threadRef: ScopedThreadRef,
): typeof NO_OPEN_INPUTS {
  const reviews = new Map(
    inputs.flatMap((input) => {
      const review = pendingReview(input, threadRef);
      return review === undefined ? [] : [[input, review] as const];
    }),
  );
  return {
    pendingUserInputs: inputs.filter((input) => !reviews.has(input)),
    pendingReviews: [...reviews.values()],
  };
}

/** The composer shows the first request, so the one a person went to comes first. */
function withRequestFirst(inputs: PendingUserInput[], index: number): PendingUserInput[] {
  const first = inputs[index];
  return index === 0 || first === undefined
    ? inputs
    : [first, ...inputs.filter((input) => input !== first)];
}

/** Where a request's questions stand among all questions that wait in the chat. */
function countWaitingQuestions(inputs: ReadonlyArray<PendingUserInput>, requestIndex: number) {
  const count = (entries: ReadonlyArray<PendingUserInput>) =>
    entries.reduce((sum, input) => sum + input.questions.length, 0);
  return { before: count(inputs.slice(0, requestIndex)), total: count(inputs) };
}

interface PendingUserInputDraftScope {
  readonly environmentId: EnvironmentId;
  readonly activeThreadId: ThreadId | null;
  readonly activePendingUserInput: PendingUserInput | null;
  readonly supportsQuestionAttachments: boolean;
}

function pendingUserInputDraftKeys(scope: PendingUserInputDraftScope) {
  const { environmentId, activeThreadId, activePendingUserInput } = scope;
  return {
    requestKey: userInputDraftKey(environmentId, activeThreadId, activePendingUserInput?.requestId),
    questionKeys:
      activeThreadId && activePendingUserInput
        ? activePendingUserInput.questions.map((question) =>
            questionAttachmentDraftId(
              environmentId,
              activeThreadId,
              activePendingUserInput.requestId,
              question.id,
            ),
          )
        : [],
  };
}

const selectQuestionComposerDrafts =
  (keys: ReadonlyArray<string>) =>
  (state: { readonly draftsByThreadKey: Record<string, ComposerThreadDraftState> }) =>
    Object.fromEntries(keys.map((key) => [key, state.draftsByThreadKey[key]]));

const selectQuestionUploadsBlocked =
  (
    keys: ReadonlyArray<string>,
    questionComposerDrafts: Record<string, ComposerThreadDraftState | undefined>,
    environmentId: EnvironmentId,
  ) =>
  (state: ReturnType<typeof useAttachmentUploadStore.getState>) =>
    Object.fromEntries(
      keys.map((key) => {
        const draft = questionComposerDrafts[key];
        const attachments = draft ? [...draft.images, ...draft.files] : [];
        return [
          key,
          attachments.some((attachment) => {
            const upload = state.uploadsByImageId[attachment.id];
            return upload?.status !== "ready" || upload.environmentId !== environmentId;
          }),
        ];
      }),
    );

const selectQuestionPreparations =
  (keys: ReadonlyArray<string>) => (state: { readonly counts: Record<string, number> }) =>
    Object.fromEntries(keys.map((key) => [key, state.counts[key] ?? 0]));

function deriveActivePendingDraft(
  scope: PendingUserInputDraftScope,
  storedPendingAnswerDrafts: Record<string, PendingUserInputDraftAnswer>,
  activePendingQuestionIndex: number,
  questionComposerDrafts: Record<string, ComposerThreadDraftState | undefined>,
  questionUploadsBlocked: Record<string, boolean>,
  questionPreparations: Record<string, number>,
) {
  const { environmentId, activeThreadId, activePendingUserInput, supportsQuestionAttachments } =
    scope;
  // Suggested answers are shown until the user edits them; only edits are stored.
  const activePendingAnswerDrafts: Record<string, PendingUserInputDraftAnswer> =
    activePendingUserInput
      ? seedUserInputDraftAnswers(activePendingUserInput.questions, storedPendingAnswerDrafts)
      : storedPendingAnswerDrafts;
  const activePendingDraftAnswers =
    !activePendingUserInput || !activeThreadId
      ? EMPTY_PENDING_USER_INPUT_ANSWERS
      : Object.fromEntries(
          activePendingUserInput.questions.map((question) => {
            const key = questionAttachmentDraftId(
              environmentId,
              activeThreadId,
              activePendingUserInput.requestId,
              question.id,
            );
            const draft = questionComposerDrafts[key];
            const attachments = draft ? [...draft.images, ...draft.files] : [];
            return [
              question.id,
              {
                ...activePendingAnswerDrafts[question.id],
                attachmentCount: attachments.length,
                attachmentsBlocked:
                  (attachments.length > 0 && !supportsQuestionAttachments) ||
                  (questionPreparations[key] ?? 0) > 0 ||
                  questionUploadsBlocked[key] === true,
              },
            ];
          }),
        );
  const activePendingProgress = activePendingUserInput
    ? derivePendingUserInputProgress(
        activePendingUserInput.questions,
        activePendingDraftAnswers,
        activePendingQuestionIndex,
      )
    : null;
  const activePendingResolvedAnswers = activePendingUserInput
    ? buildPendingUserInputAnswers(activePendingUserInput.questions, activePendingDraftAnswers)
    : null;
  return {
    activePendingDraftAnswers,
    activePendingQuestionIndex,
    activePendingProgress,
    activePendingResolvedAnswers,
  };
}

/**
 * The open question's answers, position and progress. These change on every keystroke, so
 * the composer subscribes to them rather than the chat view.
 */
export function usePendingUserInputDraft(scope: PendingUserInputDraftScope) {
  const { requestKey, questionKeys: keys } = pendingUserInputDraftKeys(scope);
  const storedPendingAnswerDrafts = usePendingUserInputAnswers(
    (state) => state[requestKey] ?? EMPTY_PENDING_USER_INPUT_ANSWERS,
  );
  const activePendingQuestionIndex = usePendingUserInputQuestionIndex(
    (state) => state[requestKey] ?? initialQuestionIndex(scope.activePendingUserInput),
  );
  const questionComposerDrafts = useComposerDraftStore(
    useShallow(selectQuestionComposerDrafts(keys)),
  );
  const questionUploadsBlocked = useAttachmentUploadStore(
    useShallow(selectQuestionUploadsBlocked(keys, questionComposerDrafts, scope.environmentId)),
  );
  const questionPreparations = useQuestionAttachmentPreparation(
    useShallow(selectQuestionPreparations(keys)),
  );
  return deriveActivePendingDraft(
    scope,
    storedPendingAnswerDrafts,
    activePendingQuestionIndex,
    questionComposerDrafts,
    questionUploadsBlocked,
    questionPreparations,
  );
}

// Request callbacks read drafts when called, so the chat view never subscribes to them.
function readPendingUserInputDraft(scope: PendingUserInputDraftScope) {
  const { requestKey, questionKeys: keys } = pendingUserInputDraftKeys(scope);
  const questionComposerDrafts = selectQuestionComposerDrafts(keys)(
    useComposerDraftStore.getState(),
  );
  return deriveActivePendingDraft(
    scope,
    usePendingUserInputAnswers.getState()[requestKey] ?? EMPTY_PENDING_USER_INPUT_ANSWERS,
    usePendingUserInputQuestionIndex.getState()[requestKey] ??
      initialQuestionIndex(scope.activePendingUserInput),
    questionComposerDrafts,
    selectQuestionUploadsBlocked(
      keys,
      questionComposerDrafts,
      scope.environmentId,
    )(useAttachmentUploadStore.getState()),
    selectQuestionPreparations(keys)(useQuestionAttachmentPreparation.getState()),
  );
}

function copyPreview(
  imageId: string,
  drafts: ReadonlyArray<{ readonly draft: ComposerThreadDraftState | null | undefined }>,
) {
  const image = drafts.flatMap(({ draft }) => draft?.images ?? []).find(({ id }) => id === imageId);
  return image ? URL.createObjectURL(image.file) : "";
}

function makePendingCustomAnswerSetter(input: {
  readonly activePendingUserInput: PendingUserInput | null;
  readonly activePendingRequestKey: string;
  readonly writePrompt: (prompt: string) => void;
  readonly withdrawRestoredAnswer: (questionId: string, value: string) => void;
  readonly setPendingUserInputAnswersByRequestId: (
    update: SetStateAction<Record<string, Record<string, PendingUserInputDraftAnswer>>>,
  ) => void;
}) {
  return (questionId: string, value: string) => {
    const { activePendingUserInput, activePendingRequestKey } = input;
    if (!activePendingUserInput) {
      return;
    }
    const question = activePendingUserInput.questions.find((entry) => entry.id === questionId);
    if (!question || question.allowCustomAnswer === false) {
      return;
    }
    input.writePrompt(value);
    input.withdrawRestoredAnswer(questionId, value);
    input.setPendingUserInputAnswersByRequestId((existing) => ({
      ...existing,
      [activePendingRequestKey]: {
        ...existing[activePendingRequestKey],
        [questionId]: setPendingUserInputCustomAnswer(
          question,
          existing[activePendingRequestKey]?.[questionId],
          value,
        ),
      },
    }));
    // Resetting selection before rendering can re-enter Lexical with stale skill-token offsets.
  };
}

export function usePendingThreadRequests(input: {
  readonly environmentId: EnvironmentId;
  readonly activeThreadId: ThreadId | null;
  readonly serverProjection: ThreadStructure | null;
  readonly supportsQuestionAttachments: boolean;
  /** False for an older server, which drops an option with text beside it for some agents. */
  readonly supportsOptionWithText: boolean;
  readonly composerDraftTarget: ScopedThreadRef | DraftId;
  readonly setComposerDraftPrompt: (target: ScopedThreadRef | DraftId, prompt: string) => void;
  readonly promptRef: { current: string };
  readonly composerRef: RefObject<ChatComposerHandle | null>;
  readonly setThreadError: (threadId: ThreadId, error: string | null) => void;
  readonly turnRunning: boolean;
  /** Shows an answer that will be a message of its own, until the server's copy arrives. */
  readonly showSentMessage: (message: ChatMessage) => void;
  readonly takeBackSentMessage: (message: ChatMessage) => void;
}) {
  const m = useMessages();
  const {
    environmentId,
    activeThreadId,
    serverProjection,
    supportsQuestionAttachments,
    supportsOptionWithText,
    composerDraftTarget,
    setComposerDraftPrompt,
    promptRef,
    composerRef,
    setThreadError,
    turnRunning,
    showSentMessage,
    takeBackSentMessage,
  } = input;
  const respondToThreadApproval = useOrchestrationCommand(threadEnvironment.respondToApproval, {
    reportFailure: false,
  });
  const respondToThreadUserInput = useOrchestrationCommand(threadEnvironment.respondToUserInput, {
    reportFailure: false,
  });
  const dismissThreadUserInput = useAtomCommand(threadEnvironment.dismissUserInput, {
    reportFailure: false,
  });
  const userInputResponsesInFlight = useRef(new Set<string>());
  // In the order the text went into the thread draft, which is how a copy is found again.
  const displacedAnswers = useRef<
    Array<{
      readonly draft: string;
      readonly key: string;
      readonly text: string;
      readonly attachmentIds: ReadonlyArray<string>;
    }>
  >([]);
  // This hook outlives a thread switch, and each thread has its own draft.
  const displacedDraftKey =
    typeof composerDraftTarget === "string"
      ? composerDraftTarget
      : `${composerDraftTarget.environmentId}:${composerDraftTarget.threadId}`;
  const [respondingRequestIds, setRespondingRequestIds] = useState<RuntimeRequestId[]>([]);
  const [respondingUserInputRequestIds, setRespondingUserInputRequestIds] = useState<
    RuntimeRequestId[]
  >([]);
  // Kept after a success: the reply can arrive before the projection that drops the request.
  const [sentAnswers, setSentAnswers] = useState<ReadonlyArray<SentAnswer>>([]);
  /** A question back on its way, shown on the card before the server has it. */
  const [askedBack, setAskedBack] = useState<{
    readonly requestId: RuntimeRequestId;
    readonly questionId: string;
    readonly text: string;
    /** When the question back before it was asked, which tells the card's own one apart. */
    readonly afterAskedAt: number | undefined;
  } | null>(null);
  const setPendingUserInputAnswersByRequestId = usePendingUserInputAnswers.setState;
  const setPendingUserInputQuestionIndexByRequestId = usePendingUserInputQuestionIndex.setState;
  const pendingRequests =
    serverProjection !== null && serverProjection.thread.id === activeThreadId
      ? derivePendingThreadRequests(serverProjection)
      : NO_PENDING_REQUESTS;
  // The projection changes on every streamed event, so shared empties keep the
  // composer and approval panel from re-rendering while nothing is pending.
  const pendingApprovals =
    pendingRequests.approvals.length === 0
      ? NO_PENDING_APPROVALS
      : derivePendingApprovals(pendingRequests.approvals);
  const unsentUserInputs = pendingRequests.userInputs.filter(
    (request) => !sentAnswers.some(({ requestId }) => requestId === request.requestId),
  );
  const openInputs =
    unsentUserInputs.length === 0 || activeThreadId === null
      ? NO_OPEN_INPUTS
      : splitReviews(derivePendingUserInputs(unsentUserInputs), {
          environmentId,
          threadId: activeThreadId,
        });
  const { pendingReviews } = openInputs;
  const chosenRequestId = useChosenUserInputRequest((state) =>
    activeThreadId === null
      ? undefined
      : state[scopedThreadKey(scopeThreadRef(environmentId, activeThreadId))],
  );
  const waitingInputs = openInputs.pendingUserInputs.some((input) => input.later)
    ? openInputs.pendingUserInputs.filter(
        (input) => !input.later || input.requestId === chosenRequestId,
      )
    : openInputs.pendingUserInputs;
  const chosenRequestIndex = Math.max(
    0,
    waitingInputs.findIndex((input) => input.requestId === chosenRequestId),
  );
  const pendingUserInputs = withRequestFirst(waitingInputs, chosenRequestIndex);
  const activePendingUserInput = pendingUserInputs[0] ?? null;
  const waitingQuestions = countWaitingQuestions(waitingInputs, chosenRequestIndex);
  const activePendingRequestKey = userInputDraftKey(
    environmentId,
    activeThreadId,
    activePendingUserInput?.requestId,
  );
  const draftScope = {
    environmentId,
    activeThreadId,
    activePendingUserInput,
    supportsQuestionAttachments,
  };
  const activePendingIsResponding = activePendingUserInput
    ? activePendingUserInput.responseCapability === "not_resumable" ||
      respondingUserInputRequestIds.includes(activePendingUserInput.requestId)
    : false;
  const activePendingApproval = pendingApprovals[0] ?? null;
  const confirmPossibleDecisionKey = () =>
    requestConfirmDialog(m(msg("Send this possible key anyway?")), {
      confirmLabel: m(msg("Send anyway")),
    });

  const onRespondToApproval = async (
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
    feedback?: string,
  ) => {
    if (!activeThreadId || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope))
      return;
    if (
      pendingApprovals.find((approval) => approval.requestId === requestId)?.responseCapability !==
      "live"
    )
      return;

    setRespondingRequestIds((existing) =>
      existing.includes(requestId) ? existing : [...existing, requestId],
    );
    const result = await respondToThreadApproval({
      environmentId,
      input: {
        threadId: activeThreadId,
        requestId,
        decision,
        ...(feedback === undefined ? {} : { feedback }),
      },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      setThreadError(
        activeThreadId,
        thrownErrorMessage(error, m) ?? m(msg("Failed to submit approval decision.")),
      );
    }
    setRespondingRequestIds((existing) => existing.filter((id) => id !== requestId));
    return result;
  };
  const onRespondToApprovalStable = useStableCallback(onRespondToApproval);

  const onRespondToUserInput = async (
    requestId: RuntimeRequestId,
    answers: Record<string, unknown>,
    skippedQuestionIds: ReadonlyArray<string>,
  ) => {
    if (!activeThreadId || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope))
      return;
    const pendingInput = pendingUserInputs.find((input) => input.requestId === requestId);
    if (!pendingInput || pendingInput.responseCapability === "not_resumable") return;
    const responseKey = JSON.stringify([environmentId, activeThreadId, requestId]);
    if (userInputResponsesInFlight.current.has(responseKey)) return;
    userInputResponsesInFlight.current.add(responseKey);
    const answerDraftKey = userInputDraftKey(environmentId, activeThreadId, requestId);
    const answerDraftBeforePreparation = usePendingUserInputAnswers.getState()[answerDraftKey];
    setRespondingUserInputRequestIds((existing) =>
      existing.includes(requestId) ? existing : [...existing, requestId],
    );
    const prepareAndRespond = async () => {
      const attachmentsByQuestionId = new Map<string, UserInputAttachments[string]>();
      let providerAnswers = { ...answers };
      const threadDraft = useComposerDraftStore.getState().getComposerDraft(composerDraftTarget);
      const pick =
        typeof composerDraftTarget !== "string" &&
        threadDraft?.modelSelectionExplicit &&
        threadDraft.activeProvider
          ? threadDraft.modelSelectionByProvider[threadDraft.activeProvider]
          : undefined;
      const questionDrafts = pendingInput.questions.map((question) => {
        const target = questionAttachmentDraftId(
          environmentId,
          activeThreadId,
          requestId,
          question.id,
        );
        const draft = useComposerDraftStore.getState().getComposerDraft(target);
        return { question, target, draft };
      });
      for (const { question, target, draft } of questionDrafts) {
        if ((useQuestionAttachmentPreparation.getState().counts[target] ?? 0) > 0) return;
        // A skipped optional question has no entry and must not gain an undefined one.
        if (Object.hasOwn(answers, question.id)) {
          const { options } = question;
          const projected = projectPendingUserInputAnswer(
            answers[question.id],
            answerContextRecords(draft, threadDraft),
          );
          const named = (entry: unknown) =>
            typeof entry === "string" && isTypedAnswer(question, entry)
              ? nameMentionedOptions(entry, options)
              : entry;
          providerAnswers[question.id] = Array.isArray(projected)
            ? projected.map(named)
            : named(projected);
        }
        const attachments = draft ? [...draft.images, ...draft.files] : [];
        if (attachments.length === 0) continue;
        await refreshExpiredAttachmentUploads({
          environmentId,
          images: attachments,
          draftTarget: target,
        });
        if (
          composerDraftContentChanged(
            draft,
            useComposerDraftStore.getState().getComposerDraft(target),
          )
        ) {
          setThreadError(
            activeThreadId,
            m(msg("Answer changed while preparing attachments. Review it and send again.")),
          );
          return;
        }
        const uploaded = getUploadedAttachments({ environmentId, images: attachments });
        if (!uploaded) {
          setThreadError(
            activeThreadId,
            m(msg("Wait for attachments to finish uploading, or remove failed uploads.")),
          );
          return;
        }
        attachmentsByQuestionId.set(question.id, uploaded as UserInputAttachments[string]);
      }
      // A card's answer reaches the agent as a message, which older servers write from both parts.
      if (!supportsOptionWithText && pendingInput.responseCapability === "live") {
        providerAnswers = answersForProvider(pendingInput.questions, providerAnswers);
      }
      const hasKey = Object.values(providerAnswers)
        .flat()
        .some((answer) => typeof answer === "string" && containsDecisionSecret(answer));
      if (hasKey && !(await confirmPossibleDecisionKey())) return;
      if (
        usePendingUserInputAnswers.getState()[answerDraftKey] !== answerDraftBeforePreparation ||
        questionDrafts.some(
          ({ target, draft }) =>
            (useQuestionAttachmentPreparation.getState().counts[target] ?? 0) > 0 ||
            composerDraftContentChanged(
              draft,
              useComposerDraftStore.getState().getComposerDraft(target),
            ),
        )
      ) {
        setThreadError(
          activeThreadId,
          m(msg("Answer changed while preparing attachments. Review it and send again.")),
        );
        return;
      }
      if (questionDrafts.some(({ target }) => notifyIfDraftWorkPending(target, m))) return;
      const unmarkAnswerSent = markAnswerSent(environmentId, activeThreadId, requestId);
      const questionAnswer = {
        requestId,
        answers: {
          ...providerAnswers,
          ...(pendingInput.supportsSkippedAnswers
            ? Object.fromEntries(skippedQuestionIds.map((id) => [id, SKIPPED_QUESTION_ANSWER]))
            : {}),
        },
        attachmentsByQuestionId: Object.fromEntries(attachmentsByQuestionId),
        questionTextById: Object.fromEntries(
          pendingInput.questions.map(({ id, question }) => [id, question]),
        ),
      };
      const item = serverProjection?.turnItems.findLast(
        (candidate) => candidate.type === "user_input_request" && candidate.requestId === requestId,
      );
      const now = new Date().toISOString();
      // An agent that waits for the answer, or a running turn, gets it on the card instead.
      const ownMessage: ChatMessage | null =
        item?.type === "user_input_request" &&
        pendingInput.responseCapability === "message" &&
        pendingInput.responseMode !== "tool" &&
        !turnRunning
          ? {
              id: decisionAnswerMessageId(requestId),
              role: "user",
              ...readSentAnswer({ ...item, questionAnswer }, m),
              attachments: optimisticMessageAttachments(
                questionDrafts.flatMap(({ draft }) =>
                  draft ? [...draft.images, ...draft.files] : [],
                ),
              ).map((attachment) =>
                // The question's draft revokes its own previews as soon as the card closes.
                attachment.type === "image" && attachment.previewUrl.startsWith("blob:")
                  ? { ...attachment, previewUrl: copyPreview(attachment.id, questionDrafts) }
                  : attachment,
              ),
              runId: null,
              streaming: false,
              createdAt: now,
              updatedAt: now,
            }
          : null;
      setSentAnswers((existing) => [...existing, { requestId, questionAnswer }]);
      if (ownMessage) showSentMessage(ownMessage);
      setThreadError(activeThreadId, null);
      const result = await respondToThreadUserInput({
        environmentId,
        input: {
          threadId: activeThreadId,
          requestId,
          answers: providerAnswers,
          ...(skippedQuestionIds.length === 0 ? {} : { skippedQuestionIds }),
          ...questionAnswerModel(pendingInput, serverProjection?.thread.modelSelection, pick),
          ...(attachmentsByQuestionId.size > 0
            ? { attachmentsByQuestionId: Object.fromEntries(attachmentsByQuestionId) }
            : {}),
        },
      });
      if (result._tag === "Failure") {
        unmarkAnswerSent();
        setSentAnswers((existing) => existing.filter((sent) => sent.requestId !== requestId));
        if (ownMessage) takeBackSentMessage(ownMessage);
      }
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        setThreadError(
          activeThreadId,
          thrownErrorMessage(error, m) ?? m(msg("Failed to submit user input.")),
        );
      }
      return result;
    };
    return prepareAndRespond().finally(() => {
      userInputResponsesInFlight.current.delete(responseKey);
      setRespondingUserInputRequestIds((existing) => existing.filter((id) => id !== requestId));
    });
  };

  const onDismissUserInput = async (requestId: RuntimeRequestId) => {
    if (!activeThreadId) return;

    setRespondingUserInputRequestIds((existing) =>
      existing.includes(requestId) ? existing : [...existing, requestId],
    );
    const result = await dismissThreadUserInput({
      environmentId,
      input: { threadId: activeThreadId, requestId },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      setThreadError(
        activeThreadId,
        thrownErrorMessage(error, m) ?? m(msg("Failed to dismiss the question.")),
      );
    }
    if (result._tag === "Success") {
      rememberClosedCard(scopeThreadRef(environmentId, activeThreadId), requestId);
    }
    setRespondingUserInputRequestIds((existing) => existing.filter((id) => id !== requestId));
    return result;
  };
  const onDismissUserInputStable = useStableCallback(onDismissUserInput);

  const setActivePendingUserInputQuestionIndex = (nextQuestionIndex: number) => {
    if (!activePendingUserInput) {
      return;
    }
    setPendingUserInputQuestionIndexByRequestId((existing) => ({
      ...existing,
      [activePendingRequestKey]: nextQuestionIndex,
    }));
  };

  /** False when what the question holds could not be set aside; it then keeps its answer. */
  const replaceActivePendingUserInputAnswer = (
    questionId: string,
    replace: (
      question: PendingUserInput["questions"][number],
      draft: PendingUserInputDraftAnswer | undefined,
    ) => PendingUserInputDraftAnswer,
  ) => {
    if (!activePendingUserInput) {
      return false;
    }
    // A choice or a skip replaces the custom answer. Anything typed there is the user's text, so it
    // goes back to the thread draft instead of vanishing, with what was attached to it.
    const displacedAnswer =
      readPendingUserInputDraft(draftScope).activePendingDraftAnswers[questionId]?.customAnswer;
    const currentPrompt =
      useComposerDraftStore.getState().getComposerDraft(composerDraftTarget)?.prompt ?? "";
    const nextPrompt = carryDisplacedCustomAnswerIntoPrompt(currentPrompt, displacedAnswer);
    const questionTarget = activeThreadId
      ? questionAttachmentDraftId(
          environmentId,
          activeThreadId,
          activePendingUserInput.requestId,
          questionId,
        )
      : null;
    // The answer can be attachments alone, so they leave the question with or without text.
    // Without room for them the option is not taken: they would be sent with it.
    const attachmentIds =
      activeThreadId && questionTarget
        ? setQuestionAttachmentsAside(questionTarget, composerDraftTarget, {
            environmentId,
            threadId: activeThreadId,
          })
        : [];
    if (attachmentIds === null) {
      toastManager.add({
        type: "error",
        title: m(msg("The attachment limit has been reached.")),
        data: { threadRef: activeThreadId ? { environmentId, threadId: activeThreadId } : null },
      });
      return false;
    }
    if (nextPrompt !== currentPrompt) {
      setComposerDraftPrompt(composerDraftTarget, nextPrompt);
      displacedAnswers.current.push({
        draft: displacedDraftKey,
        key: `${activePendingRequestKey}:${questionId}`,
        text: displacedAnswer ?? "",
        attachmentIds,
      });
      toastManager.add({
        type: "info",
        title: m(msg("Your typed text was set aside")),
        description: m(msg("It will be back in the composer once the question is answered.")),
        data: { threadRef: activeThreadId ? { environmentId, threadId: activeThreadId } : null },
      });
      if (questionTarget) {
        const store = useComposerDraftStore.getState();
        store.addThreadContexts(
          composerDraftTarget,
          threadContextsReferencedByAnswer(
            displacedAnswer ?? "",
            store.getComposerDraft(questionTarget)?.threadContexts ?? [],
          ),
          { appendReference: false },
        );
      }
    }
    setPendingUserInputAnswersByRequestId((existing) => {
      const question = activePendingUserInput.questions.find((entry) => entry.id === questionId);
      if (!question) {
        return existing;
      }

      return {
        ...existing,
        [activePendingRequestKey]: {
          ...existing[activePendingRequestKey],
          [questionId]: replace(question, existing[activePendingRequestKey]?.[questionId]),
        },
      };
    });
    promptRef.current = "";
    composerRef.current?.resetCursorState({ cursor: 0 });
    return true;
  };
  const onSelectActivePendingUserInputOption = (questionId: string, optionValue: string) => {
    const question = activePendingUserInput?.questions.find((entry) => entry.id === questionId);
    if (!question || !takesOptionsWithText(question)) {
      return replaceActivePendingUserInputAnswer(questionId, (entry, draft) =>
        togglePendingUserInputOptionSelection(entry, draft, optionValue),
      );
    }
    // The option joins what is typed and attached, so nothing has to be set aside.
    setPendingUserInputAnswersByRequestId((existing) => {
      const answers = existing[activePendingRequestKey];
      return {
        ...existing,
        [activePendingRequestKey]: {
          ...answers,
          [questionId]: togglePendingUserInputOptionSelection(
            question,
            answers?.[questionId],
            optionValue,
          ),
        },
      };
    });
    return true;
  };
  const onSelectActivePendingUserInputOptionStable = useStableCallback(
    onSelectActivePendingUserInputOption,
  );

  const writePrompt = useStableCallback((prompt: string) => {
    promptRef.current = prompt;
  });
  // Undo can put set-aside text back into the answer; left in the draft too, it is sent twice.
  const withdrawRestoredAnswer = useStableCallback((questionId: string, value: string) => {
    const key = `${activePendingRequestKey}:${questionId}`;
    const entries = displacedAnswers.current;
    const index = entries.findLastIndex(
      (entry) =>
        entry.draft === displacedDraftKey &&
        entry.key === key &&
        entry.text.trim() === value.trim(),
    );
    const displaced = entries[index];
    if (displaced === undefined) return;
    const later = entries
      .slice(index + 1)
      .filter((entry) => entry.draft === displaced.draft)
      .map((entry) => entry.text);
    displacedAnswers.current = entries.filter((entry) => entry !== displaced);
    const currentPrompt =
      useComposerDraftStore.getState().getComposerDraft(composerDraftTarget)?.prompt ?? "";
    const nextPrompt = withdrawDisplacedCustomAnswerFromPrompt(
      currentPrompt,
      displaced.text,
      later,
    );
    if (nextPrompt !== currentPrompt) setComposerDraftPrompt(composerDraftTarget, nextPrompt);
    if (activeThreadId && activePendingUserInput && displaced.attachmentIds.length > 0) {
      const questionTarget = questionAttachmentDraftId(
        environmentId,
        activeThreadId,
        activePendingUserInput.requestId,
        questionId,
      );
      const ids = new Set(displaced.attachmentIds);
      const moved = moveDraftAttachments(composerDraftTarget, questionTarget, ids);
      for (const id of moved) ids.delete(id);
      // Images set aside while preparing finish, or are still preparing, in the thread draft.
      if (ids.size > 0) {
        const thread = { environmentId, threadId: activeThreadId };
        for (const id of moveDraftAttachments(thread, questionTarget, ids)) ids.delete(id);
        const preparing = returnPreparingComposerImagesFromThread(thread, questionTarget, ids);
        changeQuestionAttachmentPreparation(questionTarget, preparing.length);
      }
    }
  });
  const onChangeActivePendingUserInputCustomAnswer = makePendingCustomAnswerSetter({
    activePendingUserInput,
    activePendingRequestKey,
    writePrompt,
    withdrawRestoredAnswer,
    setPendingUserInputAnswersByRequestId,
  });

  const onAskActivePendingUserInput = useStableCallback(
    async (questionId: string, rawText: string) => {
      const typed = rawText.trim();
      if (
        !activeThreadId ||
        !activePendingUserInput ||
        !typed ||
        activePendingUserInput.supportsClarification !== true ||
        !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
      )
        return false;
      const text = nameMentionedOptions(
        typed,
        activePendingUserInput.questions.find(({ id }) => id === questionId)?.options ?? [],
      );
      if (text.length > 2000) {
        setThreadError(activeThreadId, m(msg("Keep the clarification to 2,000 characters.")));
        return false;
      }
      const requestId = activePendingUserInput.requestId;
      const target = questionAttachmentDraftId(
        environmentId,
        activeThreadId,
        requestId,
        questionId,
      );
      const draft = useComposerDraftStore.getState().getComposerDraft(target);
      if (notifyIfDraftWorkPending(target, m)) return false;
      if (
        (useQuestionAttachmentPreparation.getState().counts[target] ?? 0) > 0 ||
        (draft && (draft.files.length > 0 || draft.images.length > 0))
      ) {
        setThreadError(
          activeThreadId,
          m(msg("Remove the attachments and context, then send it again.")),
        );
        return false;
      }
      const responseKey = JSON.stringify([environmentId, activeThreadId, requestId]);
      if (userInputResponsesInFlight.current.has(responseKey)) return false;
      userInputResponsesInFlight.current.add(responseKey);
      setRespondingUserInputRequestIds((existing) => [...existing, requestId]);
      const draftKey = userInputDraftKey(environmentId, activeThreadId, requestId);
      const editAnswer = (
        edit: (answer: PendingUserInputDraftAnswer) => PendingUserInputDraftAnswer,
      ) =>
        setPendingUserInputAnswersByRequestId((existing) => {
          const answers = existing[draftKey];
          const answer = answers?.[questionId];
          return answer === undefined
            ? existing
            : { ...existing, [draftKey]: { ...answers, [questionId]: edit(answer) } };
        });
      const sendClarification = async () => {
        if (containsDecisionSecret(text) && !(await confirmPossibleDecisionKey())) return false;
        setAskedBack({
          requestId,
          questionId,
          text,
          afterAskedAt: activePendingUserInput.clarificationWindow?.after,
        });
        editAnswer((answer) => withoutAskedText(answer, typed));
        const result = await respondToThreadUserInput({
          environmentId,
          input: {
            threadId: activeThreadId,
            requestId,
            clarification: { questionId, text },
          },
        });
        if (result._tag === "Success") return true;
        setAskedBack(null);
        editAnswer((answer) =>
          answer.customAnswer?.trim() ? answer : { ...answer, customAnswer: rawText },
        );
        if (!isAtomCommandInterrupted(result)) {
          const error = squashAtomCommandFailure(result);
          setThreadError(
            activeThreadId,
            thrownErrorMessage(error, m) ?? m(msg("Could not send the clarification.")),
          );
        }
        return false;
      };
      return sendClarification().finally(() => {
        userInputResponsesInFlight.current.delete(responseKey);
        setRespondingUserInputRequestIds((existing) => existing.filter((id) => id !== requestId));
      });
    },
  );

  const onAdvanceActivePendingUserInput = () => {
    if (!activePendingUserInput || activePendingUserInput.responseCapability === "not_resumable") {
      return;
    }
    const { activePendingProgress, activePendingResolvedAnswers } =
      readPendingUserInputDraft(draftScope);
    if (!activePendingProgress) return;
    if (
      activeThreadId &&
      activePendingProgress.activeQuestion &&
      notifyIfDraftWorkPending(
        questionAttachmentDraftId(
          environmentId,
          activeThreadId,
          activePendingUserInput.requestId,
          activePendingProgress.activeQuestion.id,
        ),
        m,
      )
    ) {
      return;
    }
    if (activePendingProgress.isLastQuestion) {
      if (
        activeThreadId &&
        hasActiveVoiceInputForQuestionRequest(
          environmentId,
          activeThreadId,
          activePendingUserInput.requestId,
          activePendingUserInput.questions,
        )
      ) {
        return;
      }
      if (activePendingResolvedAnswers) {
        void onRespondToUserInput(
          activePendingUserInput.requestId,
          activePendingResolvedAnswers,
          skippedPendingUserInputQuestionIds(
            activePendingUserInput.questions,
            readPendingUserInputDraft(draftScope).activePendingDraftAnswers,
          ),
        );
      }
      return;
    }
    if (!activePendingProgress.canAdvance) return;
    setActivePendingUserInputQuestionIndex(activePendingProgress.questionIndex + 1);
  };

  /** Takes a question back: its text alone becomes the answer, and a card with one question is sent. */
  const onAnswerWithAskedText = useStableCallback(() => {
    const asked = activePendingUserInput?.previousClarification;
    const index =
      activePendingUserInput?.questions.findIndex(({ id }) => id === asked?.questionId) ?? -1;
    if (!activePendingUserInput || !asked || index < 0 || activePendingIsResponding) return;
    // A choice or files that are still there were not part of it, and nobody would see them go.
    if (!replaceActivePendingUserInputAnswer(asked.questionId, () => ({}))) return;
    setActivePendingUserInputQuestionIndex(index);
    onChangeActivePendingUserInputCustomAnswer(asked.questionId, asked.text);
    if (activePendingUserInput.questions.length === 1) onAdvanceActivePendingUserInput();
  });

  /** Leaves the question open on purpose and goes on; a second time takes that back. */
  const onSkipActivePendingUserInput = useStableCallback(() => {
    const { activePendingProgress } = readPendingUserInputDraft(draftScope);
    const question = activePendingProgress?.activeQuestion;
    if (
      !activePendingUserInput ||
      !question ||
      activePendingIsResponding ||
      !canSkipPendingUserInputQuestion(activePendingUserInput, question)
    )
      return;
    const skipped = activePendingProgress.activeDraft?.skipped !== true;
    if (!replaceActivePendingUserInputAnswer(question.id, () => (skipped ? { skipped } : {})))
      return;
    if (skipped && !activePendingProgress.isLastQuestion)
      setActivePendingUserInputQuestionIndex(activePendingProgress.questionIndex + 1);
  });

  const onMoveBetweenPendingQuestions = useStableCallback((step: -1 | 1) => {
    const { activePendingProgress } = readPendingUserInputDraft(draftScope);
    if (!activeThreadId || !activePendingUserInput || !activePendingProgress) return;
    const threadRef = scopeThreadRef(environmentId, activeThreadId);
    const nextIndex = activePendingProgress.questionIndex + step;
    if (activePendingUserInput.questions[nextIndex]) {
      showPendingUserInputQuestion(threadRef, activePendingUserInput.requestId, nextIndex);
      return;
    }
    const request = waitingInputs[chosenRequestIndex + step];
    if (!request) return;
    showPendingUserInputQuestion(
      threadRef,
      request.requestId,
      step > 0 ? 0 : request.questions.length - 1,
    );
  });

  return {
    /** Answers on their way, until the server's card holds them. */
    unconfirmedAnswers: sentAnswers.filter((sent) =>
      pendingRequests.userInputs.some(({ requestId }) => requestId === sent.requestId),
    ),
    pendingApprovals,
    pendingUserInputs,
    pendingReviews,
    activePendingApproval,
    activePendingUserInput,
    waitingQuestions,
    activePendingIsResponding,
    respondingRequestIds,
    onRespondToApproval: onRespondToApprovalStable,
    onDismissUserInput: onDismissUserInputStable,
    onSelectActivePendingUserInputOption: onSelectActivePendingUserInputOptionStable,
    onChangeActivePendingUserInputCustomAnswer,
    onAdvanceActivePendingUserInput,
    onSkipActivePendingUserInput,
    onAnswerWithAskedText,
    /** Until the card has the question back itself. */
    askedBack:
      askedBack !== null &&
      askedBack.requestId === activePendingUserInput?.requestId &&
      askedBack.afterAskedAt === activePendingUserInput.clarificationWindow?.after
        ? askedBack
        : null,
    onAskActivePendingUserInput: activePendingUserInput?.supportsClarification
      ? onAskActivePendingUserInput
      : undefined,
    onMoveBetweenPendingQuestions,
  };
}
