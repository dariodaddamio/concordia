import type { BesideChatItem, BesideChatShow, ScopedThreadRef } from "@concordia/contracts";
import { isBesideChatFile } from "@concordia/shared/besideChat";
import { useEffect } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { subscribeDocumentActivity } from "~/lib/documentActivity";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { isShownPage, markShownOnScreen } from "~/state/finishedWork";
import { environmentThreadShells } from "~/state/threads";

/** How much of a thing has to be in view; one taller than the window counts once it fills half. */
const isInView = ({ intersectionRatio, intersectionRect, rootBounds }: IntersectionObserverEntry) =>
  intersectionRatio >= 0.5 ||
  (rootBounds !== null && intersectionRect.height >= rootBounds.height / 2);

/**
 * Marks items as seen while they are really in front of the user. In a grid each item is watched
 * by itself; else `items` fill `root`.
 */
export function useSeenOnScreen({
  threadRef,
  show,
  root,
  items,
  grid,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly show: BesideChatShow;
  readonly root: HTMLElement | null;
  readonly items: ReadonlyArray<BesideChatItem>;
  readonly grid: boolean;
}) {
  const view = useOwnerWindow();
  const { environmentId } = threadRef;
  const itemsKey = items
    .map((item) => (isBesideChatFile(item) ? item.attachmentId : item.id))
    .join("\n");
  const mark = useStableCallback((inView: ReadonlySet<Element>) => {
    // The frame of a file that still loads, or could not be loaded, shows nothing of it.
    if (!grid && root?.querySelector("[data-file-not-shown]") != null) return;
    const seen = grid
      ? items.filter((item) =>
          [...inView].some((element) => element.getAttribute("data-beside-item") === item.id),
        )
      : inView.size > 0
        ? items
        : [];
    if (seen.length === 0) return;
    const files = new Set(
      seen.flatMap((item) => (isBesideChatFile(item) ? [item.attachmentId] : [])),
    );
    const pages = seen
      .filter((item) => item.kind === "web")
      .map((item) => isShownPage(threadRef, show.id, item.id));
    markShownOnScreen(
      environmentId,
      view,
      (item, owner) =>
        (item.attachmentId !== undefined && files.has(item.attachmentId)) ||
        pages.some((matches) => matches(item, owner)),
    );
  });
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- follows what is in view, the window's focus, and shell rows that name a show after it opened
  useEffect(() => {
    if (root === null || itemsKey === "") return;
    const inView = new Set<Element>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (isInView(entry)) inView.add(entry.target);
          else inView.delete(entry.target);
        }
        mark(inView);
      },
      { threshold: [0, 0.25, 0.5, 0.75] },
    );
    for (const element of grid ? root.querySelectorAll("[data-beside-item]") : [root]) {
      observer.observe(element);
    }
    const loaded = new MutationObserver(() => mark(inView));
    loaded.observe(root, { childList: true, subtree: true });
    const stopActivity = subscribeDocumentActivity(() => mark(inView), view);
    const stopShells = appAtomRegistry.subscribe(
      environmentThreadShells.quietThreadShellsAtom,
      () => mark(inView),
    );
    return () => {
      observer.disconnect();
      loaded.disconnect();
      stopActivity();
      stopShells();
    };
  }, [root, itemsKey, grid, view, mark]);
}
