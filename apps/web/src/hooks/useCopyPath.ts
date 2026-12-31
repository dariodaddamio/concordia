import { thrownErrorMessage } from "@concordia/client-runtime/errors";
import { useGT, useMessages } from "gt-react";
import type { KeyboardEvent, MouseEvent } from "react";

import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { contextMenuSourceOf, openContextMenuFromKeyboard } from "../contextMenuSource";
import { FILE_PATH_CLIPBOARD_TARGET } from "../filePathClipboard";
import { readLocalApi } from "../localApi";
import { useCopyToClipboard } from "./useCopyToClipboard";

/** Copies a file path and says so when it fails. */
export function useCopyPath() {
  const gt = useGT();
  const m = useMessages();
  const { copyToClipboard, isCopied } = useCopyToClipboard<void>({
    target: FILE_PATH_CLIPBOARD_TARGET,
    // Not anchored to the control: its tooltip can close while the message is still up.
    onError: (error) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: thrownErrorMessage(error, m) ?? gt`Failed to copy path`,
        }),
      );
    },
  });
  return {
    copyPath: (path: string | Promise<string>) => copyToClipboard(path),
    isCopied,
  };
}

/** The context menu of what names a file: how touch and the keyboard reach what its tooltip offers. */
export function useCopyPathMenu(
  resolvePath: () => string | Promise<string>,
  /** Another action of its tooltip. */
  more?: { readonly label: string; readonly onPick: () => void },
) {
  const gt = useGT();
  const { copyPath } = useCopyPath();
  return {
    onContextMenu: (event: MouseEvent<HTMLElement>) => {
      event.preventDefault();
      event.stopPropagation();
      const bounds = event.currentTarget.getBoundingClientRect();
      const position =
        event.clientX === 0 && event.clientY === 0
          ? { x: bounds.left, y: bounds.bottom }
          : { x: event.clientX, y: event.clientY };
      void readLocalApi()
        ?.contextMenu.show(
          [
            { id: "copy-path", label: gt`Copy path`, icon: "copy" },
            ...(more ? [{ id: "more", label: more.label } as const] : []),
          ],
          position,
          contextMenuSourceOf(event),
        )
        .then((picked) => {
          if (picked === "copy-path") copyPath(resolvePath());
          else if (picked === "more") more?.onPick();
        });
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => openContextMenuFromKeyboard(event),
  };
}
