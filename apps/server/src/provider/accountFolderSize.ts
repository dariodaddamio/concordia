// oxlint-disable effecttsgo/node-builtin-import -- needs lstat and directory entry types, which Effect's FileSystem does not have
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as Effect from "effect/Effect";

/** Where Claude and Codex keep chats. Their settings and logins change without anyone chatting. */
const CHATS = new Set(["projects", "sessions", "archived_sessions", "history.jsonl"]);
const MAX_ENTRIES = 300_000;
const MAX_MILLISECONDS = 15_000;

export interface AccountFolderSize {
  readonly bytes: number;
  readonly complete: boolean;
  /** Milliseconds since 1970, or null when the folder has no chats. */
  readonly lastUsedAt: number | null;
}

/** Adds up sizes and dates. Opens no file and follows no link. */
async function measure(folder: string, signal: AbortSignal): Promise<AccountFolderSize> {
  let bytes = 0;
  let complete = true;
  let lastUsedAt: number | null = null;
  let entries = 0;
  const stopAt = performance.now() + MAX_MILLISECONDS;
  const pending: Array<{ readonly directory: string; readonly chats: boolean }> = [
    { directory: folder, chats: false },
  ];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { directory, chats } = next;
    const top = directory === folder;
    signal.throwIfAborted();
    if (entries > MAX_ENTRIES || performance.now() > stopAt) {
      return { bytes, complete: false, lastUsedAt };
    }
    const children = await NodeFSP.readdir(directory, { withFileTypes: true }).catch(() => null);
    if (children === null) {
      complete = false;
      continue;
    }
    entries += children.length;
    // A few at a time: one by one is slow, and all at once can use up the open file limit.
    for (let start = 0; start < children.length; start += 32) {
      await Promise.all(
        children.slice(start, start + 32).map(async (child) => {
          const file = NodePath.join(directory, child.name);
          const isChat = chats || (top && CHATS.has(child.name));
          if (child.isSymbolicLink()) return;
          if (child.isDirectory()) {
            pending.push({ directory: file, chats: isChat });
            return;
          }
          const info = await NodeFSP.lstat(file).catch(() => null);
          if (info === null) return;
          bytes += info.size;
          // Claude also keeps `sessions/<pid>.json` for running programs, which is no chat.
          if (isChat && child.name.endsWith(".jsonl")) {
            lastUsedAt = Math.max(lastUsedAt ?? 0, info.mtimeMs);
          }
        }),
      );
    }
  }
  return { bytes, complete, lastUsedAt };
}

export const measureAccountFolder = (folder: string) =>
  Effect.promise((signal) => measure(folder, signal)).pipe(
    Effect.withSpan("accountFolderSize.measure"),
  );
