import { scopedThreadKey } from "@concordia/client-runtime/environment";
import type { ScopedThreadRef } from "@concordia/contracts";
import { useEffect } from "react";
import { create } from "zustand";

import { useStableCallback } from "../../hooks/useStableCallback";

/** Threads asked to show their newest rows, until the chat that shows the thread does. */
const useTimelineEndRequests = create<{ readonly pending: ReadonlySet<string> }>(() => ({
  pending: new Set(),
}));

export function requestTimelineEnd(threadRef: ScopedThreadRef): void {
  useTimelineEndRequests.setState(({ pending }) => ({
    pending: new Set(pending).add(scopedThreadKey(threadRef)),
  }));
}

/** Takes requests once `ready`, when the thread has rows to scroll. */
export function useTimelineEndRequest(threadKey: string, ready: boolean, scrollToEnd: () => void) {
  const requested = useTimelineEndRequests((state) => state.pending.has(threadKey));
  const scroll = useStableCallback(scrollToEnd);
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- scrolls the timeline for a click made in another part of the app, or another window
  useEffect(() => {
    if (!requested || !ready) return;
    useTimelineEndRequests.setState(({ pending }) => {
      const rest = new Set(pending);
      rest.delete(threadKey);
      return { pending: rest };
    });
    scroll();
  }, [requested, ready, threadKey, scroll]);
}
