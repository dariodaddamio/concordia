import { thrownErrorMessage } from "@concordia/client-runtime/errors";
import type { EnvironmentId } from "@concordia/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { useEffect, useState } from "react";

import { askBeforeLocalRestart, useRestartGuard } from "../../restartGuard";
import {
  type DesktopNetworkAccessSnapshot,
  desktopTailscaleSetupAtom,
  recheckDesktopNetworkAccess,
  refreshDesktopNetworkAccessState,
} from "../../state/desktopNetworkAccess";
import { type EnvironmentQueryView, useEnvironmentQuery } from "../../state/query";
import { useEnvironmentSessionState } from "../../state/session";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { phoneSetupOwner, phoneSetupScreen, type PhoneSetupChoice } from "./phoneConnect.logic";
import {
  type PhoneRoute,
  resumePhoneConnectAfterStart,
  startPhoneSetup,
  usePhoneConnectButtonStore,
  usePhoneSetupStore,
} from "./phoneConnectStore";
import { PhoneSetupElsewhereView, PhoneSetupLoadingView, PhoneSetupView } from "./PhoneSetupView";

const DEFAULT_TAILSCALE_SERVE_PORT = 8443;
/** Tailscale makes the certificate on first use, and the server retries a failed setup every 30 s. */
const ADDRESS_WAIT_MS = 2_000;
const ADDRESS_WAITS = 20;

/** The popover's content while no phone can reach this server, fed by the app. */
export function PhoneSetup({
  environmentId,
  managedDenial,
  desktop,
  onLeave,
}: {
  readonly environmentId: EnvironmentId;
  readonly managedDenial: string | undefined;
  /** Null where this client cannot change how the server is reached. */
  readonly desktop: EnvironmentQueryView<DesktopNetworkAccessSnapshot> | null;
  readonly onLeave: () => void;
}) {
  const navigate = useNavigate();
  const session = useEnvironmentSessionState(environmentId);
  const openSettings = (row: "network-access" | "tailscale-https") => {
    onLeave();
    void navigate({ to: "/settings/computers", hash: row, hashScrollIntoView: false });
  };
  if (desktop !== null && managedDenial === undefined) {
    return <DesktopPhoneSetup desktop={desktop} onLeave={onLeave} onOpenSettings={openSettings} />;
  }
  return (
    <PhoneSetupElsewhereView
      owner={phoneSetupOwner({
        managedDenial,
        isDesktopApp: window.desktopBridge !== undefined,
        authPolicy: session.data?.auth.policy ?? null,
      })}
      managedDenial={managedDenial}
      onCheckAgain={() => {
        // The server reports its addresses when a page connects, so the page has to start again.
        resumePhoneConnectAfterStart();
        window.location.reload();
      }}
      onOpenSettings={() => openSettings("network-access")}
    />
  );
}

function DesktopPhoneSetup({
  desktop,
  onLeave,
  onOpenSettings,
}: {
  readonly desktop: EnvironmentQueryView<DesktopNetworkAccessSnapshot>;
  readonly onLeave: () => void;
  readonly onOpenSettings: (row: "tailscale-https") => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const tailscale = useEnvironmentQuery(desktopTailscaleSetupAtom, m);
  const { resumed, step, failure } = usePhoneSetupStore();
  const guardIsOpen = useRestartGuard().status !== "idle";
  const [choice, setChoice] = useState<PhoneSetupChoice>("start");
  const [checking, setChecking] = useState(false);
  const [checkedScreen, setCheckedScreen] = useState<string | null>(null);
  const [waitsLeft, setWaitsLeft] = useState(ADDRESS_WAITS);

  const exposure = desktop.data?.serverExposureState ?? null;
  const screen =
    tailscale.data === null || exposure === null
      ? null
      : phoneSetupScreen({
          tailscale: tailscale.data,
          serveEnabled: exposure.tailscaleServeEnabled,
          choice,
        });

  const waiting = resumed && screen === "tailscale-no-answer" && waitsLeft > 0;
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- after the restart, looks a few times whether Tailscale's address answers yet
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => {
      refreshDesktopNetworkAccessState();
      setWaitsLeft(waitsLeft - 1);
    }, ADDRESS_WAIT_MS);
    return () => clearTimeout(timer);
  }, [waiting, waitsLeft]);

  // The question about running chats is a dialog, which this popover would cover.
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- makes room for the restart question, which opens outside this tree
  useEffect(() => {
    if (step === "asking" && guardIsOpen) onLeave();
  });

  const failureTitle = (route: PhoneRoute) =>
    route === "network"
      ? gt`Could not update network access`
      : gt`Could not set up Tailscale HTTPS`;
  const failureDetail = (error: unknown) =>
    error instanceof Error ? (thrownErrorMessage(error, m) ?? error.message) : null;

  const setUp = async (route: PhoneRoute) => {
    const bridge = window.desktopBridge;
    if (bridge === undefined) return;
    const outcome = await startPhoneSetup({
      route,
      ask: askBeforeLocalRestart,
      apply: () =>
        route === "network"
          ? bridge.setServerExposureMode("network-accessible")
          : bridge.setTailscaleServeEnabled({
              enabled: true,
              port: exposure?.tailscaleServePort ?? DEFAULT_TAILSCALE_SERVE_PORT,
            }),
    });
    // An open popover shows the failure itself.
    if (outcome !== "failed" || usePhoneConnectButtonStore.getState().openId !== null) return;
    const description = failureDetail(usePhoneSetupStore.getState().failure?.error);
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: failureTitle(route),
        ...(description === null ? {} : { description }),
      }),
    );
  };

  const checkAgain = async () => {
    setChecking(true);
    setCheckedScreen(null);
    try {
      await recheckDesktopNetworkAccess();
    } catch {
      // The reloaded state says what Tailscale answers now.
    }
    setChecking(false);
    setCheckedScreen(screen);
  };

  if (desktop.data === null) {
    return <PhoneSetupLoadingView error={desktop.error} onRetry={desktop.refresh} />;
  }
  if (screen === null) return <PhoneSetupLoadingView error={null} onRetry={desktop.refresh} />;
  const busy = checking || desktop.isPending || tailscale.isPending;
  return (
    <PhoneSetupView
      screen={screen}
      canLookForTailscale={tailscale.data !== "unchecked"}
      step={step}
      waiting={waiting}
      checking={busy}
      unchanged={!busy && checkedScreen === screen}
      failure={
        failure && { title: failureTitle(failure.route), detail: failureDetail(failure.error) }
      }
      onChoose={setChoice}
      onSetUp={(route) => void setUp(route)}
      onCheckAgain={() => void checkAgain()}
      onOpenSettings={() => onOpenSettings("tailscale-https")}
    />
  );
}
