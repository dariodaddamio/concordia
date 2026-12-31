import type {
  EnvironmentId,
  ModelSelection,
  ScopedThreadRef,
  ThreadId,
  OrchestrationV2ThreadProjection,
  OrchestrationV2RuntimeRequest,
  OrchestrationV2TurnItem,
  OrchestrationV2UserInputQuestion,
  ProviderApprovalFullAccessOverride,
  ProviderApprovalOption,
  ProviderApprovalPushHooks,
  ProviderApprovalRefusedCommand,
  ProviderApprovalDecision,
  ProviderRequestKind,
  RuntimeRequestId,
} from "@concordia/contracts";
import { Atom } from "effect/reactivity";
import { parseThreadKey, threadKey } from "./entities.ts";
import {
  getProjectionArrayReplacementIndex,
  replaceProjectionArrayItem,
} from "./orchestrationV2Projection.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import type { PendingUserInputDraftAnswer } from "./pendingUserInput.ts";
import * as DateTime from "effect/DateTime";
import type { AtomCommandResult } from "./runtime.ts";
import type { ThreadStructure, ThreadStructureVisibleTurnItem } from "./models.ts";
import { isReview } from "@concordia/shared/reviewCard";
import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";

export type ApprovalResponder = (
  requestId: RuntimeRequestId,
  decision: ProviderApprovalDecision,
  feedback?: string,
) => Promise<AtomCommandResult<unknown, unknown> | undefined>;

/** Feedback belongs to the displayed request, which may be a native child's tool call. */
export async function sendApprovalFeedback(
  approval: ThreadPendingApproval,
  feedback: string,
  respond: ApprovalResponder,
): Promise<boolean> {
  if (!approval.supportsFeedback || approval.responseCapability !== "live" || !feedback.trim())
    return false;
  return (await respond(approval.requestId, "decline", feedback.trim()))?._tag === "Success";
}

/** Declines every approval a redirect replaces; any one still pending would block the agent. */
export async function declinePendingApprovals(
  approvals: ReadonlyArray<ThreadPendingApproval>,
  respond: ApprovalResponder,
): Promise<boolean> {
  for (const approval of approvals) {
    // A request the provider can no longer answer has nothing to decline.
    if (approval.responseCapability !== "live") continue;
    if ((await respond(approval.requestId, "decline"))?._tag !== "Success") return false;
  }
  return true;
}

export interface ThreadPendingApproval {
  readonly requestId: RuntimeRequestId;
  readonly requestKind: ProviderRequestKind;
  readonly createdAt: string;
  readonly detail?: string;
  readonly reason?: string;
  readonly fullAccessOverride?: ProviderApprovalFullAccessOverride;
  readonly appName?: string;
  /** Set when Concordia itself asks to run a repository's push hooks; `detail` is the same in one sentence. */
  readonly pushHooks?: ProviderApprovalPushHooks;
  /** Set when an agent asks to run one command a hook refused. */
  readonly refusedCommand?: ProviderApprovalRefusedCommand;
  readonly options?: ReadonlyArray<ProviderApprovalOption>;
  readonly responseCapability: "live" | "not_resumable";
  readonly supportsFeedback?: boolean;
}

export interface ApprovalTextPart {
  readonly text: string;
  /** Set when `text` names a character a screen would not draw. */
  readonly named?: true;
}

// Control, format, separator and ignorable characters draw as nothing or as a blank box, and some
// reorder the text beside them. A line feed and a tab draw as themselves and are not in the set.
const UNDRAWN = /[\0-\x08\x0B-\x1F\x7F-\x9F\p{Zl}\p{Zp}\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;
const UNDRAWN_NAMES: Readonly<Record<string, string>> = {
  "\r": "\\r",
  "\b": "\\b",
  "\u001B": "\\e",
};
const PICTOGRAPH = /^\p{Extended_Pictographic}$/u;
// The pictographic range also holds code points reserved for emoji that do not exist yet.
const EMOJI = /^\p{Emoji}$/u;
const SKIN_TONE_BASE = /^\p{Emoji_Modifier_Base}$/u;
const JOINER = 0x200d;
const TEXT_SELECTOR = 0xfe0e;
const EMOJI_SELECTOR = 0xfe0f;
const KEYCAP = 0x20e3;

const isSkinTone = (codePoint: number) => codePoint >= 0x1f3fb && codePoint <= 0x1f3ff;
// An emoji that is not a skin tone, which only colours the emoji before it.
const isPicture = (codePoint: number) => {
  if (codePoint < 0 || isSkinTone(codePoint)) return false;
  const character = String.fromCodePoint(codePoint);
  return PICTOGRAPH.test(character) && EMOJI.test(character);
};
// A digit, # or *.
const isKeycapBase = (codePoint: number) =>
  (codePoint >= 0x30 && codePoint <= 0x39) || codePoint === 0x23 || codePoint === 0x2a;

/** The code point that ends at `end`, or -1 at the start of the text. */
function codePointBefore(text: string, end: number): number {
  if (end <= 0) return -1;
  const unit = text.charCodeAt(end - 1);
  if (unit >= 0xdc00 && unit <= 0xdfff && end >= 2) {
    const lead = text.charCodeAt(end - 2);
    if (lead >= 0xd800 && lead <= 0xdbff) return text.codePointAt(end - 2) ?? unit;
  }
  return unit;
}

/**
 * Whether the undrawn character at `index` is part of an emoji: a joiner directly between two
 * emoji, or a presentation selector directly after an emoji or in a keycap. It reads at most two
 * code points before the character and one after it.
 */
function isInsideEmoji(text: string, index: number, codePoint: number): boolean {
  if (codePoint !== JOINER && codePoint !== EMOJI_SELECTOR && codePoint !== TEXT_SELECTOR) {
    return false;
  }
  const before = codePointBefore(text, index);
  const after = text.codePointAt(index + 1) ?? -1;
  if (codePoint !== JOINER) {
    return (
      isPicture(before) ||
      (codePoint === EMOJI_SELECTOR && isKeycapBase(before) && after === KEYCAP)
    );
  }
  if (!isPicture(after)) return false;
  if (isPicture(before)) return true;
  // The emoji before the joiner may end in its emoji selector or its skin tone.
  const base = codePointBefore(text, index - (before > 0xffff ? 2 : 1));
  if (before === EMOJI_SELECTOR) return isPicture(base);
  return isSkinTone(before) && base >= 0 && SKIN_TONE_BASE.test(String.fromCodePoint(base));
}

export interface ApprovalTextLimit {
  /** UTF-16 units of the text a card shows at most, its beginning and its end together. */
  readonly length: number;
  /** Runs of named characters, each one element in a card, shown at most in the beginning. */
  readonly namedRuns: number;
  /** UTF-16 units of the end of the text shown at most when the text is cut. */
  readonly tailLength: number;
  /** Runs of named characters shown at most in the end. */
  readonly tailNamedRuns: number;
}

// A card draws one element per run of named characters and lays the whole text out at once, so
// both are bounded: measured in Chromium, the web card at these limits renders in about 100 ms,
// and past them the time grows in step with the text. The end comes out of the same 100,000
// units (some 1,250 full lines, 50 of them the end) and adds at most a tenth to the elements.
const APPROVAL_TEXT_LIMIT: ApprovalTextLimit = {
  length: 100_000,
  namedRuns: 2_000,
  tailLength: 4_000,
  tailNamedRuns: 200,
};

export interface ApprovalTextScan {
  /** The text, or its shown beginning when it is cut. A run of named characters is one part. */
  readonly parts: ReadonlyArray<ApprovalTextPart>;
  /** The shown end of a cut text. Empty when the text is not cut. */
  readonly tail: ReadonlyArray<ApprovalTextPart>;
  /** UTF-16 units of the text that `parts` covers. */
  readonly shownLength: number;
  /** UTF-16 units between the beginning and the end that no part covers. 0 when not cut. */
  readonly hiddenLength: number;
  /** UTF-16 units of the whole text. */
  readonly length: number;
}

const isLowSurrogate = (unit: number) => unit >= 0xdc00 && unit <= 0xdfff;
const isHighSurrogate = (unit: number) => unit >= 0xd800 && unit <= 0xdbff;
/** Whether `index` is between the two halves of one code point. */
const splitsCodePoint = (text: string, index: number) =>
  index > 0 &&
  index < text.length &&
  isLowSurrogate(text.charCodeAt(index)) &&
  isHighSurrogate(text.charCodeAt(index - 1));

/**
 * `shown` in parts, each character a screen would not draw replaced by its name, up to
 * `namedRuns` runs. `starts[i]` is where part `i` begins in `shown` and `stop` where the parts
 * end. One pass: the work per character does not depend on what surrounds it.
 */
function scanApprovalText(shown: string, namedRuns: number) {
  const parts: ApprovalTextPart[] = [];
  const starts: number[] = [];
  let stop = shown.length;
  let end = 0;
  let names = "";
  let namesStart = 0;
  let runs = 0;
  for (const match of shown.matchAll(UNDRAWN)) {
    const [character] = match;
    const codePoint = character.codePointAt(0) ?? 0;
    if (isInsideEmoji(shown, match.index, codePoint)) continue;
    if (match.index > end || names === "") {
      if (runs === namedRuns) {
        stop = match.index;
        break;
      }
      if (names !== "") {
        parts.push({ text: names, named: true });
        starts.push(namesStart);
      }
      if (match.index > end) {
        parts.push({ text: shown.slice(end, match.index) });
        starts.push(end);
      }
      names = "";
      namesStart = match.index;
      runs += 1;
    }
    names +=
      UNDRAWN_NAMES[character] ?? `U+${codePoint.toString(16).toUpperCase().padStart(4, "0")}`;
    end = match.index + character.length;
  }
  if (names !== "") {
    parts.push({ text: names, named: true });
    starts.push(namesStart);
  }
  if (end < stop) {
    parts.push({ text: shown.slice(end, stop) });
    starts.push(end);
  }
  return { parts, starts, stop };
}

/**
 * Approval text in parts, each character a screen would not draw replaced by its name. Text that
 * passes `limit` is cut in the middle: `parts` is its beginning and `tail` its end, so what the
 * text ends with is always shown. Only the shown text is read, in one pass, and a cut never falls
 * inside a code point.
 */
export function approvalTextParts(
  text: string,
  limit: ApprovalTextLimit = APPROVAL_TEXT_LIMIT,
): ApprovalTextScan {
  const { length } = text;
  const tailLength = Math.max(0, Math.min(limit.tailLength, limit.length));
  let headEnd = length > limit.length ? Math.max(0, limit.length - tailLength) : length;
  if (splitsCodePoint(text, headEnd)) headEnd -= 1;
  const head = scanApprovalText(headEnd < length ? text.slice(0, headEnd) : text, limit.namedRuns);
  if (head.stop === length) {
    return { parts: head.parts, tail: [], shownLength: length, hiddenLength: 0, length };
  }

  let tailStart = Math.max(head.stop, length - tailLength);
  if (splitsCodePoint(text, tailStart)) tailStart += 1;
  const end = scanApprovalText(text.slice(tailStart), Number.POSITIVE_INFINITY);
  // Past its runs the end keeps the last of them: it starts after the run before those.
  let first = 0;
  for (let index = end.parts.length - 1, runs = 0; index >= 0; index -= 1) {
    if (!end.parts[index]?.named) continue;
    if (runs === limit.tailNamedRuns) {
      first = index + 1;
      break;
    }
    runs += 1;
  }
  const tail = first === 0 ? end.parts : end.parts.slice(first);
  tailStart += end.starts[first] ?? end.stop;

  // The end begins where the beginning stopped: nothing is hidden, so the text is not cut.
  if (tailStart === head.stop) {
    return {
      parts: [...head.parts, ...tail],
      tail: [],
      shownLength: length,
      hiddenLength: 0,
      length,
    };
  }
  return {
    parts: head.parts,
    tail,
    shownLength: head.stop,
    hiddenLength: tailStart - head.stop,
    length,
  };
}

export const PUSH_HOOKS_APPROVAL_LABEL = msg("Push hooks approval");
export const PROJECT_APPROVAL_LABEL = msg("Always allow in this project");
export const PUSH_HOOKS_APPROVAL_QUESTION = msg("Run this repository's push hooks?");

export interface ApprovalDetailRow {
  readonly label: string;
  /** Plain text ahead of the code: a configured hook's name. */
  readonly name?: string;
  /** A branch, file path or command. */
  readonly code: string;
}

/** What a push hooks approval names: the branch, then each hook the push would run. */
export function pushHooksApprovalRows(
  pushHooks: ProviderApprovalPushHooks,
  resolve: M = mSource,
): ReadonlyArray<ApprovalDetailRow> {
  return [
    { label: resolve(msg({ context: "field label" })`Branch`), code: pushHooks.branch },
    ...pushHooks.files.map((file) => ({ label: resolve(msg("Hook file")), code: file })),
    ...pushHooks.commands.map(({ name, command }) => ({
      label: resolve(msg({ context: "a hook Git's configuration defines" })`Configured hook`),
      name,
      code: command,
    })),
  ];
}

export const REFUSED_COMMAND_QUESTION = msg("Run this blocked command once?");

/** The two answers to a refused command. There is none that lasts longer. */
export const REFUSED_COMMAND_ANSWERS = [
  {
    decision: "decline",
    label: msg({ context: "verb, response to an approval request" })`Decline`,
  },
  {
    decision: "accept",
    label: msg({ context: "verb, response to an approval request" })`Accept`,
  },
] as const;

/** What became of a refused command; null while it waits. */
export function refusedCommandOutcome(
  item: Extract<OrchestrationV2TurnItem, { type: "approval_request" }>,
) {
  if (item.refusedCommand === undefined || item.status === "waiting") return null;
  const command = item.refusedCommand.command.replace(/\s+/g, " ").trim();
  if (item.refusedCommand.answer === "accepted") {
    return msg`Blocked command accepted once: ${{ command }}`;
  }
  return item.refusedCommand.answer === "declined"
    ? msg`Blocked command declined: ${{ command }}`
    : msg`Blocked command not answered: ${{ command }}`;
}

export const FULL_ACCESS_OVERRIDE_QUESTION = msg("Why am I being asked this?");

export function fullAccessOverrideExplanation(
  override: ProviderApprovalFullAccessOverride,
  resolve: M = mSource,
): string {
  return override === "ask_rule"
    ? resolve(
        msg(
          "Full access skips approvals, but an ask rule in the agent's own settings matches this action, so it still asks. Remove or narrow that rule to stop these prompts.",
        ),
      )
    : resolve(
        msg(
          "Full access skips approvals, but the agent still stops for a few safety checks of its own that no setting can skip, such as a delete whose path it can't verify. Concordia can't turn these off, so check the request and approve it if it's what you expect.",
        ),
      );
}

export interface ThreadUserInputQuestion extends Omit<
  OrchestrationV2UserInputQuestion,
  "multiSelect"
> {
  readonly multiSelect: boolean;
}

/** The time in which an agent replied to a question back. */
export interface ClarificationWindow {
  readonly after: number;
  readonly before: number;
  readonly anchor?: { readonly messageId: string; readonly end: number };
}

export interface ThreadPendingUserInput {
  readonly requestId: RuntimeRequestId;
  readonly createdAt: string;
  readonly questions: ReadonlyArray<ThreadUserInputQuestion>;
  readonly responseCapability: OrchestrationV2RuntimeRequest["responseCapability"]["type"];
  readonly responseMode?: "message" | "tool";
  readonly supportsClarification?: boolean;
  /** The agent can be told that a question was left open on purpose. */
  readonly supportsSkippedAnswers?: boolean;
  readonly previousClarification?: import("@concordia/contracts").OrchestrationV2QuestionClarification;
  /** The agent has the question back and has not shown the card again yet. */
  readonly awaitsRepeat?: boolean;
  readonly clarificationWindow?: ClarificationWindow;
  /** Follow-ups before `previousClarification`, oldest first. */
  readonly earlierClarifications?: ReadonlyArray<
    import("@concordia/contracts").OrchestrationV2QuestionClarification & {
      readonly window: ClarificationWindow;
    }
  >;
  /**
   * The request this one repeats. An agent's own question tool asks again under a new id, and to
   * the user that is still the same card.
   */
  readonly firstRequestId?: RuntimeRequestId;
  readonly dismissible: boolean;
  /** For when the user has time: the chat goes on, and shows it only when somebody opens it. */
  readonly later?: boolean;
  /** What a review has sent so far; the request stays pending for the rest. */
  readonly questionAnswer?: import("@concordia/contracts").UserInputAttachmentAnswerPayload;
}

export function questionAnswerModel(
  request: ThreadPendingUserInput,
  saved: ModelSelection | undefined,
  pick: ModelSelection | undefined,
) {
  return request.responseCapability === "message" &&
    saved &&
    pick &&
    pick.instanceId !== saved.instanceId
    ? { modelSelection: pick }
    : {};
}

/** The question a card opens at: the one that was asked back on, otherwise the first. */
export function initialQuestionIndex(
  request: Pick<ThreadPendingUserInput, "questions" | "previousClarification"> | null | undefined,
): number {
  const askedId = request?.previousClarification?.questionId;
  return Math.max(0, request?.questions.findIndex(({ id }) => id === askedId) ?? 0);
}

export interface PendingThreadRequests {
  readonly approvals: ReadonlyArray<ThreadPendingApproval>;
  readonly userInputs: ReadonlyArray<ThreadPendingUserInput>;
}

export function seedUserInputDraftAnswers<Draft extends { readonly customAnswer?: string }>(
  questions: ReadonlyArray<
    Pick<OrchestrationV2UserInputQuestion, "id" | "allowCustomAnswer" | "initialAnswer">
  >,
  drafts: Record<string, Draft>,
): Record<string, Draft | { customAnswer: string }> {
  // Entries, not assignment, so an id such as `__proto__` becomes an own draft.
  const seeds = questions.flatMap((question) =>
    question.initialAnswer === undefined ||
    question.allowCustomAnswer === false ||
    Object.hasOwn(drafts, question.id)
      ? []
      : [[question.id, { customAnswer: question.initialAnswer }] as const],
  );
  return seeds.length === 0 ? drafts : { ...drafts, ...Object.fromEntries(seeds) };
}

/** Keys a user-input draft by thread so a thread's resolved requests can be pruned together. */
export function userInputDraftKey(
  environmentId: string,
  threadId: string | null,
  requestId: string | undefined,
): string {
  return JSON.stringify([environmentId, threadId, requestId]);
}

/**
 * Drops the thread's drafts for requests outside `pendingRequestIds`, leaving
 * other threads alone. Returns the input itself when nothing is dropped.
 */
export function pruneResolvedUserInputDrafts<T>(
  draftsByRequestKey: Record<string, T>,
  environmentId: string,
  threadId: string,
  pendingRequestIds: ReadonlyArray<string>,
): Record<string, T> {
  const threadPrefix = JSON.stringify([environmentId, threadId]).slice(0, -1);
  const pendingKeys = new Set(
    pendingRequestIds.map((requestId) => userInputDraftKey(environmentId, threadId, requestId)),
  );
  const retained = Object.entries(draftsByRequestKey).filter(
    ([key]) => !key.startsWith(threadPrefix) || pendingKeys.has(key),
  );
  return retained.length === Object.keys(draftsByRequestKey).length
    ? draftsByRequestKey
    : Object.fromEntries(retained);
}

/** Custom answers typed for `unansweredRequestIds`, which a Stop or expiry closed unsent. */
export function unsentCustomAnswers(
  draftsByRequestKey: Record<string, Record<string, PendingUserInputDraftAnswer>>,
  environmentId: string,
  threadId: string,
  unansweredRequestIds: ReadonlyArray<string>,
): string[] {
  return unansweredRequestIds.flatMap((requestId) =>
    Object.values(draftsByRequestKey[userInputDraftKey(environmentId, threadId, requestId)] ?? {})
      .map((draft) => draft.customAnswer?.trim() ?? "")
      .filter((answer) => answer.length > 0),
  );
}

/** The composer text with unsent answers after it, each in its own paragraph. */
export function appendUnsentAnswers(draftText: string, answers: ReadonlyArray<string>): string {
  const text = draftText.trimEnd();
  return [...(text ? [text] : []), ...answers].join("\n\n");
}

/**
 * Question attachment drafts are keyed `<thread prefix><encoded [requestId, questionId]>`.
 * Returns the keys under `threadPrefix` whose request is outside `pendingRequestIds`.
 */
export function resolvedQuestionDraftKeys(
  keys: Iterable<string>,
  threadPrefix: string,
  pendingRequestIds: ReadonlyArray<string>,
): string[] {
  // encodeURIComponent is per character, so an encoded JSON prefix prefixes the encoded key.
  const pendingPrefixes = pendingRequestIds.map(
    (requestId) =>
      `${threadPrefix}${encodeURIComponent(`${JSON.stringify([requestId]).slice(0, -1)},`)}`,
  );
  const resolved: string[] = [];
  for (const key of keys) {
    if (key.startsWith(threadPrefix) && !pendingPrefixes.some((prefix) => key.startsWith(prefix)))
      resolved.push(key);
  }
  return resolved;
}

export interface ThreadRequestsResolved {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  /** Every request the thread still waits on; drafts for any other request are stale. */
  readonly pendingRequestIds: ReadonlyArray<RuntimeRequestId>;
  /** Requests that closed without an answer (cancelled or expired), so typed drafts were never sent. */
  readonly unansweredRequestIds: ReadonlyArray<RuntimeRequestId>;
  /** Answered requests with the text that was sent, which can be another device's. */
  readonly answeredRequests: ReadonlyArray<{
    readonly requestId: RuntimeRequestId;
    readonly sentTexts: ReadonlyArray<string>;
    /** Absent where the card is not among the loaded rows. */
    readonly questions?: ReadonlyArray<OrchestrationV2UserInputQuestion>;
  }>;
  /** Requests a provider asked again under a new id that is pending, so their drafts move there. */
  readonly repeatedRequests: ReadonlyArray<
    { readonly from: RuntimeRequestId } & NonNullable<OrchestrationV2RuntimeRequest["repeatedAs"]>
  >;
}

type AnnouncedRequest = Pick<
  OrchestrationV2ThreadProjection["runtimeRequests"][number],
  "id" | "status" | "answers" | "clarification" | "repeatedAs" | "later"
>;

/** An item for later keeps its draft until it is answered, although nothing waits for it. */
const canStillBeAnswered = (request: AnnouncedRequest) =>
  request.status === "pending" || (request.later === true && request.status !== "resolved");

function sentRequestTexts({ answers, clarification }: AnnouncedRequest): string[] {
  return [
    ...Object.values(answers ?? {}).flat(),
    ...(clarification === undefined ? [] : [clarification.text]),
  ].filter((answer) => typeof answer === "string");
}

function askedQuestions(turnItems: ThreadStructure["turnItems"], requestId: RuntimeRequestId) {
  const item = turnItems.findLast(
    (candidate) => candidate.type === "user_input_request" && candidate.requestId === requestId,
  );
  return item?.type === "user_input_request" ? { questions: item.questions } : {};
}

const threadRequestsResolvedListeners = new Set<(event: ThreadRequestsResolved) => void>();

/**
 * Clients register draft pruners once at module level. Thread state announces
 * when its synchronized projection first lands and whenever a request leaves
 * pending, wherever the resolution came from (another device, interrupt, turn end).
 */
export function onThreadRequestsResolved(
  listener: (event: ThreadRequestsResolved) => void,
): () => void {
  threadRequestsResolvedListeners.add(listener);
  return () => threadRequestsResolvedListeners.delete(listener);
}

function notifyThreadRequestsResolved(event: ThreadRequestsResolved): void {
  for (const listener of threadRequestsResolvedListeners) {
    try {
      listener(event);
    } catch (error) {
      // A failing pruner must neither stop the others nor break thread sync.
      queueMicrotask(() => {
        throw error;
      });
    }
  }
}

/**
 * Tracks one thread's announced pending requests. Feed it the runtime requests
 * of each authoritative projection; it notifies on the first one and whenever an
 * announced request is no longer pending. New requests alone stay quiet.
 */
export function makeThreadRequestsResolvedAnnouncer(
  environmentId: EnvironmentId,
  threadId: ThreadId,
) {
  let announced: ReadonlySet<RuntimeRequestId> | null = null;
  let lastRuntimeRequests: ReadonlyArray<AnnouncedRequest> | null = null;
  return (
    runtimeRequests: ReadonlyArray<AnnouncedRequest>,
    turnItems: ThreadStructure["turnItems"] = [],
  ) => {
    if (announced !== null && runtimeRequests === lastRuntimeRequests) return;
    lastRuntimeRequests = runtimeRequests;
    const pendingRequestIds = runtimeRequests.flatMap((request) =>
      canStillBeAnswered(request) ? [request.id] : [],
    );
    const pending = new Set(pendingRequestIds);
    const isRepeated = ({ repeatedAs }: AnnouncedRequest) =>
      repeatedAs !== undefined && pending.has(repeatedAs.requestId);
    const resolvedSome = announced === null || [...announced].some((id) => !pending.has(id));
    announced = pending;
    if (!resolvedSome) return;
    const unansweredRequestIds = runtimeRequests.flatMap((request) =>
      !canStillBeAnswered(request) &&
      (request.status === "cancelled" || request.status === "expired")
        ? [request.id]
        : [],
    );
    notifyThreadRequestsResolved({
      environmentId,
      threadId,
      pendingRequestIds,
      unansweredRequestIds,
      answeredRequests: runtimeRequests.flatMap((request) =>
        request.status === "resolved" && !isRepeated(request)
          ? [
              {
                requestId: request.id,
                sentTexts: sentRequestTexts(request),
                ...askedQuestions(turnItems, request.id),
              },
            ]
          : [],
      ),
      repeatedRequests: runtimeRequests.flatMap((request) =>
        isRepeated(request) ? [{ from: request.id, ...request.repeatedAs! }] : [],
      ),
    });
  };
}

const clarificationWindow = (
  asked: NonNullable<
    Extract<OrchestrationV2TurnItem, { type: "user_input_request" }>["clarificationWindow"]
  >,
  before: number,
): ClarificationWindow => ({
  after: DateTime.toEpochMillis(asked.askedAt),
  before,
  ...(asked.anchor === undefined ? {} : { anchor: asked.anchor }),
});

/** When each question back on a card was asked and until when its reply can have come. */
export function clarificationWindows(
  item: Pick<
    Extract<OrchestrationV2TurnItem, { type: "user_input_request" }>,
    "clarificationWindow" | "earlierClarifications"
  >,
  before: number,
): Pick<ThreadPendingUserInput, "clarificationWindow" | "earlierClarifications"> {
  const { clarificationWindow: last, earlierClarifications: earlier } = item;
  if (last === undefined) return {};
  return {
    clarificationWindow: clarificationWindow(last, before),
    ...(earlier === undefined
      ? {}
      : {
          earlierClarifications: earlier.map(({ questionId, text, ...asked }, index) => ({
            questionId,
            text,
            window: clarificationWindow(
              asked,
              DateTime.toEpochMillis((earlier[index + 1] ?? last).askedAt),
            ),
          })),
        }),
  };
}

function repeatedRequest(
  requests: ReadonlyArray<Pick<OrchestrationV2RuntimeRequest, "id" | "repeatedAs">>,
  requestId: RuntimeRequestId,
): Pick<ThreadPendingUserInput, "firstRequestId"> {
  const earlier = requests.find(({ repeatedAs }) => repeatedAs?.requestId === requestId);
  return earlier === undefined
    ? {}
    : { firstRequestId: earlier.id, ...repeatedRequest(requests, earlier.id) };
}

export function derivePendingThreadRequests(
  projection: Pick<ThreadStructure, "runtimeRequests" | "turnItems"> & {
    readonly thread?: Pick<ThreadStructure["thread"], "laterItems">;
  },
): PendingThreadRequests {
  const forLater = new Set(
    projection.thread?.laterItems?.flatMap((item) =>
      item.dismissedAt === undefined ? [item.requestId] : [],
    ),
  );
  const approvals: ThreadPendingApproval[] = [];
  const userInputs: ThreadPendingUserInput[] = [];

  for (const request of projection.runtimeRequests) {
    const later = forLater.has(request.id);
    if (request.status !== "pending" && !later) continue;
    const responseCapability = request.responseCapability.type;
    if (request.kind === "user_input") {
      const item = projection.turnItems.findLast(
        (candidate) =>
          candidate.type === "user_input_request" && candidate.requestId === request.id,
      );
      if (item === undefined || item.type !== "user_input_request") continue;
      const lastClarification = projection.runtimeRequests.findLast(
        (prior) =>
          prior.clarification !== undefined &&
          prior.resolvedAt !== null &&
          DateTime.toEpochMillis(prior.resolvedAt) <= DateTime.toEpochMillis(request.createdAt),
      );
      const previousItem =
        lastClarification === undefined
          ? undefined
          : projection.turnItems.findLast(
              (prior) =>
                prior.type === "user_input_request" && prior.requestId === lastClarification.id,
            );
      const sameDecision =
        previousItem?.type === "user_input_request" &&
        previousItem.questions.length === item.questions.length &&
        item.questions.every(
          (question, index) =>
            question.id === previousItem.questions[index]?.id &&
            question.question === previousItem.questions[index]?.question,
        );
      // A review stays open while the agent answers in chat, so its own last question is the one shown.
      const review = isReview(item.questions);
      const awaitsRepeat = !review && request.clarification !== undefined;
      const previousClarification = review
        ? request.clarification
        : (request.clarification ??
          item.previousClarification ??
          (sameDecision ? lastClarification?.clarification : undefined));
      userInputs.push({
        requestId: request.id,
        ...repeatedRequest(projection.runtimeRequests, request.id),
        createdAt: DateTime.formatIso(request.createdAt),
        questions: item.questions.map((question) => ({
          ...question,
          multiSelect: question.multiSelect ?? false,
        })),
        responseCapability,
        supportsClarification:
          responseCapability === "message" ||
          (request.responseCapability.type === "live" &&
            request.responseCapability.supportsClarification === true),
        supportsSkippedAnswers:
          responseCapability === "message" ||
          (request.responseCapability.type === "live" &&
            request.responseCapability.supportsSkippedAnswers === true),
        dismissible: item.responseMode === "message" || responseCapability === "message",
        ...(later ? { later } : {}),
        ...(item.questionAnswer === undefined ? {} : { questionAnswer: item.questionAnswer }),
        ...(previousClarification === undefined ? {} : { previousClarification }),
        ...(awaitsRepeat ? { awaitsRepeat } : {}),
        ...(item.startedAt === null
          ? {}
          : clarificationWindows(
              item,
              review || awaitsRepeat ? Infinity : DateTime.toEpochMillis(item.startedAt),
            )),
        ...(item.responseMode !== undefined
          ? { responseMode: item.responseMode }
          : responseCapability === "message"
            ? { responseMode: "message" as const }
            : {}),
      });
      continue;
    }

    if (request.kind === "auth_refresh" || request.kind === "dynamic_tool_call") continue;
    const item = projection.turnItems.findLast(
      (candidate) => candidate.type === "approval_request" && candidate.requestId === request.id,
    );
    approvals.push({
      requestId: request.id,
      requestKind: request.kind,
      createdAt: DateTime.formatIso(request.createdAt),
      ...(item?.type === "approval_request" && item.prompt ? { detail: item.prompt } : {}),
      ...(item?.type === "approval_request" && item.reason ? { reason: item.reason } : {}),
      ...(item?.type === "approval_request" && item.fullAccessOverride
        ? { fullAccessOverride: item.fullAccessOverride }
        : {}),
      ...(item?.type === "approval_request" && item.appName ? { appName: item.appName } : {}),
      ...(item?.type === "approval_request" && item.pushHooks ? { pushHooks: item.pushHooks } : {}),
      ...(item?.type === "approval_request" && item.refusedCommand
        ? { refusedCommand: item.refusedCommand }
        : {}),
      ...(item?.type === "approval_request" && item.options !== undefined
        ? { options: item.options }
        : {}),
      responseCapability: responseCapability === "live" ? "live" : "not_resumable",
      ...(request.responseCapability.type === "live" && request.responseCapability.supportsFeedback
        ? { supportsFeedback: true }
        : {}),
    });
  }

  return { approvals, userInputs };
}

export function createQuestionHistoryProjector<
  Row extends ThreadStructureVisibleTurnItem =
    OrchestrationV2ThreadProjection["visibleTurnItems"][number],
>() {
  type Rows = ReadonlyArray<Row>;
  type Requests = OrchestrationV2ThreadProjection["runtimeRequests"];
  let previousRows: Rows | undefined;
  let previousRequests: Requests | undefined;
  let previousResult: Rows | undefined;
  let byId = new Map<RuntimeRequestId, Requests[number]>();
  const cache = new WeakMap<Row, { request: Requests[number]; row: Row }>();
  const projectRow = (row: Row): Row => {
    const item = row.item;
    if (item.type !== "user_input_request" || item.questionAnswer) return row;
    const request = byId.get(item.requestId);
    if (request?.status !== "resolved" || request.answers === undefined) return row;
    const cached = cache.get(row);
    const next: Row =
      cached?.request === request
        ? cached.row
        : {
            ...row,
            item: {
              ...item,
              questionAnswer: {
                requestId: request.id,
                answers: request.answers,
                attachmentsByQuestionId: {},
                questionTextById: Object.fromEntries(
                  item.questions.map((question) => [question.id, question.question]),
                ),
              },
            },
          };
    cache.set(row, { request, row: next });
    return next;
  };
  const projectRows = (rows: Rows): Rows => {
    let result: Row[] | undefined;
    for (const [index, row] of rows.entries()) {
      const next = projectRow(row);
      if (next !== row) result ??= rows.slice(0, index);
      result?.push(next);
    }
    return result ?? rows;
  };
  return (projection: {
    readonly visibleTurnItems: Rows;
    readonly runtimeRequests: Requests;
  }): Rows => {
    const { visibleTurnItems: rows, runtimeRequests: requests } = projection;
    const sameRequests = requests === previousRequests;
    if (rows === previousRows && sameRequests && previousResult) return previousResult;
    if (!sameRequests) byId = new Map(requests.map((request) => [request.id, request]));
    // Re-project only the replaced row and pass the hint on, so streaming past an answered
    // question does not rescan the timeline downstream.
    const replacedIndex =
      sameRequests && previousRows !== undefined && previousResult !== undefined
        ? getProjectionArrayReplacementIndex(previousRows, rows)
        : undefined;
    if (replacedIndex !== undefined) {
      const row = rows[replacedIndex]!;
      const nextRow = projectRow(row);
      const result =
        nextRow === previousResult![replacedIndex]
          ? previousResult!
          : previousResult === previousRows && nextRow === row
            ? rows
            : replaceProjectionArrayItem(previousResult!, replacedIndex, nextRow);
      previousRows = rows;
      previousRequests = requests;
      previousResult = result;
      return result;
    }
    previousRows = rows;
    previousRequests = requests;
    previousResult = projectRows(rows);
    return previousResult;
  };
}

export interface ChildThreadApproval {
  readonly thread: ScopedThreadRef;
  readonly title: string;
  readonly approval: ThreadPendingApproval;
}

export function createChildThreadApprovalsAtom(input: {
  readonly childThreadInputsAtom: (
    ref: ScopedThreadRef,
  ) => Atom.Atom<ReadonlyArray<EnvironmentThreadShell>>;
  readonly pendingRequestsAtom: (ref: ScopedThreadRef) => Atom.Atom<PendingThreadRequests | null>;
}) {
  const family = Atom.family((key: string) => {
    let previous: ReadonlyArray<ChildThreadApproval> = [];
    return Atom.make((get) => {
      const next = get(input.childThreadInputsAtom(parseThreadKey(key))).flatMap((child) => {
        if (!child.hasPendingApprovals) return [];
        const thread = { environmentId: child.environmentId, threadId: child.id };
        // Only children asking for approval need a detail subscription.
        return (get(input.pendingRequestsAtom(thread))?.approvals ?? []).map((approval) => ({
          thread,
          title: child.title,
          approval,
        }));
      });
      if (
        next.length === previous.length &&
        next.every((entry, index) => {
          const old = previous[index]!;
          return (
            old.approval === entry.approval &&
            old.title === entry.title &&
            threadKey(old.thread) === threadKey(entry.thread)
          );
        })
      )
        return previous;
      previous = next;
      return next;
    });
  });
  const empty = Atom.make<ReadonlyArray<ChildThreadApproval>>([]);
  return (ref: ScopedThreadRef | null) => (ref === null ? empty : family(threadKey(ref)));
}
