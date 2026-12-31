import { scopedThreadKey } from "@concordia/client-runtime/environment";
import type { OrchestrationV2ThreadRecap, ScopedThreadRef } from "@concordia/contracts";
import { create } from "zustand";

/** What happened in a chat while the user was away. */
export interface ThreadRecapEntry {
  readonly since: string;
  /** The user's newest message at the return; a later one means they have moved on. */
  readonly wroteAt: string | null;
  readonly recap: OrchestrationV2ThreadRecap;
  /** What waited at the return. What comes up later, the user sees happen. */
  readonly waitingKey: string | null;
  /** The panel has shown it. Until then it waits, also across later visits. */
  readonly seen: boolean;
}

interface ThreadRecapStoreState {
  readonly byThreadKey: Readonly<Record<string, ThreadRecapEntry>>;
  readonly put: (ref: ScopedThreadRef, entry: ThreadRecapEntry) => void;
  readonly markSeen: (ref: ScopedThreadRef) => void;
  readonly remove: (ref: ScopedThreadRef) => void;
}

export const useThreadRecapStore = create<ThreadRecapStoreState>()((set) => ({
  byThreadKey: {},
  put: (ref, entry) =>
    set((state) => ({ byThreadKey: { ...state.byThreadKey, [scopedThreadKey(ref)]: entry } })),
  markSeen: (ref) =>
    set((state) => {
      const key = scopedThreadKey(ref);
      const entry = state.byThreadKey[key];
      return entry === undefined || entry.seen
        ? state
        : { byThreadKey: { ...state.byThreadKey, [key]: { ...entry, seen: true } } };
    }),
  remove: (ref) =>
    set((state) => {
      const { [scopedThreadKey(ref)]: removed, ...byThreadKey } = state.byThreadKey;
      return removed === undefined ? state : { byThreadKey };
    }),
}));

export function readThreadRecap(ref: ScopedThreadRef): ThreadRecapEntry | undefined {
  return useThreadRecapStore.getState().byThreadKey[scopedThreadKey(ref)];
}
