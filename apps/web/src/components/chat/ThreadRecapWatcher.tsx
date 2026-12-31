import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@concordia/client-runtime/environment";
import { threadKey } from "@concordia/client-runtime/state/entities";
import type { ScopedThreadRef } from "@concordia/contracts";
import { useEffect, useState } from "react";

import { useStableCallback } from "../../hooks/useStableCallback";
import { getDocumentActivity, subscribeDocumentActivity } from "../../lib/documentActivity";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { threadAttentionItemAtom } from "../../state/attention";
import { readThreadShell, useQuietThreadShell } from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentShellStatus } from "../../state/shell";
import { useAtomCommand } from "../../state/use-atom-command";
import { readThreadRecap, useThreadRecapStore } from "../../threadRecapStore";
import { latestSeen, MIN_WINDOW_ABSENCE_MS, threadRecapContent } from "./threadRecap.logic";

// The server time each thread was last on screen here. The server's own watermark can lag it by
// a minute while a run streams.
const seenThrough = new Map<string, string>();

const MIN_LOOK_MS = 1_000;

interface Return {
  readonly since: string;
  readonly wroteAt: string | null;
}

/**
 * When the user came back to the thread, and since when they were away. Null while they have
 * not been away, on a first visit, in a chat they just started, and until the thread is known.
 */
function useThreadReturn(
  threadRef: ScopedThreadRef,
  known: boolean,
  startedHere: boolean,
): Return | null {
  const view = useOwnerWindow();
  const key = scopedThreadKey(threadRef);
  const [returned, setReturned] = useState<Return | null>(null);
  const comeBack = useStableCallback(() => {
    const shell = readThreadShell(threadRef);
    const wroteAt = shell?.latestUserAuthoredMessageAt ?? null;
    const last = readThreadRecap(threadRef);
    // The panel was closed since: the next recap also tells what the last one had to say.
    const untold = last?.seen === false && last.wroteAt === wroteAt ? last.since : null;
    const since = untold ?? latestSeen(shell?.lastVisitedAt, seenThrough.get(key));
    if (shell === null || since === null || !(Date.parse(shell.updatedAt) > Date.parse(since))) {
      useThreadRecapStore.getState().remove(threadRef);
      setReturned(null);
    } else setReturned({ since, wroteAt });
  });
  const leave = useStableCallback(() => {
    const updatedAt = readThreadShell(threadRef)?.updatedAt;
    if (updatedAt !== undefined) seenThrough.set(key, updatedAt);
  });
  const forgetSeen = useStableCallback(() => {
    if (readThreadRecap(threadRef)?.seen) useThreadRecapStore.getState().remove(threadRef);
  });
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- follows the window's visibility and focus, and records when the thread leaves the screen
  useEffect(() => {
    if (!known) return;
    const isViewed = () => {
      const { visible, focused } = getDocumentActivity(view);
      return visible && focused;
    };
    let leftAt = isViewed() ? null : Date.now() - MIN_WINDOW_ABSENCE_MS;
    if (leftAt === null && !startedHere) comeBack();
    const shownAt = Date.now();
    const stop = subscribeDocumentActivity(() => {
      if (!isViewed()) {
        if (leftAt !== null) return;
        leftAt = Date.now();
        leave();
        return;
      }
      if (leftAt !== null && Date.now() - leftAt >= MIN_WINDOW_ABSENCE_MS) comeBack();
      leftAt = null;
    }, view);
    return () => {
      stop();
      // Flicking past a chat shows none of it.
      if (leftAt === null && Date.now() - shownAt >= MIN_LOOK_MS) leave();
      forgetSeen();
    };
  }, [known, startedHere, view, comeBack, leave, forgetSeen]);
  return returned;
}

/** Collects what happened in the thread while the user was away, for its details panel to show. */
export function ThreadRecapWatcher({
  threadRef,
  isDraft,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly isDraft: boolean;
}) {
  // The server marks a new chat as last seen just before its first message, but the user is there.
  const [startedHere] = useState(isDraft);
  const shell = useQuietThreadShell(threadRef);
  const supported = useAtomValue(
    serverEnvironment.configValueAtom(threadRef.environmentId),
    (config) => config?.threadRecap === true,
  );
  const live = useEnvironmentShellStatus(threadRef.environmentId) === "live";
  // Rows kept from the last visit say nothing of what happened since, so the first look waits for the server.
  const [synced, setSynced] = useState(live);
  if (live && !synced) setSynced(true);
  const returned = useThreadReturn(threadRef, shell !== null && synced, startedHere);
  const readRecap = useAtomCommand(orchestrationEnvironment.threadRecap, { reportFailure: false });
  const [answered, setAnswered] = useState<Return | null>(null);
  const read = useStableCallback(async (asked: Return, signal: AbortSignal) => {
    const result = await readRecap({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, since: asked.since },
    });
    if (signal.aborted || result._tag !== "Success") return;
    setAnswered(asked);
    const recap = result.value;
    const waiting = appAtomRegistry.get(threadAttentionItemAtom(threadKey(threadRef)));
    const { put, remove } = useThreadRecapStore.getState();
    if (threadRecapContent(recap, waiting, asked.since) === null) remove(threadRef);
    else put(threadRef, { ...asked, recap, waitingKey: waiting?.key ?? null, seen: false });
  });
  // A connection that drops and comes back is not another return.
  const isAnswered = answered === returned;
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- asks the server once per return, as soon as its machine is connected
  useEffect(() => {
    if (returned === null || isAnswered || !supported || !live) return;
    const controller = new AbortController();
    void read(returned, controller.signal);
    return () => controller.abort();
  }, [returned, isAnswered, supported, live, read]);
  return null;
}
