import {
  isListedThreadLineage,
  isProviderNativeSubagentThread,
  restartLossFlagId,
  type EnvironmentId,
  type MessageId,
  type OrchestrationV2AnsweredItem,
  type OrchestrationV2LaterItem,
  type OrchestrationV2PendingRuntimeRequestSummary,
  type OrchestrationV2RestartLoss,
  type OrchestrationV2UserStep,
  type ProjectId,
  type ProviderApprovalRefusedCommand,
  type RunId,
  type RuntimeRequestId,
  type ThreadId,
} from "@concordia/contracts";
import * as DateTime from "effect/DateTime";

import { threadKey } from "./entities.ts";
import { type ThreadLimitWait, threadLimitWait } from "./limitWait.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import { effectiveSnoozed } from "./threadSettled.ts";

interface AttentionItemBase {
  /** Stable while the item waits. */
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly title: string;
  /** Since when it waits; null when the server does not say. */
  readonly since: string | null;
}

/** One thing that waits for the user, read from a thread's own state. */
export type AttentionItem = AttentionItemBase &
  (
    | {
        readonly kind: "approval";
        readonly prompt: string | null;
        readonly requestId: RuntimeRequestId;
        /** Set when the request can be read and answered in the list. */
        readonly refusedCommand: ProviderApprovalRefusedCommand | null;
      }
    | {
        readonly kind: "question";
        readonly prompt: string | null;
        readonly requestId: RuntimeRequestId;
        /** Set when the question can be answered from the list. */
        readonly choice: NonNullable<OrchestrationV2PendingRuntimeRequestSummary["choice"]> | null;
        /** What to do or to look at, instead of a decision. */
        readonly step: OrchestrationV2UserStep | null;
        /** The timeline card that asks, for secret and link requests. */
        readonly cardId: string | null;
      }
    | { readonly kind: "action"; readonly prompt: string | null }
    | { readonly kind: "guest"; readonly count: number }
    | {
        readonly kind: "flag";
        readonly prompt: string;
        readonly flagId: string;
        readonly messageId: MessageId | null;
      }
    | ({
        readonly kind: "limit";
        /** Another agent's task: it still owes that agent its result, so it cannot be settled. */
        readonly ofTask: boolean;
        readonly runId: RunId;
      } & ThreadLimitWait)
    | { readonly kind: "restart"; readonly loss: OrchestrationV2RestartLoss }
    | { readonly kind: "failed"; readonly prompt: string | null }
  );

const isTaskOfAnother = (thread: EnvironmentThreadShell) =>
  thread.lineage.relationshipToParent === "subagent" || thread.delegatedFrom != null;

function pendingRequestItem(
  thread: EnvironmentThreadShell,
  base: Omit<AttentionItemBase, "key" | "since">,
): AttentionItem | null {
  const request = thread.source.pendingRuntimeRequest;
  if (request === null || request.kind === "auth_refresh") return null;
  // A subagent's request ends with its run; only a card for the user outlives it.
  if (
    isTaskOfAnother(thread) &&
    request.userOnly !== true &&
    (thread.source.activityRunStatus ?? null) === null
  ) {
    return null;
  }
  const waiting = {
    ...base,
    key: `${threadKey(refOf(thread))}:${request.id}`,
    since: DateTime.formatIso(request.createdAt),
    prompt: request.prompt ?? null,
  };
  return request.kind === "user_input"
    ? {
        ...waiting,
        kind: "question",
        requestId: request.id,
        choice: request.choice ?? null,
        step: request.step ?? null,
        cardId: request.userOnly === true ? request.id : null,
      }
    : {
        ...waiting,
        kind: "approval",
        requestId: request.id,
        refusedCommand: request.refusedCommand ?? null,
      };
}

const refOf = (thread: EnvironmentThreadShell) => ({
  environmentId: thread.environmentId,
  threadId: thread.id,
});

const cannotAnswer = (thread: EnvironmentThreadShell) =>
  thread.archivedAt !== null ||
  thread.deletedAt !== null ||
  thread.handoff?.state === "departed" ||
  isProviderNativeSubagentThread(thread.source);

function deriveThreadItems(thread: EnvironmentThreadShell): ReadonlyArray<AttentionItem> {
  if (cannotAnswer(thread)) return NO_ITEMS;
  const threadId = threadKey(refOf(thread));
  const base = {
    ...refOf(thread),
    projectId: thread.projectId,
    title: thread.title,
  };
  const items: AttentionItem[] = [];
  const request = pendingRequestItem(thread, base);
  if (request !== null) items.push(request);
  for (const task of thread.pendingBackgroundTasks) {
    if (task.needsUserAction !== true) continue;
    items.push({
      ...base,
      key: `${threadId}:task:${task.taskId}`,
      kind: "action",
      since: task.needsUserActionAt ?? null,
      prompt: task.description ?? null,
    });
  }
  for (const flag of thread.source.attentionFlags ?? []) {
    items.push({
      ...base,
      key: `${threadId}:flag:${flag.id}`,
      kind: "flag",
      since: flag.createdAt,
      prompt: flag.text,
      flagId: flag.id,
      messageId: flag.messageId ?? null,
    });
  }
  const loss = thread.source.restartLoss;
  if (loss != null && !loss.goesOn) {
    items.push({
      ...base,
      key: `${threadId}:${restartLossFlagId(loss)}`,
      kind: "restart",
      since: loss.at,
      loss,
    });
  }
  const guests = thread.pendingGuestMessageCount ?? 0;
  if (guests > 0) {
    items.push({ ...base, key: `${threadId}:guest`, kind: "guest", since: null, count: guests });
  }
  // The coordinator that started a task handles its failures, but not a task that waits for an
  // account. Settling a chat closes its own.
  const wait = threadLimitWait(thread.source);
  if (
    thread.runtime?.status === "failed" &&
    thread.latestRun?.status === "failed" &&
    thread.settledAt === null &&
    thread.settledOverride !== "settled" &&
    (isTaskOfAnother(thread)
      ? wait?.autoResume === true
      : isListedThreadLineage(thread.lineage) || thread.lineage.sideChat === true)
  ) {
    const failed = {
      ...base,
      key: `${threadId}:run:${thread.latestRun.runId}`,
      since: thread.latestRun.completedAt,
    };
    items.push(
      wait !== null
        ? {
            ...failed,
            ...wait,
            kind: "limit",
            ofTask: isTaskOfAnother(thread),
            runId: thread.latestRun.runId,
          }
        : { ...failed, kind: "failed", prompt: thread.runtime.lastError },
    );
  }
  return items.length === 0 ? NO_ITEMS : items;
}

const NO_ITEMS: ReadonlyArray<AttentionItem> = [];

// Shells are immutable, so a list of hundreds costs one lookup per unchanged thread.
const itemsByShell = new WeakMap<EnvironmentThreadShell, ReadonlyArray<AttentionItem>>();

function threadItems(thread: EnvironmentThreadShell): ReadonlyArray<AttentionItem> {
  const cached = itemsByShell.get(thread);
  if (cached !== undefined) return cached;
  const items = deriveThreadItems(thread);
  itemsByShell.set(thread, items);
  return items;
}

function compareItems(left: AttentionItem, right: AttentionItem): number {
  if ((left.kind === "failed") !== (right.kind === "failed"))
    return left.kind === "failed" ? 1 : -1;
  const waited =
    (left.since === null ? Infinity : Date.parse(left.since)) -
    (right.since === null ? Infinity : Date.parse(right.since));
  return waited || (left.key < right.key ? -1 : 1);
}

/** Something for the user to do that no agent waits for. */
export interface LaterEntry extends AttentionItemBase {
  readonly item: OrchestrationV2LaterItem;
}

const NO_LATER: ReadonlyArray<LaterEntry> = [];
const laterByShell = new WeakMap<EnvironmentThreadShell, ReadonlyArray<LaterEntry>>();

function threadLaterEntries(thread: EnvironmentThreadShell): ReadonlyArray<LaterEntry> {
  const { laterItems } = thread.source;
  if (laterItems === undefined || cannotAnswer(thread)) return NO_LATER;
  const cached = laterByShell.get(thread);
  if (cached !== undefined) return cached;
  const entries = laterItems.map((item) => ({
    ...refOf(thread),
    key: `${threadKey(refOf(thread))}:later:${item.requestId}`,
    projectId: thread.projectId,
    title: thread.title,
    since: item.createdAt,
    item,
  }));
  laterByShell.set(thread, entries);
  return entries;
}

/**
 * Every item for later, also of settled and snoozed chats: the open ones oldest first, then the
 * dismissed ones, the last one first.
 */
export function deriveLaterEntries(
  threads: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlyArray<LaterEntry> {
  const entries = threads.flatMap(threadLaterEntries);
  const at = ({ item }: LaterEntry) => item.dismissedAt ?? item.createdAt;
  return entries.toSorted((left, right) => {
    const dismissed = left.item.dismissedAt !== undefined;
    if (dismissed !== (right.item.dismissedAt !== undefined)) return dismissed ? 1 : -1;
    const older = at(left).localeCompare(at(right)) || left.key.localeCompare(right.key);
    return dismissed ? -older : older;
  });
}

/** What the user answered and where that stands, until they have seen its turn end. */
export interface AnsweredEntry extends AttentionItemBase {
  readonly item: OrchestrationV2AnsweredItem;
  /** The turn broke off because its account is used up; the chat's own row says when it goes on. */
  readonly atLimit: boolean;
}

const NO_ANSWERED: ReadonlyArray<AnsweredEntry> = [];
const answeredByShell = new WeakMap<EnvironmentThreadShell, ReadonlyArray<AnsweredEntry>>();

function threadAnsweredEntries(thread: EnvironmentThreadShell): ReadonlyArray<AnsweredEntry> {
  const { answeredItems } = thread.source;
  if (answeredItems === undefined || cannotAnswer(thread)) return NO_ANSWERED;
  const cached = answeredByShell.get(thread);
  if (cached !== undefined) return cached;
  const settled = thread.settledAt !== null || thread.settledOverride === "settled";
  const entries = answeredItems
    .filter(({ state }) => state !== "failed" || !settled)
    .map((item) => ({
      ...refOf(thread),
      key: `${threadKey(refOf(thread))}:answered:${item.requestId}`,
      projectId: thread.projectId,
      title: thread.title,
      since: item.endedAt ?? item.answeredAt,
      item,
      atLimit: item.state === "failed" && threadLimitWait(thread.source) !== null,
    }));
  answeredByShell.set(thread, entries);
  return entries;
}

/** Whether an answer needs the user again: its turn failed, and nothing else brings it back. */
export const answerFailed = ({ item, atLimit }: AnsweredEntry) =>
  item.state === "failed" && !atLimit;

/** The answers the user still has to hear about: failed ones first, then the last one given. */
export function deriveAnsweredEntries(
  threads: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlyArray<AnsweredEntry> {
  return threads
    .flatMap(threadAnsweredEntries)
    .toSorted(
      (left, right) =>
        Number(answerFailed(right)) - Number(answerFailed(left)) ||
        right.item.answeredAt.localeCompare(left.item.answeredAt) ||
        left.key.localeCompare(right.key),
    );
}

/** `items` without the failed chats that a failed answer already names. */
export function withoutFailedAnswers(
  items: ReadonlyArray<AttentionItem>,
  answered: ReadonlyArray<AnsweredEntry>,
): ReadonlyArray<AttentionItem> {
  const named = new Set(answered.filter(answerFailed).map((entry) => threadKey(entry)));
  return named.size === 0
    ? items
    : items.filter((item) => item.kind !== "failed" || !named.has(threadKey(item)));
}

/** Whether an agent cannot go on until the user acts. */
export const blocksWork = ({ kind }: AttentionItem) =>
  kind === "approval" || kind === "question" || kind === "action";

export interface AttentionList {
  readonly items: ReadonlyArray<AttentionItem>;
  /** When the next snoozed thread with an item wakes, in epoch ms; null when none will. */
  readonly nextWakeAt: number | null;
}

/** Everything in `threads` that waits for the user: failures last, then the longest wait first. */
export function deriveAttentionList(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  nowMs: number,
): AttentionList {
  const now = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
  const items: AttentionItem[] = [];
  let nextWakeAt: number | null = null;
  let byKey: Map<string, EnvironmentThreadShell> | undefined;
  const parentOf = (thread: EnvironmentThreadShell) => {
    byKey ??= new Map(threads.map((candidate) => [threadKey(refOf(candidate)), candidate]));
    const ref =
      thread.lineage.relationshipToParent === "subagent" && thread.lineage.parentThreadId !== null
        ? { environmentId: thread.environmentId, threadId: thread.lineage.parentThreadId }
        : (thread.delegatedFrom ?? null);
    return ref === null ? undefined : byKey.get(threadKey(ref));
  };
  for (const thread of threads) {
    const own = threadItems(thread);
    if (own.length === 0) continue;
    if (effectiveSnoozed(thread, { now })) {
      const wakeAt = Date.parse(thread.snoozedUntil ?? "");
      if (wakeAt > nowMs) nextWakeAt = Math.min(nextWakeAt ?? Infinity, wakeAt);
      continue;
    }
    for (const item of own) {
      // A coordinator answers its tasks' questions itself, until the parent's row asks for the user.
      if (
        item.kind === "question" &&
        item.cardId === null &&
        isTaskOfAnother(thread) &&
        parentOf(thread)?.pendingSubagentRequest !== "user_input"
      ) {
        continue;
      }
      items.push(item);
    }
  }
  return { items: items.length > 1 ? items.sort(compareItems) : items, nextWakeAt };
}
