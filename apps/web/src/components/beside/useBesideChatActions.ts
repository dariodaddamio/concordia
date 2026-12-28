import {
  AuthPreviewOperateScope,
  type BesideChatShow,
  type ScopedThreadRef,
  type ThreadId,
  type TurnItemId,
} from "@concordia/contracts";

import { resolveDiscoveredServerUrl } from "~/browser/browserTargetResolver";
import { openUrlInPreview } from "~/browser/openFileInPreview";
import { isPreviewAvailableFor, previewRuntimeFor } from "~/browser/previewRuntime";
import { ensureLocalApi } from "~/localApi";
import { readThreadPreviewState, setActivePreviewTab } from "~/previewStateStore";
import {
  rightPanelHostRef,
  selectThreadRightPanelState,
  type ShownBy,
  useRightPanelStore,
} from "~/rightPanelStore";
import { isShownPage, markShownOnScreen } from "~/state/finishedWork";
import { previewEnvironment } from "~/state/preview";
import { readEnvironmentScope } from "~/state/session";
import { orchestrationEnvironment } from "~/state/orchestration";
import { useAtomCommand } from "~/state/use-atom-command";

import { closePreviewSession } from "../preview/closePreviewSession";
import { besideItemAddress, besideShowAddress } from "./besideChat.logic";

const canOpenBrowserTab = ({ environmentId }: ScopedThreadRef) =>
  isPreviewAvailableFor(environmentId) &&
  readEnvironmentScope(environmentId, AuthPreviewOperateScope);

const reachableUrl = ({ environmentId }: ScopedThreadRef, url: string) =>
  previewRuntimeFor(environmentId) === "server"
    ? url
    : resolveDiscoveredServerUrl(environmentId, url);

/** Opens what agents show in the panel beside `threadRef`'s chat, or its parent's for a side chat. */
export function useBesideChatActions() {
  const openPreview = useAtomCommand(previewEnvironment.open, { reportFailure: false });
  const closePreview = useAtomCommand(previewEnvironment.close, { reportFailure: false });
  const readVersions = useAtomCommand(orchestrationEnvironment.getBesideChatVersions, {
    reportFailure: false,
  });

  const open = async (
    threadRef: ScopedThreadRef,
    show: BesideChatShow,
    by: ShownBy,
    itemId?: string,
    versionId?: TurnItemId,
    sourceThreadId?: ThreadId,
  ) => {
    const host = rightPanelHostRef(threadRef);
    const panels = useRightPanelStore.getState();
    const origin = {
      sourceThreadId: sourceThreadId ?? threadRef.threadId,
      ...(versionId === undefined ? {} : { versionId }),
    };
    const inPanel = () =>
      by === "user"
        ? panels.openBeside(host, show, itemId, origin)
        : panels.presentBeside(host, show, itemId, by === "question", origin);
    const panel = selectThreadRightPanelState(panels.byThreadKey, host);
    const opened = panel.surfaces.find((surface) => surface.id === `beside:${show.id}`);
    const url = besideItemAddress(
      show,
      itemId ?? (opened?.kind === "beside" ? opened.itemId : undefined),
    );
    if (url === null || !canOpenBrowserTab(host)) return inPanel();
    // The other items stay one click away in the show's own tab, behind the page.
    const keepShowTab = besideShowAddress(show) === null || by === "user";
    if (keepShowTab) inPanel();
    if (!(await openPage(threadRef, show, url, by)) && !keepShowTab) inPanel();
  };

  /**
   * Loads a show's page in its one browser tab. A frame in the app cannot stand in for it: without
   * an origin of its own, which it must not get, a page cannot load its module scripts.
   */
  const openPage = async (
    threadRef: ScopedThreadRef,
    show: BesideChatShow,
    url: string,
    by: ShownBy,
  ): Promise<boolean> => {
    const host = rightPanelHostRef(threadRef);
    const panels = useRightPanelStore.getState();
    const panel = selectThreadRightPanelState(panels.byThreadKey, host);
    if (by === "agent" && panel.dismissedShowIds?.includes(show.id)) return true;
    const reveal = (tabId: string) => {
      panels.showBrowserTab(host, show.id, { tabId, url }, by);
      const { activeSurfaceId } = selectThreadRightPanelState(
        useRightPanelStore.getState().byThreadKey,
        host,
      );
      if (activeSurfaceId !== `browser:${tabId}`) return;
      setActivePreviewTab(host, tabId);
      const item = show.items.find((entry) => entry.kind === "web" && entry.url === url);
      if (item) markShownOnScreen(host.environmentId, window, isShownPage(host, show.id, item.id));
    };
    const previous = panel.showBrowserTabs?.[show.id];
    const previousOpen =
      previous !== undefined &&
      panel.surfaces.some((surface) => surface.id === `browser:${previous.tabId}`);
    if (previousOpen && previous.url === url) {
      reveal(previous.tabId);
      return true;
    }

    // In the background, so opening the tab does not count as the user's choice or take the focus.
    const result = await openUrlInPreview({
      threadRef: host,
      url: reachableUrl(host, url),
      openPreview,
      background: true,
    });
    if (result._tag === "Failure") return false;
    reveal(result.value.tabId);
    if (previousOpen) closePage(host, previous.tabId);
    return true;
  };

  /** Ends the session of a page that left the panel. */
  const closePage = (host: ScopedThreadRef, tabId: string) => {
    void closePreviewSession({
      closePreview,
      snapshot: readThreadPreviewState(host).sessions[tabId] ?? null,
      tabId,
      threadRef: host,
    });
  };

  /** An address inside a show, on the user's click. */
  const openAddress = async (threadRef: ScopedThreadRef, url: string) => {
    const host = rightPanelHostRef(threadRef);
    if (canOpenBrowserTab(host)) {
      const result = await openUrlInPreview({
        threadRef: host,
        url: reachableUrl(host, url),
        openPreview,
      });
      if (result._tag === "Success") return;
    }
    await ensureLocalApi().shell.openExternal(url);
  };

  return { open, openPage, openAddress, closePage, readVersions };
}
