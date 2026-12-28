import { scopedThreadKey } from "@concordia/client-runtime/environment";
import type { ScopedThreadRef } from "@concordia/contracts";
import { create } from "zustand";

/** The chat whose usage pop-up is open, by thread key. Only one is open at a time. */
export const useUsagePopupStore = create<{ readonly openKey: string | null }>(() => ({
  openKey: null,
}));

const mountedMeters = new Map<string, number>();

export function registerUsageMeter(key: string): () => void {
  mountedMeters.set(key, (mountedMeters.get(key) ?? 0) + 1);
  return () => {
    const left = (mountedMeters.get(key) ?? 1) - 1;
    if (left > 0) {
      mountedMeters.set(key, left);
      return;
    }
    mountedMeters.delete(key);
    setUsagePopupOpen(key, false);
  };
}

export function setUsagePopupOpen(key: string, open: boolean): void {
  useUsagePopupStore.setState((state) =>
    open ? { openKey: key } : state.openKey === key ? { openKey: null } : state,
  );
}

/**
 * Opens the usage pop-up of a chat, in whichever window shows that chat. False when no window
 * shows its header, such as for a side chat, so the caller can offer something else.
 */
export function openUsagePopup(threadRef: ScopedThreadRef): boolean {
  const key = scopedThreadKey(threadRef);
  if (!mountedMeters.has(key)) return false;
  setUsagePopupOpen(key, true);
  return true;
}
