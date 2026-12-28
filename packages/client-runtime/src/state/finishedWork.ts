import type {
  EnvironmentId,
  OrchestrationV2FinishedWork,
  OrchestrationV2ShownWork,
  ProjectId,
  ScopedThreadRef,
} from "@concordia/contracts";
import * as DateTime from "effect/DateTime";

import { threadKey } from "./entities.ts";
import { type EnvironmentThreadShell, threadRuntimeIsActive } from "./models.ts";
import { effectiveSnoozed } from "./threadSettled.ts";

/** The chat whose server keeps an item's seen mark. */
interface Kept {
  readonly owner: ScopedThreadRef;
}
export type FinishedShown = OrchestrationV2ShownWork & Kept;
export type FinishedFile = NonNullable<OrchestrationV2FinishedWork["files"]>[number] & Kept;

/** A chat with finished work that the user has not looked at. */
export interface FinishedChat {
  readonly key: string;
  readonly ref: ScopedThreadRef;
  readonly projectId: ProjectId;
  readonly title: string;
  /** When the newest of it was finished. */
  readonly finishedAt: string;
  readonly result: OrchestrationV2FinishedWork["result"] | null;
  readonly shown: ReadonlyArray<FinishedShown>;
  readonly files: ReadonlyArray<FinishedFile>;
}

export interface FinishedWorkList {
  readonly chats: ReadonlyArray<FinishedChat>;
  /** When the next snoozed chat with finished work wakes, in epoch ms; null when none will. */
  readonly nextWakeAt: number | null;
}

const refOf = (thread: EnvironmentThreadShell): ScopedThreadRef => ({
  environmentId: thread.environmentId,
  threadId: thread.id,
});

/** Still at work, or waiting for work it started, so nothing here is its last word. */
const isAtWork = (thread: EnvironmentThreadShell) =>
  threadRuntimeIsActive(thread.runtime) || thread.runtime?.status === "idle";

const isPutAway = (thread: EnvironmentThreadShell) =>
  thread.archivedAt !== null ||
  thread.deletedAt !== null ||
  thread.settledAt !== null ||
  thread.settledOverride === "settled" ||
  thread.handoff?.state === "departed";

/** In a folder such as `_notes` or `.plans`, where the user would not come across it. */
const isTuckedAway = ({ path }: FinishedFile) => /(?:^|\/)[_.]/.test(path);

const newest = (chat: Pick<FinishedChat, "result" | "shown" | "files">) =>
  [
    ...(chat.result ? [chat.result.finishedAt] : []),
    ...chat.shown.map((item) => item.shownAt),
    ...chat.files.map((file) => file.writtenAt),
  ].reduce((latest, at) => (Date.parse(at) > Date.parse(latest) ? at : latest));

/** Finished work in `threads` that the user has not looked at, newest first, one row per chat. */
export function deriveFinishedWork(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  nowMs: number,
): FinishedWorkList {
  const withWork = threads.filter((thread) => thread.source.finishedWork !== undefined);
  if (withWork.length === 0) return NOTHING_FINISHED;
  const now = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
  const byKey = new Map(threads.map((thread) => [threadKey(refOf(thread)), thread]));
  const chats = new Map<string, FinishedChat>();
  let nextWakeAt: number | null = null;
  for (const thread of withWork) {
    if (isPutAway(thread) || isAtWork(thread)) continue;
    // A task from a linked machine shows its things under the chat that gave it.
    const chat = (thread.delegatedFrom && byKey.get(threadKey(thread.delegatedFrom))) || thread;
    if (chat !== thread && (isPutAway(chat) || isAtWork(chat))) continue;
    if (effectiveSnoozed(chat, { now })) {
      const wakeAt = Date.parse(chat.snoozedUntil ?? "");
      if (wakeAt > nowMs) nextWakeAt = Math.min(nextWakeAt ?? Infinity, wakeAt);
      continue;
    }
    const owner = refOf(thread);
    const { result = null, shown = [], files = [] } = thread.source.finishedWork!;
    const key = threadKey(refOf(chat));
    const known = chats.get(key);
    const merged = {
      result: known?.result ?? result,
      shown: [...(known?.shown ?? []), ...shown.map((item) => ({ ...item, owner }))],
      files: [...(known?.files ?? []), ...files.map((file) => ({ ...file, owner }))],
    };
    merged.files.sort((left, right) => Number(isTuckedAway(right)) - Number(isTuckedAway(left)));
    chats.set(key, {
      key,
      ref: refOf(chat),
      projectId: chat.projectId,
      title: chat.title,
      finishedAt: newest(merged),
      ...merged,
    });
  }
  return {
    chats: [...chats.values()].sort(
      (left, right) =>
        Date.parse(right.finishedAt) - Date.parse(left.finishedAt) ||
        (left.key < right.key ? -1 : 1),
    ),
    nextWakeAt,
  };
}

const NOTHING_FINISHED: FinishedWorkList = { chats: [], nextWakeAt: null };

/** What a chat's server is asked to mark, one command per chat it lists the items under. */
export interface FinishedWorkMark {
  readonly ref: ScopedThreadRef;
  readonly keys: ReadonlyArray<string>;
  /** Set when the chat's result is marked too. */
  readonly resultAt: string | null;
}

export function finishedWorkMarks(
  chats: ReadonlyArray<Pick<FinishedChat, "ref" | "result" | "shown" | "files">>,
): ReadonlyArray<FinishedWorkMark> {
  const marks = new Map<string, FinishedWorkMark>();
  const add = (ref: ScopedThreadRef, keys: ReadonlyArray<string>, resultAt: string | null) => {
    const known = marks.get(threadKey(ref));
    marks.set(threadKey(ref), {
      ref,
      keys: [...(known?.keys ?? []), ...keys],
      resultAt: resultAt ?? known?.resultAt ?? null,
    });
  };
  for (const { ref, result, shown, files } of chats) {
    if (result) add(ref, [], result.finishedAt);
    for (const item of [...shown, ...files]) add(item.owner, [item.key], null);
  }
  return [...marks.values()];
}

/** Every shown item an environment still keeps as not seen, at work or not. */
export const unseenShown = (
  threads: ReadonlyArray<EnvironmentThreadShell>,
  environmentId: EnvironmentId,
): ReadonlyArray<{ readonly owner: ScopedThreadRef; readonly item: OrchestrationV2ShownWork }> =>
  threads.flatMap((thread) =>
    thread.environmentId !== environmentId
      ? []
      : (thread.source.finishedWork?.shown ?? []).map((item) => ({ owner: refOf(thread), item })),
  );
