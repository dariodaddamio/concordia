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
  isShowTabKept,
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

import { besideItemAddress, besideShowAddress } from "./besideChat.logic";
import { closeShowPage } from "./closeShowPage";

const canOpenBrowserTab = ({ environmentId }: ScopedThreadRef) =>
  isPreviewAvailableFor(environmentId) &&
  readEnvironmentScope(environmentId, AuthPreviewOperateScope);

const reachableUrl = ({ environmentId }: ScopedThreadRef, url: string) =>
  previewRuntimeFor(environmentId) === "server"
    ? url
    : resolveDiscoveredServerUrl(environmentId, url);

const openTabAt = (host: ScopedThreadRef, url: string) => {
  const { sessions } = readThreadPreviewState(host);
  const { surfaces } = selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, host);
  return Object.values(sessions).find(
    ({ tabId, navStatus }) =>
      navStatus._tag !== "Idle" &&
      URL.parse(navStatus.url)?.href === URL.parse(url)?.href &&
      surfaces.some(({ id }) => id === `browser:${tabId}`),
  )?.tabId;
};

/** Opens what agents show in the panel beside `threadRef`'s chat, or its parent's for a side chat. */
export function useBesideChatActions() {
  const openPreview = useAtomCommand(previewEnvironment.open, { reportFailure: false });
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
   * Loads a show's page in its browser tab. A page the user brought back or worked in keeps its
   * own tab, so another page opens next to it. A frame in the app cannot stand in for it: without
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
    const readPanel = () =>
      selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, host);
    const panel = readPanel();
    if (by === "agent" && panel.dismissedShowIds?.includes(show.id)) return true;
    const reveal = (tabId: string) => {
      panels.showBrowserTab(host, show.id, { tabId, url }, by);
      if (readPanel().activeSurfaceId !== `browser:${tabId}`) return;
      setActivePreviewTab(host, tabId);
      const item = show.items.find((entry) => entry.kind === "web" && entry.url === url);
      if (item) markShownOnScreen(host.environmentId, window, isShownPage(host, show.id, item.id));
    };
    const openTab = () => {
      const { showBrowserTabs, surfaces } = readPanel();
      const tab = showBrowserTabs?.[show.id];
      return surfaces.some(({ id }) => id === `browser:${tab?.tabId}`) ? tab : undefined;
    };
    /** Shows a tab and closes the one it replaces, unless the user made that one their own. */
    const replaceWith = (tabId: string) => {
      const replaced = openTab();
      // Before the new page takes the show's place, and with it the mark that the user kept this one.
      const kept =
        replaced !== undefined && isShowTabKept(readPanel().showBrowserTabs, replaced.tabId);
      reveal(tabId);
      if (replaced !== undefined && replaced.tabId !== tabId && !kept)
        void closeShowPage(host, replaced.tabId);
    };
    const shown = openTab();
    const pageUrl = reachableUrl(host, url);
    // Going back and forth between pages that both stay must not open a tab each time.
    const sameTabId =
      shown?.url === url ? shown.tabId : by === "user" ? openTabAt(host, pageUrl) : undefined;
    if (sameTabId !== undefined) {
      replaceWith(sameTabId);
      return true;
    }

    // In the background, so opening the tab does not count as the user's choice or take the focus.
    const result = await openUrlInPreview({
      threadRef: host,
      url: pageUrl,
      openPreview,
      background: true,
    });
    if (result._tag === "Failure") return false;
    // Reads the panel again: the user can have worked in the old page while the new one opened.
    replaceWith(result.value.tabId);
    return true;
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

  return { open, openPage, openAddress, readVersions };
}
