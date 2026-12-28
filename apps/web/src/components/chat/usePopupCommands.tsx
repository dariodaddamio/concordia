import { parseScopedThreadKey } from "@concordia/client-runtime/environment";
import type { EnvironmentId, ServerProvider } from "@concordia/contracts";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { msg, useMessages } from "gt-react";
import { lazy, Suspense, useRef, useState } from "react";

import { dispatchCommandPalette } from "../../commandPaletteStore";
import type { ComposerHandleRef } from "../../composerHandleContext";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { revealThreadPopout } from "../../threadPopoutStore";
import { openFeedback } from "../feedback/feedbackOpener";
import { isAppModalPage, mainAppReturnHref } from "../sidebar/mainAppLocation";
import { openUsagePopup } from "../usage/usagePopupStore";
import type { CommandPopupProps, SendToAgent } from "./CommandPopup";
import { POPUP_COMMANDS, type PopupCommand } from "./popupCommands";

const LazyCommandPopup = lazy(() =>
  import("./CommandPopup").then((module) => ({ default: module.CommandPopup })),
);

/** Opens the window, picker or settings page of a bare slash command in the chat's own window. */
export function usePopupCommands(input: {
  readonly environmentId: EnvironmentId;
  readonly threadKey: string;
  readonly composerRef: ComposerHandleRef;
  readonly questionOpen: boolean;
  /** Undefined while the chosen agent reports no limits. */
  readonly openUsageLimits: (() => boolean) | undefined;
}) {
  const { environmentId, threadKey, composerRef, questionOpen, openUsageLimits } = input;
  const m = useMessages();
  const navigate = useNavigate();
  const router = useRouter();
  const view = useOwnerWindow();
  const [popup, setPopup] = useState<{
    readonly opening: number;
    readonly threadKey: string;
    readonly command: PopupCommand;
    readonly unavailable: string | null;
  } | null>(null);
  if (popup !== null && popup.threadKey !== threadKey) setPopup(null);
  // A closing window stays until its animation ends, so the same command again needs a new one.
  const lastOpening = useRef(0);

  // Settings and chat search live in the main window, which comes forward for a chat in its own
  // window. Closing them without going anywhere else hands the focus back.
  const inPopout = view !== window;
  const stopWaiting = useRef<(() => void) | null>(null);
  const returnToPopout = () => {
    const threadRef = parseScopedThreadKey(threadKey);
    if (threadRef === null || !revealThreadPopout(threadRef)) return;
    composerRef.current?.focusAtEnd();
  };
  const returnAfterSettings = () => {
    stopWaiting.current?.();
    const home = mainAppReturnHref(router);
    const stop = router.subscribe("onResolved", () => {
      if (isAppModalPage(router.state.location.pathname)) return;
      stopWaiting.current?.();
      if (mainAppReturnHref(router) === home) returnToPopout();
    });
    stopWaiting.current = () => {
      stop();
      stopWaiting.current = null;
    };
  };

  const openPopupCommand = useStableCallback((command: PopupCommand) => {
    const { surface } = POPUP_COMMANDS[command];
    const openDialog = (unavailable: string | null) =>
      setPopup({ opening: ++lastOpening.current, threadKey, command, unavailable });
    switch (surface.kind) {
      case "dialog":
        return openDialog(null);
      case "usage": {
        // The pop-up hangs on the chat's header, which a side chat does not have.
        const threadRef = parseScopedThreadKey(threadKey);
        if (threadRef !== null && openUsagePopup(threadRef)) return;
        if (openUsageLimits?.() !== true) {
          openDialog(m(msg("This agent has not reported how much of your plan is left.")));
        }
        return;
      }
      case "control":
        if (composerRef.current?.openPicker(surface.control) !== true) {
          openDialog(
            questionOpen
              ? m(
                  msg(
                    "A small screen hides this control while a question is open. Answer or dismiss the question first.",
                  ),
                )
              : m(
                  msg(
                    "This control is not available right now. Check in Settings that the agent is on and signed in.",
                  ),
                ),
          );
        }
        return;
      case "settings":
        if (inPopout) returnAfterSettings();
        return void navigate({
          to: surface.to,
          ...("hash" in surface ? { hash: surface.hash } : {}),
          // These two pages show one machine, so they open on this chat's.
          ...(surface.to === "/settings/diagnostics" || surface.to === "/settings/accounts"
            ? { search: { machine: environmentId } }
            : {}),
        });
      case "feedback":
        return void openFeedback();
      case "chatSearch":
        dispatchCommandPalette(
          { _tag: "OpenSearch", query: "", chatsFirst: true },
          inPopout ? returnToPopout : undefined,
        );
        if (inPopout) void window.desktopBridge?.revealWindow();
        return;
    }
  });
  const closePopup = useStableCallback(() => setPopup(null));
  return { popup, openPopupCommand, closePopup };
}

/** Draws the open command window. It belongs to the chat, so it opens in that chat's window. */
export function CommandPopupHost(
  props: Omit<CommandPopupProps, "command" | "unavailable" | "sendToAgent"> & {
    readonly popup: NonNullable<ReturnType<typeof usePopupCommands>["popup"]>;
    /** The commands the agent itself has. */
    readonly agentCommands: ServerProvider["slashCommands"];
    readonly sendBlockedReason: string | null;
    /** Checks again that the chat it came from can take it. */
    readonly onSendCommand: (command: PopupCommand, fromThreadKey: string) => void;
  },
) {
  const { popup, agentCommands, sendBlockedReason, onSendCommand, ...rest } = props;
  const { command, unavailable } = popup;
  const sendToAgent: SendToAgent = !agentCommands.some(({ name }) => name === command)
    ? { kind: "unsupported" }
    : sendBlockedReason !== null
      ? { kind: "blocked", reason: sendBlockedReason }
      : { kind: "ready", send: () => onSendCommand(command, popup.threadKey) };
  return (
    <Suspense fallback={null}>
      <LazyCommandPopup
        key={popup.opening}
        {...rest}
        command={command}
        unavailable={unavailable}
        sendToAgent={sendToAgent}
      />
    </Suspense>
  );
}
