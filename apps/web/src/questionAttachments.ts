import { nameMentionedOptions } from "@concordia/client-runtime/composer-option-mentions";
import { scopedThreadKey, scopeThreadRef } from "@concordia/client-runtime/environment";
import {
  setPendingUserInputCustomAnswer,
  type PendingUserInputDraftAnswer,
  type PendingUserInputQuestion,
} from "@concordia/client-runtime/state/pending-user-input";
import {
  onThreadRequestsResolved,
  pruneResolvedUserInputDrafts,
  resolvedQuestionDraftKeys,
  type ThreadRequestsResolved,
  userInputDraftKey,
} from "@concordia/client-runtime/state/thread-requests";
import {
  type EnvironmentId,
  type OrchestrationV2UserInputQuestion,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  type RuntimeRequestId,
  type ScopedThreadRef,
  type ThreadContextRecord,
  type ThreadId,
} from "@concordia/contracts";
import { answersForProvider, withoutAttachmentLines } from "@concordia/shared/questionAnswers";
import { getMessages, msg } from "gt-react";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { create } from "zustand";
import { movePendingKeys, pendingKeyOwners } from "./components/chat/pendingKeys";
import {
  type ComposerThreadDraftState,
  type ComposerThreadTarget,
  composerTargetKey,
  DraftId,
  questionAttachmentDraftEnvironmentPrefix,
  useComposerDraftStore,
} from "./composerDraftStore";
import {
  cancelPreparingComposerImages,
  countPreparingComposerImages,
  getPreparingComposerImages,
  movePreparingComposerImagesToThread,
} from "./components/chat/preparingComposerImages";
import { toastManager } from "./components/ui/toast";
import { releaseDraftAttachments } from "./lib/attachmentUploadQueue";
import { resolveStorage } from "./lib/storage";
import {
  answerContextRecords,
  carryDisplacedCustomAnswerIntoPrompt,
  projectPendingUserInputAnswer,
  threadContextsReferencedByAnswer,
} from "./pendingUserInput";
import { hasActiveVoiceInputMatching } from "./speech/voiceInputSession";

/**
 * Edited question answers, keyed by `userInputDraftKey`; suggested answers are not stored.
 * They survive a reload, which a phone does on its own to a page in the background.
 */
export const usePendingUserInputAnswers = create<
  Record<string, Record<string, PendingUserInputDraftAnswer>>
>(() => ({}));
const ANSWERS_STORAGE_PREFIX = "concordia:question-answers:v1:";
const decodeStoredAnswers = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Record(
      Schema.String,
      Schema.Struct({
        customAnswer: Schema.optionalKey(Schema.String),
        selectedOptionValues: Schema.optionalKey(Schema.Array(Schema.String)),
        optionsBeforeText: Schema.optionalKey(Schema.Array(Schema.String)),
        skipped: Schema.optionalKey(Schema.Boolean),
      }),
    ),
  ),
);
const answersStorage = resolveStorage(
  typeof localStorage !== "undefined" ? localStorage : undefined,
);
// One entry per question request, so two windows answering different questions never overwrite
// each other. What this window edited is its own; the rest follows the window that typed it.
const answersEditedHere = new Set<string>();
let adoptingStoredAnswers = false;

function adoptStoredAnswers(requestKeys: Iterable<string>): void {
  const current = usePendingUserInputAnswers.getState();
  const next = { ...current };
  for (const key of requestKeys) {
    if (answersEditedHere.has(key)) continue;
    const stored = answersStorage.getItem(ANSWERS_STORAGE_PREFIX + key);
    const answers = decodeStoredAnswers(stored);
    if (Option.isSome(answers)) next[key] = answers.value;
    else delete next[key];
  }
  adoptingStoredAnswers = true;
  usePendingUserInputAnswers.setState(next, true);
  adoptingStoredAnswers = false;
}

usePendingUserInputAnswers.subscribe((current, previous) => {
  if (adoptingStoredAnswers) return;
  for (const key of new Set([...Object.keys(previous), ...Object.keys(current)])) {
    const answers = current[key];
    if (answers === previous[key]) continue;
    if (answers === undefined) {
      answersEditedHere.delete(key);
      answersStorage.removeItem(ANSWERS_STORAGE_PREFIX + key);
    } else {
      answersEditedHere.add(key);
      answersStorage.setItem(ANSWERS_STORAGE_PREFIX + key, JSON.stringify(answers));
    }
  }
});

if (typeof window !== "undefined" && typeof localStorage !== "undefined") {
  const requestKeyOf = (key: string) =>
    key.startsWith(ANSWERS_STORAGE_PREFIX) ? [key.slice(ANSWERS_STORAGE_PREFIX.length)] : [];
  adoptStoredAnswers(Object.keys(localStorage).flatMap(requestKeyOf));
  const onStorage = ({ key }: StorageEvent) => {
    if (key !== null) adoptStoredAnswers(requestKeyOf(key));
  };
  window.addEventListener("storage", onStorage);
  import.meta.hot?.dispose(() => window.removeEventListener("storage", onStorage));
}

export const usePendingUserInputQuestionIndex = create<Record<string, number>>(() => ({}));
/** The question request a person went to while several wait in one chat, by thread. */
export const useChosenUserInputRequest = create<Record<string, RuntimeRequestId>>(() => ({}));

/** Shows one question of one waiting request. Moving there never answers anything. */
export function showPendingUserInputQuestion(
  threadRef: ScopedThreadRef,
  requestId: RuntimeRequestId,
  questionIndex: number,
): void {
  const { environmentId, threadId } = threadRef;
  usePendingUserInputQuestionIndex.setState({
    [userInputDraftKey(environmentId, threadId, requestId)]: questionIndex,
  });
  useChosenUserInputRequest.setState({ [scopedThreadKey(threadRef)]: requestId });
}

/** Brings a waiting card to the front, at the question it was left at. */
export function choosePendingUserInput(
  threadRef: ScopedThreadRef,
  requestId: RuntimeRequestId,
): void {
  useChosenUserInputRequest.setState({ [scopedThreadKey(threadRef)]: requestId });
}

/** The requests whose cards were closed in this window, newest last, by thread. */
export const useClosedCards = create<Record<string, ReadonlyArray<RuntimeRequestId>>>(() => ({}));

export function rememberClosedCard(threadRef: ScopedThreadRef, requestId: RuntimeRequestId): void {
  forgetClosedCard(threadRef, requestId);
  const key = scopedThreadKey(threadRef);
  useClosedCards.setState((cards) => ({ [key]: [...(cards[key] ?? []), requestId] }));
}

export function forgetClosedCard(threadRef: ScopedThreadRef, requestId: RuntimeRequestId): void {
  const key = scopedThreadKey(threadRef);
  useClosedCards.setState((cards) => ({
    [key]: (cards[key] ?? []).filter((id) => id !== requestId),
  }));
}

/** Puts an item for later back into the list; its draft stays. */
export function closeLaterItem(threadRef: ScopedThreadRef): void {
  useChosenUserInputRequest.setState(
    ({ [scopedThreadKey(threadRef)]: _closed, ...rest }) => rest,
    true,
  );
}

// Tracks pending question requests observed open so off-screen voice commits ignore requests
// that resolved after the user switched threads.
const trackedPendingUserInputRequests = new Set<string>();

export function trackPendingUserInputRequest(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  requestId: RuntimeRequestId,
): void {
  trackedPendingUserInputRequests.add(userInputDraftKey(environmentId, threadId, requestId));
}

function pruneResolvedTrackedPendingRequests(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  pendingRequestIds: ReadonlyArray<string>,
): void {
  const threadPrefix = JSON.stringify([environmentId, threadId]).slice(0, -1);
  const pendingKeys = new Set(
    pendingRequestIds.map((requestId) => userInputDraftKey(environmentId, threadId, requestId)),
  );
  for (const key of trackedPendingUserInputRequests) {
    if (key.startsWith(threadPrefix) && !pendingKeys.has(key)) {
      trackedPendingUserInputRequests.delete(key);
    }
  }
}

function isPendingUserInputRequestLive(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  requestId: RuntimeRequestId,
): boolean {
  return trackedPendingUserInputRequests.has(userInputDraftKey(environmentId, threadId, requestId));
}

/** True while any question in `requestId` (or a citation inside it) has an active voice input. */
export function hasActiveVoiceInputForQuestionRequest(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  requestId: RuntimeRequestId,
  questions: ReadonlyArray<{ readonly id: string }>,
): boolean {
  const ownerKeys = new Set<string>(
    questions.map((question) =>
      questionAttachmentDraftId(environmentId, threadId, requestId, question.id),
    ),
  );
  const citationPrefixes = [...ownerKeys].map(
    (key) => `${JSON.stringify(["citation", key]).slice(0, -1)},`,
  );
  return hasActiveVoiceInputMatching(
    (ownerKey) =>
      ownerKeys.has(ownerKey) || citationPrefixes.some((prefix) => ownerKey.startsWith(prefix)),
  );
}

/** Reads the stored custom answer (or seeded initial answer) while the request is still pending. */
function readStoredPendingUserInputCustomAnswer(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  requestId: RuntimeRequestId,
  question: Pick<PendingUserInputQuestion, "id" | "allowCustomAnswer" | "initialAnswer">,
): string | null {
  if (question.allowCustomAnswer === false) return null;
  if (!isPendingUserInputRequestLive(environmentId, threadId, requestId)) return null;
  const requestKey = userInputDraftKey(environmentId, threadId, requestId);
  const stored = usePendingUserInputAnswers.getState()[requestKey];
  if (stored && Object.hasOwn(stored, question.id)) {
    return stored[question.id]?.customAnswer ?? "";
  }
  return question.initialAnswer ?? "";
}

/** Writes a custom answer into the pending question store while the request is still pending. */
function writeStoredPendingUserInputCustomAnswer(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  requestId: RuntimeRequestId,
  question: PendingUserInputQuestion,
  customAnswer: string,
): boolean {
  if (question.allowCustomAnswer === false) return false;
  if (!isPendingUserInputRequestLive(environmentId, threadId, requestId)) return false;
  const requestKey = userInputDraftKey(environmentId, threadId, requestId);
  usePendingUserInputAnswers.setState((existing) => ({
    ...existing,
    [requestKey]: {
      ...existing[requestKey],
      [question.id]: setPendingUserInputCustomAnswer(
        question,
        existing[requestKey]?.[question.id],
        customAnswer,
      ),
    },
  }));
  return true;
}

/** Persistent voice-draft adapter for a pending question answer stored in Zustand. */
export function createPendingUserInputVoicePersistentDraft(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly requestId: RuntimeRequestId;
  readonly question: PendingUserInputQuestion;
  readonly questionIndex: number;
  readonly onOpen: () => void;
}) {
  const { environmentId, threadId, requestId, question, questionIndex, onOpen } = input;
  return {
    readStoredText: () =>
      readStoredPendingUserInputCustomAnswer(environmentId, threadId, requestId, question),
    commitStoredText: (text: string) => {
      writeStoredPendingUserInputCustomAnswer(environmentId, threadId, requestId, question, text);
    },
    open: () => {
      showPendingUserInputQuestion(
        scopeThreadRef(environmentId, threadId),
        requestId,
        questionIndex,
      );
      onOpen();
    },
  };
}

function questionAttachmentDraftPrefix(environmentId: EnvironmentId, threadId: ThreadId): string {
  return `${questionAttachmentDraftEnvironmentPrefix(environmentId)}${encodeURIComponent(JSON.stringify(threadId))}-`;
}

export function questionAttachmentDraftId(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  requestId: string,
  questionId: string,
): DraftId {
  return DraftId.make(
    `${questionAttachmentDraftPrefix(environmentId, threadId)}${encodeURIComponent(JSON.stringify([requestId, questionId]))}`,
  );
}

type OpenQuestionAttachmentDraft = {
  readonly draftId: DraftId;
  readonly requestKeys: ReadonlyArray<DraftId>;
};

const openQuestionDrafts = new Map<string, OpenQuestionAttachmentDraft>();

export function openQuestionAttachmentDraft(
  threadRef: ScopedThreadRef,
): OpenQuestionAttachmentDraft | null {
  return openQuestionDrafts.get(scopedThreadKey(threadRef)) ?? null;
}

export function countQuestionRequestAttachments(draftId: DraftId): number | null {
  for (const draft of openQuestionDrafts.values()) {
    if (draft.draftId === draftId) return countQuestionAttachments(draft.requestKeys);
  }
  return null;
}

export function trackOpenQuestionAttachmentDraft(
  threadRef: ScopedThreadRef,
  draft: OpenQuestionAttachmentDraft,
): () => void {
  const key = scopedThreadKey(threadRef);
  openQuestionDrafts.set(key, draft);
  return () => {
    if (openQuestionDrafts.get(key) === draft) openQuestionDrafts.delete(key);
  };
}

export const useQuestionAttachmentPreparation = create<{ counts: Record<string, number> }>(() => ({
  counts: {},
}));

export function countQuestionAttachments(keys: ReadonlyArray<DraftId>): number {
  const store = useComposerDraftStore.getState();
  const { counts } = useQuestionAttachmentPreparation.getState();
  return keys.reduce((total, key) => {
    const draft = store.getComposerDraft(key);
    return total + (draft?.images.length ?? 0) + (draft?.files.length ?? 0) + (counts[key] ?? 0);
  }, 0);
}

// Setting a question's attachments aside or clearing it ends its slot, even when a later
// attachment reopens the same key; work held on the old slot must not land in the new one.
const preparationSlots = new Map<string, object>();

/** Reserves a question attachment slot for work that lands later, until it is released. */
export function holdQuestionAttachmentPreparation(key: DraftId) {
  let slot = preparationSlots.get(key);
  if (!slot) {
    slot = {};
    preparationSlots.set(key, slot);
  }
  const held = slot;
  let holding = true;
  changeQuestionAttachmentPreparation(key, 1);
  const owns = () => preparationSlots.get(key) === held;
  return {
    owns,
    release: () => {
      if (!holding) return;
      holding = false;
      if (owns()) changeQuestionAttachmentPreparation(key, -1);
    },
  };
}

function endQuestionAttachmentPreparation(key: DraftId): void {
  preparationSlots.delete(key);
  useQuestionAttachmentPreparation.setState(({ counts }) => {
    const next = { ...counts };
    delete next[key];
    return { counts: next };
  });
}

export function changeQuestionAttachmentPreparation(key: DraftId, delta: number): void {
  useQuestionAttachmentPreparation.setState((state) =>
    delta < 0 && !(key in state.counts)
      ? state
      : {
          counts: { ...state.counts, [key]: Math.max(0, (state.counts[key] ?? 0) + delta) },
        },
  );
}

/** Releases the draft's attachments except `keepIds`, which have moved to another draft. */
export function clearQuestionAttachmentDraft(
  key: DraftId,
  keepIds: ReadonlySet<string> = new Set(),
): void {
  const store = useComposerDraftStore.getState();
  const draft = store.getComposerDraft(key);
  if (draft) {
    releaseDraftAttachments([...draft.images, ...draft.files].filter(({ id }) => !keepIds.has(id)));
    for (const image of draft.images) {
      if (!keepIds.has(image.id) && image.previewUrl.startsWith("blob:")) {
        URL.revokeObjectURL(image.previewUrl);
      }
    }
  }
  store.clearComposerContent(key);
  if (countPreparingComposerImages(key) > 0) cancelPreparingComposerImages(key);
  endQuestionAttachmentPreparation(key);
}

/**
 * Moves a draft's files and images (only `ids`, when given) to another draft and returns the
 * ids that arrived. One the destination has no room for, or already holds a copy of, is
 * released. Thread chips stay behind: an answer restored with undo still references them.
 */
export function moveDraftAttachments(
  from: ComposerThreadTarget,
  to: ComposerThreadTarget,
  ids?: ReadonlySet<string>,
): string[] {
  const store = useComposerDraftStore.getState();
  const draft = store.getComposerDraft(from);
  const wanted = ({ id }: { readonly id: string }) => ids === undefined || ids.has(id);
  const images = draft?.images.filter(wanted) ?? [];
  const files = draft?.files.filter(wanted) ?? [];
  const attachments = [...images, ...files];
  if (!draft || attachments.length === 0) return [];
  store.addImages(to, images);
  store.addFiles(to, files);
  const destination = useComposerDraftStore.getState().getComposerDraft(to);
  const arrived = new Set(
    [...(destination?.images ?? []), ...(destination?.files ?? [])].map(({ id }) => id),
  );
  // Only a mounted composer re-serializes images, so carry their saved copies for a reload.
  void store.appendPersistedAttachments(to, images, draft.persistedAttachments);
  releaseDraftAttachments(attachments.filter(({ id }) => !arrived.has(id)));
  store.removeMovedAttachments(from, new Set(attachments.map(({ id }) => id)));
  return attachments.filter(({ id }) => arrived.has(id)).map(({ id }) => id);
}

/** The files and images `draft` holds or is still compressing; each takes a send slot. */
function countDraftAttachments(draft: ComposerThreadTarget): number {
  const current = useComposerDraftStore.getState().getComposerDraft(draft);
  return (
    (current?.images.length ?? 0) +
    (current?.files.length ?? 0) +
    countPreparingComposerImages(composerTargetKey(draft))
  );
}

/**
 * An option replaced the question's custom answer, which can be attachments alone, so they
 * leave the question for `target`; left behind, they would be sent with the option.
 * Images still compressing land, under the ids returned, in the thread's own draft. A
 * destination without room for all of them would release the rest, so nothing moves: null.
 */
export function setQuestionAttachmentsAside(
  key: DraftId,
  target: ComposerThreadTarget,
  thread: ScopedThreadRef,
): string[] | null {
  const moving = countDraftAttachments(key);
  const preparing = countPreparingComposerImages(key);
  const { getComposerDraft } = useComposerDraftStore.getState();
  const sameDraft = getComposerDraft(target) === getComposerDraft(thread);
  const max = PROVIDER_SEND_TURN_MAX_ATTACHMENTS;
  if (
    countDraftAttachments(target) + (sameDraft ? moving : moving - preparing) > max ||
    countDraftAttachments(thread) + (sameDraft ? moving : preparing) > max
  ) {
    return null;
  }
  const preparingIds = getPreparingComposerImages(key).map(({ id }) => id);
  if (preparingIds.length > 0) movePreparingComposerImagesToThread(key, thread);
  // Downloads in flight hold this slot too; ending it keeps them off the question.
  endQuestionAttachmentPreparation(key);
  return [...moveDraftAttachments(key, target), ...preparingIds];
}

/** Clears the thread's question attachment drafts for every request outside `pendingRequestIds`. */
function pruneResolvedQuestionAttachmentDrafts(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  pendingRequestIds: ReadonlyArray<string>,
): void {
  const keys = new Set([
    ...Object.keys(useComposerDraftStore.getState().draftsByThreadKey),
    ...Object.keys(useQuestionAttachmentPreparation.getState().counts),
    ...pendingKeyOwners(),
  ]);
  const prefix = questionAttachmentDraftPrefix(environmentId, threadId);
  for (const key of resolvedQuestionDraftKeys(keys, prefix, pendingRequestIds)) {
    clearQuestionAttachmentDraft(DraftId.make(key));
  }
}

export function tellAnsweredElsewhere(threadRef: ScopedThreadRef): void {
  void getMessages().then((m) =>
    toastManager.add({
      id: `answered-elsewhere:${scopedThreadKey(threadRef)}`,
      type: "info",
      title: m(msg("This question was answered somewhere else")),
      description: m(msg("Your own answer was not sent. It is now in the message box.")),
      data: { threadRef },
    }),
  );
}

const answersSentHere = new Set<string>();

/** Marks an answer as on its way from this window; the result undoes that when it was refused. */
export function markAnswerSent(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  requestId: RuntimeRequestId,
): () => void {
  const key = userInputDraftKey(environmentId, threadId, requestId);
  answersSentHere.add(key);
  return () => void answersSentHere.delete(key);
}

/** Whether a draft's text is the one that closed the question, not one another device replaced. */
function wasAnswerSent(
  { customAnswer, selectedOptionValues = [] }: PendingUserInputDraftAnswer,
  questionDraft: ComposerThreadDraftState | null,
  threadDraft: ComposerThreadDraftState | null,
  sentTexts: ReadonlyArray<string>,
  question: OrchestrationV2UserInputQuestion | undefined,
): boolean {
  if (!customAnswer?.trim()) return true;
  const typed = String(
    projectPendingUserInputAnswer(customAnswer, answerContextRecords(questionDraft, threadDraft)),
  ).trim();
  const named = nameMentionedOptions(typed, question?.options ?? []);
  const own = new Set([typed, named]);
  if (question !== undefined) {
    // An older server got the chosen option in the same text.
    const { [question.id]: joined } = answersForProvider([question], {
      [question.id]: [...selectedOptionValues, named],
    });
    if (typeof joined === "string") own.add(joined);
  }
  return sentTexts.some(
    (text) => own.has(text.trim()) || own.has(withoutAttachmentLines(text).trim()),
  );
}

/** Answered questions whose text or attachments in this window were not part of the answer. */
function requestsAnsweredElsewhere({
  environmentId,
  threadId,
  answeredRequests,
}: ThreadRequestsResolved): ThreadRequestsResolved["answeredRequests"] {
  const store = useComposerDraftStore.getState();
  const threadDraft = store.getComposerDraft(scopeThreadRef(environmentId, threadId));
  const answers = usePendingUserInputAnswers.getState();
  const threadPrefix = questionAttachmentDraftPrefix(environmentId, threadId);
  const attachmentKeys = [
    ...Object.entries(store.draftsByThreadKey).flatMap(([key, draft]) =>
      draft.images.length + draft.files.length > 0 ? [key] : [],
    ),
    ...Object.keys(useQuestionAttachmentPreparation.getState().counts),
  ].filter((key) => key.startsWith(threadPrefix));
  return answeredRequests.filter(({ requestId, sentTexts, questions }) => {
    const requestKey = userInputDraftKey(environmentId, threadId, requestId);
    const sentHere = answersSentHere.delete(requestKey);
    // Without a recorded answer, this window's own cannot be told from another one.
    if (sentHere && sentTexts.length === 0) return false;
    const textUnsent = Object.entries(answers[requestKey] ?? {}).some(
      ([questionId, draft]) =>
        !wasAnswerSent(
          draft,
          store.getComposerDraft(
            questionAttachmentDraftId(environmentId, threadId, requestId, questionId),
          ),
          threadDraft,
          sentTexts,
          questions?.find(({ id }) => id === questionId),
        ),
    );
    if (textUnsent || sentHere) return textUnsent;
    const others = new Set(resolvedQuestionDraftKeys(attachmentKeys, threadPrefix, [requestId]));
    return attachmentKeys.some((key) => !others.has(key));
  });
}

/**
 * Stop cancels an open question, a provider timeout expires it and another device can
 * answer it first; none of them sent the answers typed here, so they move to the thread's
 * own draft (not a queued-message edit the composer may be showing) with the thread chips
 * they reference and every file or image attached to them. What `answered` holds stays behind.
 */
function returnUnsentAnswersToThreadDraft(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  unansweredRequestIds: ReadonlyArray<RuntimeRequestId>,
  answered: ThreadRequestsResolved["answeredRequests"],
): void {
  const answers = usePendingUserInputAnswers.getState();
  const store = useComposerDraftStore.getState();
  const target = scopeThreadRef(environmentId, threadId);
  const threadDraft = store.getComposerDraft(target);
  const currentPrompt = threadDraft?.prompt ?? "";
  let prompt = currentPrompt;
  const threadContexts: ThreadContextRecord[] = [];
  const requestIds = [...unansweredRequestIds, ...answered.map(({ requestId }) => requestId)];
  for (const requestId of requestIds) {
    const { sentTexts = [], questions } =
      answered.find((request) => request.requestId === requestId) ?? {};
    const drafts = answers[userInputDraftKey(environmentId, threadId, requestId)] ?? {};
    for (const [questionId, draft] of Object.entries(drafts)) {
      const { customAnswer } = draft;
      const questionDraft = store.getComposerDraft(
        questionAttachmentDraftId(environmentId, threadId, requestId, questionId),
      );
      const question = questions?.find(({ id }) => id === questionId);
      if (wasAnswerSent(draft, questionDraft, threadDraft, sentTexts, question)) continue;
      prompt = carryDisplacedCustomAnswerIntoPrompt(prompt, customAnswer);
      threadContexts.push(
        ...threadContextsReferencedByAnswer(
          customAnswer ?? "",
          questionDraft?.threadContexts ?? [],
        ),
      );
    }
  }
  if (prompt !== currentPrompt) {
    store.setPrompt(target, prompt);
    store.addThreadContexts(target, threadContexts, { appendReference: false });
  }

  const threadPrefix = questionAttachmentDraftPrefix(environmentId, threadId);
  const preparingKeys = Object.keys(useQuestionAttachmentPreparation.getState().counts);
  const keyOwners = [...pendingKeyOwners()];
  const otherRequestKeys = new Set(
    resolvedQuestionDraftKeys(
      [...preparingKeys, ...keyOwners, ...Object.keys(store.draftsByThreadKey)],
      threadPrefix,
      requestIds,
    ),
  );
  const wasUnanswered = (key: string) => key.startsWith(threadPrefix) && !otherRequestKeys.has(key);
  for (const key of keyOwners.filter(wasUnanswered)) movePendingKeys(key, scopedThreadKey(target));
  for (const key of preparingKeys.filter(wasUnanswered)) {
    movePreparingComposerImagesToThread(key, target);
  }
  const questionDrafts = Object.entries(store.draftsByThreadKey).filter(([key]) =>
    wasUnanswered(key),
  );
  const images = questionDrafts.flatMap(([, draft]) => draft.images);
  const files = questionDrafts.flatMap(([, draft]) => draft.files);
  if (images.length === 0 && files.length === 0) return;
  store.addImages(target, images);
  store.addFiles(target, files);
  const moved = useComposerDraftStore.getState().getComposerDraft(target);
  const movedIds = new Set([...(moved?.images ?? []), ...(moved?.files ?? [])].map(({ id }) => id));
  // Only a mounted composer re-serializes images, so carry their saved copies for a reload.
  void store.appendPersistedAttachments(
    target,
    images,
    questionDrafts.flatMap(([, draft]) => draft.persistedAttachments),
  );
  for (const [key] of questionDrafts) clearQuestionAttachmentDraft(DraftId.make(key), movedIds);
}

/** Moves everything typed, chosen, attached or skipped on a card to the one that repeats it. */
function moveDraftsToRepeatedRequest(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  { from, requestId, questionIds }: ThreadRequestsResolved["repeatedRequests"][number],
): void {
  const fromKey = userInputDraftKey(environmentId, threadId, from);
  const toKey = userInputDraftKey(environmentId, threadId, requestId);
  const drafts = usePendingUserInputAnswers.getState()[fromKey];
  if (drafts !== undefined) {
    const editedHere = answersEditedHere.has(fromKey);
    usePendingUserInputAnswers.setState(
      ({ [fromKey]: _moved, ...rest }) => ({
        ...rest,
        [toKey]: {
          ...Object.fromEntries(
            Object.entries(drafts).flatMap(([id, draft]) =>
              questionIds[id] === undefined ? [] : [[questionIds[id], draft]],
            ),
          ),
          ...rest[toKey],
        },
      }),
      true,
    );
    if (!editedHere) answersEditedHere.delete(toKey);
  }
  usePendingUserInputQuestionIndex.setState(({ [fromKey]: _moved, ...rest }) => rest, true);
  const threadRef = scopeThreadRef(environmentId, threadId);
  useChosenUserInputRequest.setState((existing) =>
    existing[scopedThreadKey(threadRef)] === from
      ? { [scopedThreadKey(threadRef)]: requestId }
      : existing,
  );
  const store = useComposerDraftStore.getState();
  for (const [fromId, toId] of Object.entries(questionIds)) {
    const source = questionAttachmentDraftId(environmentId, threadId, from, fromId);
    const target = questionAttachmentDraftId(environmentId, threadId, requestId, toId);
    const contexts = store.getComposerDraft(source)?.threadContexts ?? [];
    if (contexts.length > 0) store.addThreadContexts(target, contexts, { appendReference: false });
    moveDraftAttachments(source, target);
    movePendingKeys(source, target);
    // A picture that is still compressing knows only its own question or the chat.
    movePreparingComposerImagesToThread(source, threadRef);
  }
}

// Resolution can come from anywhere: another device, an interrupt, the turn
// ending, or a reload over drafts for requests resolved meanwhile. One listener,
// so unsent answers and their chips are read before their drafts are pruned.
onThreadRequestsResolved((event) => {
  const { environmentId, threadId, pendingRequestIds, unansweredRequestIds } = event;
  pruneResolvedTrackedPendingRequests(environmentId, threadId, pendingRequestIds);
  // Another window that returned its answer to the shared draft has removed the entry.
  adoptStoredAnswers(Object.keys(usePendingUserInputAnswers.getState()));
  for (const repeated of event.repeatedRequests) {
    moveDraftsToRepeatedRequest(environmentId, threadId, repeated);
  }
  const answeredElsewhere = requestsAnsweredElsewhere(event);
  returnUnsentAnswersToThreadDraft(
    environmentId,
    threadId,
    unansweredRequestIds,
    answeredElsewhere,
  );
  if (answeredElsewhere.length > 0) tellAnsweredElsewhere(scopeThreadRef(environmentId, threadId));
  usePendingUserInputAnswers.setState(
    (existing) =>
      pruneResolvedUserInputDrafts(existing, environmentId, threadId, pendingRequestIds),
    true,
  );
  usePendingUserInputQuestionIndex.setState(
    (existing) =>
      pruneResolvedUserInputDrafts(existing, environmentId, threadId, pendingRequestIds),
    true,
  );
  useChosenUserInputRequest.setState((existing) => {
    const threadKey = scopedThreadKey(scopeThreadRef(environmentId, threadId));
    const chosen = existing[threadKey];
    if (chosen === undefined || pendingRequestIds.includes(chosen)) return existing;
    const { [threadKey]: _resolved, ...rest } = existing;
    return rest;
  }, true);
  pruneResolvedQuestionAttachmentDrafts(environmentId, threadId, pendingRequestIds);
});
