import type { ThreadHistoryMeta } from "@concordia/client-runtime/state/threads";
import type {
  ClarificationWindow,
  ThreadPendingUserInput,
} from "@concordia/client-runtime/state/thread-requests";
import type { ThreadStructure } from "@concordia/client-runtime/state/shell";
import {
  QUESTION_CONTEXT_MIN_LENGTH,
  MessageId,
  type BesideChatShow,
  type OrchestrationV2QuestionEvidence,
  type OrchestrationV2UserInputQuestion,
  type RuntimeRequestId,
} from "@concordia/contracts";
import { textDigest } from "@concordia/shared/textDigest";
import { isShortInterimNarration } from "@concordia/shared/turnFoldReplies";
import { sentMessageFromToolItem } from "@concordia/shared/toolOutput";
import * as DateTime from "effect/DateTime";
import { msg } from "gt-react";

import type { MessageResolver } from "~/i18n/messages";

export interface QuestionContextMessage {
  readonly id: MessageId;
  readonly text: string;
  readonly createdAt: string;
}

export type QuestionContext =
  /** Oldest first; the last one is the message right before the question. */
  | { readonly _tag: "messages"; readonly messages: ReadonlyArray<QuestionContextMessage> }
  | { readonly _tag: "loading" }
  /** `gapSeamItemId` names the skipped rows to load; without it the rows are above the first one. */
  | { readonly _tag: "notLoaded"; readonly gapSeamItemId?: string }
  | { readonly _tag: "failed"; readonly gapSeamItemId?: string }
  | { readonly _tag: "none" }
  /** Everything is loaded, but it does not say what the agent had written when it asked. */
  | { readonly _tag: "unresolved" };

const contextMessage = (
  message: { readonly id: MessageId; readonly createdAt: DateTime.Utc },
  text: string,
): QuestionContextMessage => ({
  id: message.id,
  text,
  createdAt: DateTime.formatIso(message.createdAt),
});

function sentContext(item: ThreadStructure["turnItems"][number]) {
  if (item.type !== "dynamic_tool" || item.status !== "completed") return undefined;
  const text = sentMessageFromToolItem(item);
  if (text === undefined) return undefined;
  const shownAt = item.completedAt ?? item.updatedAt;
  return {
    id: MessageId.make(`sent-message:local:${item.threadId}:${item.id}`),
    runId: item.runId,
    createdAt: shownAt,
    updatedAt: shownAt,
    text,
  };
}

const NO_REPLIES: ReadonlyArray<string> = [];

/**
 * What the agent told the user between a question back and `window.before`, oldest first: its
 * chat messages, and texts it sent with `send_to_user`, which are tool items. Show all of them:
 * neither place nor length says which one is the answer.
 */
export function clarificationReplies(
  projection: Pick<ThreadStructure, "messages" | "turnItems"> | null,
  window: ClarificationWindow | undefined,
): ReadonlyArray<string> {
  if (projection === null || window === undefined) return NO_REPLIES;
  const written = projection.messages.flatMap((message) =>
    message.role === "assistant" &&
    DateTime.toEpochMillis(message.updatedAt) >= window.after &&
    DateTime.toEpochMillis(message.createdAt) <= window.before
      ? [
          {
            at: DateTime.toEpochMillis(message.createdAt),
            text: message.text.slice(
              message.id === window.anchor?.messageId ? window.anchor.end : 0,
            ),
          },
        ]
      : [],
  );
  const sent = projection.turnItems.flatMap((item) => {
    const context = sentContext(item);
    if (context === undefined) return [];
    const shownAt = DateTime.toEpochMillis(context.createdAt);
    if (shownAt < window.after || shownAt > window.before) return [];
    // Of two texts sent at once, the later one can arrive first.
    return [
      { at: DateTime.toEpochMillis(item.startedAt ?? context.createdAt), text: context.text },
    ];
  });
  return [...written, ...sent]
    .toSorted((left, right) => left.at - right.at)
    .map(({ text }) => text.trim())
    .filter((text, index, texts) => text.length > 0 && texts.lastIndexOf(text) === index);
}

/** One question back on a card and what the agent said to it. */
export interface ClarificationExchange {
  readonly text: string;
  readonly questionId: string;
  /** Milliseconds since the epoch; absent where the server did not note it. */
  readonly askedAt?: number;
  readonly replies: ReadonlyArray<string>;
}

/** The questions back on a card, oldest first. */
export function clarificationExchanges(
  projection: Parameters<typeof clarificationReplies>[0],
  request: Pick<
    ThreadPendingUserInput,
    "previousClarification" | "clarificationWindow" | "earlierClarifications"
  >,
): ReadonlyArray<ClarificationExchange> {
  const last = request.previousClarification;
  if (last === undefined) return [];
  return [
    ...(request.earlierClarifications ?? []),
    { ...last, window: request.clarificationWindow },
  ].map(({ questionId, text, window }) => ({
    questionId,
    text,
    ...(window === undefined ? {} : { askedAt: window.after }),
    replies: withoutNarration(clarificationReplies(projection, window)),
  }));
}

/** Leaves out what the agent said about its own next steps, as long as something else remains. */
function withoutNarration(replies: ReadonlyArray<string>): ReadonlyArray<string> {
  const answers = replies.filter((text) => !isShortInterimNarration(text));
  return answers.length === 0 ? replies : answers;
}

type EvidenceBlock = NonNullable<OrchestrationV2QuestionEvidence["blocks"]>[number];

/** One part of the page with everything there is to know about a question. */
export type QuestionContextPart = { readonly id: string; readonly title: string } & (
  | { readonly kind: "written"; readonly written: QuestionContext }
  | {
      readonly kind: "evidence";
      readonly block: EvidenceBlock;
      /** Its place among the question's blocks, which a command is run by. */
      readonly blockIndex: number;
    }
  | { readonly kind: "shown"; readonly show: BesideChatShow }
);

const BLOCK_TITLES = {
  quote: msg("Quote"),
  pictures: msg("Pictures"),
  command: msg({ context: "a command line an agent ran" })`Command`,
} as const;

function blockTitle(block: EvidenceBlock, resolve: MessageResolver): string {
  if (block._tag === "link") return block.label;
  return block._tag === "table" ? block.title : (block.title ?? resolve(BLOCK_TITLES[block._tag]));
}

/** The parts of a question's context, in the order in which they are read. */
export function questionContextParts(
  input: {
    readonly question: Pick<OrchestrationV2UserInputQuestion, "evidence">;
    readonly written: QuestionContext | undefined;
    readonly show: BesideChatShow | undefined;
  },
  resolve: MessageResolver,
): ReadonlyArray<QuestionContextPart> {
  const { question, written, show } = input;
  const messages = written?._tag === "messages" ? written.messages : [];
  return [
    ...(written === undefined || written._tag === "none" || written._tag === "unresolved"
      ? []
      : [
          {
            id: "written",
            title: resolve(msg("What the agent wrote")),
            kind: "written" as const,
            written,
          },
        ]),
    ...(question.evidence?.blocks ?? []).flatMap((block, blockIndex) =>
      // The message it quotes stands above in full.
      block._tag === "quote" &&
      messages.some(({ id, text }) => id === block.messageId && text.includes(block.quote))
        ? []
        : [
            {
              id: `evidence-${blockIndex}`,
              title: blockTitle(block, resolve),
              kind: "evidence" as const,
              block,
              blockIndex,
            },
          ],
    ),
    ...(show === undefined
      ? []
      : [{ id: "shown", title: show.title, kind: "shown" as const, show }]),
  ];
}

type Option = OrchestrationV2UserInputQuestion["options"][number];
type OptionEvidence = NonNullable<OrchestrationV2QuestionEvidence["options"]>[number];

/** What an option says about itself, nothing twice. */
export const optionTexts = (
  option: Option,
  evidence: OptionEvidence | undefined,
): ReadonlyArray<string> => [
  ...new Set(
    [option.description, evidence?.meaning, evidence?.changes]
      .map((text) => text?.trim())
      .filter((text): text is string => Boolean(text && text !== option.label)),
  ),
];

/**
 * What the agent wrote right before it asked, from the question's own chat only. Stops at the
 * owner's last message, and at rows the client has not loaded: a message found past those might
 * not be the last one. The server notes this when a question is asked; for a question without
 * that note, the rest is worked out from the places and times of the messages.
 */
export function selectQuestionContext(input: {
  readonly projection: Pick<
    ThreadStructure,
    "messages" | "runs" | "turnItems" | "visibleTurnItems"
  > | null;
  readonly history: Pick<ThreadHistoryMeta, "hasMoreHistory" | "loading" | "error" | "gaps">;
  readonly question: { readonly requestId: RuntimeRequestId; readonly createdAt: string };
}): QuestionContext {
  const { projection, history, question } = input;
  const item = projection?.turnItems.findLast(
    (candidate) =>
      candidate.type === "user_input_request" && candidate.requestId === question.requestId,
  );
  if (!projection || item?.type !== "user_input_request") return { _tag: "loading" };

  // The gap nearest to the question between two rows; the rows above the first one are no gap.
  const gapBetween = (after: number, before: number) =>
    history.gaps?.findLast((gap) => gap.afterOrdinal < before && gap.ordinal > after);
  // Rows a fork inherited come before all of its own, so seeing one means the own rows are loaded.
  const nothingAbove =
    !history.hasMoreHistory ||
    projection.visibleTurnItems.some((row) => row.visibility === "inherited");
  const everythingLoaded = nothingAbove && !history.gaps?.length;
  const missingState = (gap: ReturnType<typeof gapBetween>): QuestionContext => {
    if (everythingLoaded) return { _tag: "unresolved" };
    if (history.loading) return { _tag: "loading" };
    return {
      _tag: history.error === null ? "notLoaded" : "failed",
      ...(gap === undefined ? {} : { gapSeamItemId: gap.seamItemId }),
    };
  };

  const askedAt = Date.parse(question.createdAt);
  const undoneRuns = new Set(
    projection.runs.flatMap((run) => (run.status === "rolled_back" ? [run.id] : [])),
  );
  const sentBefore = projection.turnItems.flatMap((row) => {
    if (
      row.threadId !== item.threadId ||
      row.ordinal >= item.ordinal ||
      (row.runId !== null && undoneRuns.has(row.runId))
    ) {
      return [];
    }
    const sent = sentContext(row);
    return sent === undefined ? [] : [{ row, sent, at: DateTime.toEpochMillis(sent.createdAt) }];
  });
  const legacySentBefore = sentBefore.filter(({ at }) => at < askedAt);
  const anchors =
    item.precedingContext ?? (legacySentBefore.length === 0 ? item.precedingMessages : undefined);
  if (anchors) {
    if (anchors.length === 0) return { _tag: "none" };
    const messages: QuestionContextMessage[] = [];
    for (const anchor of anchors.toReversed()) {
      const { end, digest } = anchor;
      const message =
        "itemId" in anchor
          ? sentBefore.find(({ row }) => row.id === anchor.itemId)?.sent
          : projection.messages.find((candidate) => candidate.id === anchor.messageId);
      const written = message?.text.slice(0, end) ?? "";
      // Only an append keeps this text; after a rewrite, what the agent had written is gone.
      const replaced = message !== undefined && textDigest(written) !== digest;
      if (!message || replaced) {
        if (messages.length > 0) break;
        return replaced ? { _tag: "unresolved" } : missingState(gapBetween(-1, item.ordinal));
      }
      messages.unshift(contextMessage(message, written));
    }
    return { _tag: "messages", messages };
  }

  const rows = new Map<
    string,
    { readonly ordinal: number; readonly startedAt: DateTime.Utc | null }
  >();
  for (const row of [
    ...projection.visibleTurnItems.map(({ item }) => item),
    ...projection.turnItems,
  ])
    if (row.type === "user_message" || row.type === "assistant_message")
      rows.set(row.messageId, row);
  const runByPrompt = new Map(projection.runs.map((run) => [run.userMessageId, run]));
  /** Times can tie, so a message's row decides wherever it has one. */
  const isAfterQuestion = (messageId: string, at: number) => {
    const ordinal = rows.get(messageId)?.ordinal;
    return ordinal === undefined ? at > askedAt : ordinal > item.ordinal;
  };

  const candidates = projection.messages.flatMap((message) => {
    if (message.threadId !== item.threadId || message.workflowScript) return [];
    if (message.runId !== null && undoneRuns.has(message.runId)) return [];
    const fromOwner = message.role === "user" && message.createdBy === "user";
    if (!fromOwner && (message.role !== "assistant" || !message.text.trim())) return [];
    const row = rows.get(message.id);
    const run = runByPrompt.get(message.id);
    // A queued message reaches the agent later than it was written, or not at all.
    const reachedAt = fromOwner
      ? (row?.startedAt ?? (run ? run.startedAt : message.createdAt))
      : message.createdAt;
    if (reachedAt === null) return [];
    const at = DateTime.toEpochMillis(reachedAt);
    if (isAfterQuestion(message.id, at) || (fromOwner && at > askedAt)) return [];
    return [{ message, fromOwner, at, ordinal: row?.ordinal, fromSent: false }];
  });
  const earlier = [
    ...candidates,
    ...legacySentBefore.map(({ row, sent, at }) => ({
      message: sent,
      fromOwner: false,
      at,
      ordinal: row.ordinal,
      fromSent: true,
    })),
  ]
    .flatMap(({ ordinal, ...rest }) => (ordinal === undefined ? [] : [{ ...rest, ordinal }]))
    .toSorted((left, right) => left.ordinal - right.ordinal)
    .map((entry) => ({ ...entry, ordinal: entry.ordinal as number | undefined, unplaced: false }));
  for (const entry of candidates
    .filter(({ ordinal }) => ordinal === undefined)
    .toSorted((left, right) => left.at - right.at)) {
    const tied =
      entry.at === askedAt || candidates.some((other) => other !== entry && other.at === entry.at);
    earlier.splice(earlier.findLastIndex(({ at }) => at <= entry.at) + 1, 0, {
      ...entry,
      unplaced: tied,
    });
  }

  // The server always sends the last reply of a run that is still open, even when its row is not
  // loaded. A reply after the question means an earlier one can be missing.
  const run = projection.runs.find((candidate) => candidate.id === item.runId);
  const holdsLastReply =
    run !== undefined &&
    (run.status === "running" || run.status === "waiting") &&
    !projection.messages.some(
      (message) =>
        message.role === "assistant" &&
        message.runId === run.id &&
        isAfterQuestion(message.id, DateTime.toEpochMillis(message.createdAt)),
    );
  const messages: QuestionContextMessage[] = [];
  let length = 0;
  let before = item.ordinal;
  let missing = false;
  let reachedOwner = false;
  const recorded = new Map(item.precedingMessages?.map((anchor) => [anchor.messageId, anchor]));
  for (const { message, fromOwner, fromSent, ordinal, unplaced } of earlier.toReversed()) {
    const adjacent =
      everythingLoaded || (ordinal !== undefined && gapBetween(ordinal, before) === undefined);
    const certain =
      !fromSent && messages.length === 0 && holdsLastReply && message.runId === item.runId;
    if (unplaced || (!adjacent && !certain)) {
      missing = true;
      break;
    }
    if (fromOwner) {
      reachedOwner = true;
      break;
    }
    // Only its latest text is known, not what it said when the agent asked. A change in the same
    // millisecond can be from either side of the question.
    const anchor = recorded.get(message.id);
    const written = anchor === undefined ? message.text : message.text.slice(0, anchor.end);
    if (
      anchor === undefined
        ? DateTime.toEpochMillis(message.updatedAt) >= askedAt
        : textDigest(written) !== anchor.digest
    ) {
      if (messages.length > 0) break;
      return { _tag: "unresolved" };
    }
    messages.unshift(contextMessage(message, written));
    length += written.trim().length;
    if (length >= QUESTION_CONTEXT_MIN_LENGTH) break;
    before = ordinal ?? before;
  }
  if (messages.length > 0) return { _tag: "messages", messages };

  const gap = gapBetween(-1, before);
  if (reachedOwner || (!missing && gap === undefined && nothingAbove)) return { _tag: "none" };
  return missingState(gap);
}
