import type { ScopedThreadRef } from "@concordia/contracts";
import { scopedThreadKey } from "@concordia/client-runtime/environment";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "~/rpc/atomRegistry";

import { registerChatOverlay } from "../chat/threadOverlayRetention";
import type { Review } from "./review.logic";

interface OpenReview {
  readonly threadKey: string;
  readonly requestId: string;
  /** A review the chat no longer waits on; an open one is read live. */
  readonly closed?: Review | undefined;
}

export const openReviewAtom = Atom.make<OpenReview | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("chat:review"),
);

export function openReview(threadRef: ScopedThreadRef, requestId: string, closed?: Review): void {
  appAtomRegistry.set(openReviewAtom, {
    threadKey: scopedThreadKey(threadRef),
    requestId,
    closed,
  });
}

export function closeReview(): void {
  appAtomRegistry.set(openReviewAtom, null);
}

/** The review a shown chat waits on, for the command palette. */
export const waitingReviewAtom = Atom.make<OpenReview | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("chat:waiting-review"),
);

/** Announces a chat's open review until the returned function runs. */
export function announceWaitingReview(threadKey: string, requestId: string): () => void {
  const entry = { threadKey, requestId };
  appAtomRegistry.set(waitingReviewAtom, entry);
  return () => {
    if (appAtomRegistry.get(waitingReviewAtom) === entry) {
      appAtomRegistry.set(waitingReviewAtom, null);
    }
  };
}

export function openWaitingReview(): void {
  const waiting = appAtomRegistry.get(waitingReviewAtom);
  if (waiting !== null) appAtomRegistry.set(openReviewAtom, waiting);
}

registerChatOverlay((shown) => {
  const current = appAtomRegistry.get(openReviewAtom);
  if (current !== null && !shown(current.threadKey)) closeReview();
});
