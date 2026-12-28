import type { MessageId, ScopedThreadRef } from "@concordia/contracts";
import { runAtomCommand } from "@concordia/client-runtime/state/runtime";
import type { ThreadHistoryMeta } from "@concordia/client-runtime/state/threads";
import {
  agentDelegateWorktrees,
  agentWorkingDirectories,
  type AgentDirectoryGroup,
} from "@concordia/client-runtime/workspace-basename-lookup";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { readEnvironmentThreadsWithFamily, readThreadTurnItems } from "../../state/entities";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { waitForAtomValue } from "../../state/waitForAtomValue";

type Row = ReturnType<typeof readThreadTurnItems>[number];

const MAX_CONTEXT_PAGES = 20;
// A page's own request gives up after 60 seconds.
const HISTORY_SETTLE_TIMEOUT_MS = 65_000;

/** Folders the files a reply names can be in: where the agent worked, then its delegates' worktrees. */
export function replyDirectories(
  threadRef: ScopedThreadRef | null | undefined,
  reply: Pick<Row, "sourceThreadId" | "sourceItemId"> | null | undefined,
  cwd: string | undefined,
): ReadonlyArray<AgentDirectoryGroup> {
  if (!threadRef || !reply || !cwd) return [];
  const items = readThreadTurnItems(threadRef);
  const visited = agentWorkingDirectories(items, reply, cwd);
  return [
    () => visited,
    async () =>
      agentDelegateWorktrees(
        items,
        reply,
        [cwd, ...visited],
        await readEnvironmentThreadsWithFamily(threadRef.environmentId, reply.sourceThreadId),
      ),
  ];
}

const replyIndex = (rows: ReadonlyArray<Row>, messageId: MessageId) =>
  rows.findIndex(({ item }) => item.type === "assistant_message" && item.messageId === messageId);

/** What to load next so that the reply and the rows of its run above it are here; null when they are. */
function missingReplyRows(
  rows: ReadonlyArray<Row>,
  history: ThreadHistoryMeta,
  messageId: MessageId,
) {
  const index = replyIndex(rows, messageId);
  const reply = rows[index];
  if (!reply) return { throughEntryId: messageId, detach: true };
  for (const row of rows.slice(0, index + 1).toReversed()) {
    if (row.item.runId !== null && row.item.runId !== reply.item.runId) return null;
    if (row !== reply && row.item.deferredWork) return { workAnchorId: row.sourceItemId };
    if (history.gaps?.some((gap) => gap.seamItemId === row.sourceItemId))
      return { gapSeamItemId: row.sourceItemId };
  }
  return history.hasMoreHistory ? {} : null;
}

async function loadReplyRows(threadRef: ScopedThreadRef, messageId: MessageId) {
  const { environmentId, threadId } = threadRef;
  const historyAtom = environmentThreadDetails.historyAtom(threadRef);
  for (let page = 0; page < MAX_CONTEXT_PAGES; page++) {
    const settled = await waitForAtomValue({
      registry: appAtomRegistry,
      atom: historyAtom,
      predicate: ({ loading }) => !loading,
      timeoutMs: HISTORY_SETTLE_TIMEOUT_MS,
    });
    if (!settled) return;
    const missing = missingReplyRows(
      readThreadTurnItems(threadRef),
      appAtomRegistry.get(historyAtom),
      messageId,
    );
    if (missing === null) return;
    const result = await runAtomCommand(
      appAtomRegistry,
      threadEnvironment.loadEarlierHistory,
      { environmentId, input: { threadId, ...missing } },
      { label: "load the folders of a reply", reportFailure: false },
    );
    // Another load can have started since the wait; it settles before the next look.
    if (
      result._tag !== "Success" ||
      (result.value._tag !== "loaded" && result.value._tag !== "busy")
    )
      return;
  }
}

/**
 * `replyDirectories` for a message shown outside the timeline, whose own rows the client may not
 * have loaded. What cannot be loaded is left out, as in the chat.
 */
export function replyDirectoriesOnceLoaded(
  threadRef: ScopedThreadRef,
  messageId: MessageId,
  cwd: string | undefined,
): ReadonlyArray<AgentDirectoryGroup> {
  if (!cwd) return [];
  const directories = loadReplyRows(threadRef, messageId).then(() => {
    const rows = readThreadTurnItems(threadRef);
    return replyDirectories(threadRef, rows[replyIndex(rows, messageId)], cwd);
  });
  return [0, 1].map((group) => async () => (await directories)[group]?.() ?? []);
}
