import { parseScopedThreadKey } from "@concordia/client-runtime/environment";
import { runAtomCommand } from "@concordia/client-runtime/state/runtime";
import type { EnvironmentId, ScopedThreadRef } from "@concordia/contracts";

import { readThreadPreviewState } from "~/previewStateStore";
import { useRightPanelStore } from "~/rightPanelStore";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { environmentSummaries } from "~/state/presentation";
import { previewEnvironment } from "~/state/preview";

import { closePreviewSession } from "../preview/closePreviewSession";

/** Ends the session of a page that left the panel, now or else when its computer is back. */
export async function closeShowPage(host: ScopedThreadRef, tabId: string): Promise<void> {
  const { setShowTabClosing } = useRightPanelStore.getState();
  setShowTabClosing(host, tabId, true);
  const result = await closePreviewSession({
    closePreview: (input) =>
      runAtomCommand(appAtomRegistry, previewEnvironment.close, input, { reportFailure: false }),
    snapshot: readThreadPreviewState(host).sessions[tabId] ?? null,
    tabId,
    threadRef: host,
  });
  if (result._tag === "Success") setShowTabClosing(host, tabId, false);
}

/** Closes what was left open while a computer was out of reach, each time it connects. */
export function startClosingShowPages(): () => void {
  let connected: ReadonlyArray<EnvironmentId> = [];
  return appAtomRegistry.subscribe(
    environmentSummaries.connectedEnvironmentIdsAtom,
    (next) => {
      const returned = next.filter((id) => !connected.includes(id));
      connected = next;
      if (returned.length === 0) return;
      for (const [key, panel] of Object.entries(useRightPanelStore.getState().byThreadKey)) {
        const host = panel.closingShowTabs === undefined ? null : parseScopedThreadKey(key);
        if (host === null || !returned.includes(host.environmentId)) continue;
        for (const tabId of panel.closingShowTabs ?? []) void closeShowPage(host, tabId);
      }
    },
    { immediate: true },
  );
}
