import { thrownErrorMessage } from "@concordia/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@concordia/client-runtime/state/runtime";
import type {
  EnvironmentId,
  ProviderAuthResponse,
  ProviderAuthState,
  ProviderInstanceId,
} from "@concordia/contracts";
import { msg, useGT, useMessages } from "gt-react";
import { useRef, useState } from "react";

import { isWebUrl } from "../../browser/webUrl";
import { writeTextToClipboard } from "../../hooks/useCopyToClipboard";
import { ensureLocalApi } from "../../localApi";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { readProviderAuthCallbackMode } from "./providerSignInRouting";

const QUIET = { reportFailure: false, reportDefect: false };

/** What became of a request to sign in: its flow, a refusal, or no answer at all. */
type StartedSignIn = { readonly flowId: string } | "refused" | "unknown";

type StartResult = AtomCommandResult<ProviderAuthState, unknown>;

const startedSignIn = (request: Promise<StartResult>): Promise<StartedSignIn> =>
  request.then(
    (result) => {
      if (result._tag === "Success")
        return result.value.flowId ? { flowId: result.value.flowId } : "refused";
      const failure = isAtomCommandInterrupted(result) ? null : squashAtomCommandFailure(result);
      return failure instanceof Error && "_tag" in failure && failure._tag === "ProviderSetupError"
        ? "refused"
        : "unknown";
    },
    () => "unknown" as const,
  );

// A restart signs out before it answers, which can take this long.
const CANCEL_TIMEOUT_MS = 40_000;

/**
 * Remembers the sign-in this client asked for, so it can be cancelled before its id arrives.
 * The cancel is sent as soon as there is an id, even once the caller stopped waiting.
 */
export function useCancelableSignIn(environmentId: EnvironmentId) {
  const cancelAuth = useAtomCommand(serverEnvironment.cancelProviderAuth, QUIET);
  const startedRef = useRef<Promise<StartedSignIn> | null>(null);
  return {
    track(request: Promise<StartResult>) {
      startedRef.current = startedSignIn(request);
      return request;
    },
    /** Resolves true once no sign-in of this client is left on the server. */
    cancel(instanceId: ProviderInstanceId, knownFlowId: string | null): Promise<boolean> {
      const send = async () => {
        const started = knownFlowId ? { flowId: knownFlowId } : await startedRef.current;
        if (started === null || started === "refused") return true;
        if (started === "unknown") return false;
        const result = await cancelAuth({
          environmentId,
          input: { instanceId, flowId: started.flowId },
        });
        return result._tag === "Success";
      };
      return Promise.race([
        send().catch(() => false),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(false), CANCEL_TIMEOUT_MS)),
      ]);
    },
  };
}

export const isProviderAuthActive = (auth: ProviderAuthState | null) =>
  auth?.phase === "starting" || auth?.phase === "waiting" || auth?.phase === "verifying";

/** One account's sign-in: its live state, and the commands that move it along. */
export function useProviderAuthFlow({
  environmentId,
  instanceId,
  readOnly,
  exclusive,
  startedFlowId = null,
}: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly readOnly: boolean;
  /** The server refuses to start where another account keeps its sign-in. */
  readonly exclusive: boolean;
  /** A sign-in the caller started itself, before this hook was mounted. */
  readonly startedFlowId?: string | null;
}) {
  const m = useMessages();
  const gt = useGT();
  const target = { environmentId, input: { instanceId } };
  const query = useEnvironmentQuery(serverEnvironment.providerAuthState(target), useMessages());
  const startAuth = useAtomCommand(serverEnvironment.startProviderAuth, QUIET);
  const respondAuth = useAtomCommand(serverEnvironment.respondProviderAuth, QUIET);
  const restartAuth = useAtomCommand(serverEnvironment.restartProviderAuth, QUIET);
  const completeAuth = useAtomCommand(serverEnvironment.completeProviderAuth, QUIET);
  const signIn = useCancelableSignIn(environmentId);
  const logoutAuth = useAtomCommand(serverEnvironment.logoutProviderAuth, QUIET);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelFailed, setCancelFailed] = useState(false);
  // Counts cancels: a command one of them cut short has no error of its own to show.
  const cancelsRef = useRef(0);
  const auth = query.data;
  // Set from the answer to a start until the live state, which can lag behind it, shows that flow.
  const [awaitedFlowId, setAwaitedFlowId] = useState(startedFlowId);
  if (awaitedFlowId !== null && auth?.flowId === awaitedFlowId) setAwaitedFlowId(null);
  const interaction = auth?.interaction;
  const url =
    interaction?.type === "browser" || interaction?.type === "deviceCode"
      ? interaction.url
      : auth?.authorizationUrl;

  async function run(command: () => Promise<AtomCommandResult<unknown, unknown>>) {
    if (pendingRef.current) return false;
    pendingRef.current = true;
    setPending(true);
    setError(null);
    setCancelFailed(false);
    const cancels = cancelsRef.current;
    const showError = (message: string) => {
      if (cancels === cancelsRef.current) setError(message);
    };
    let succeeded = false;
    try {
      const result = await command();
      if (result._tag === "Success") succeeded = true;
      else if (!isAtomCommandInterrupted(result)) {
        const failure = squashAtomCommandFailure(result);
        showError(
          failure instanceof Error
            ? (thrownErrorMessage(failure, m) ?? failure.message)
            : gt`Provider sign-in failed. Try again.`,
        );
      }
    } catch {
      showError(gt`Provider sign-in failed. Try again.`);
    }
    pendingRef.current = false;
    setPending(false);
    return succeeded;
  }

  const requestSignIn = (request: () => Promise<StartResult>) =>
    run(async () => {
      const result = await signIn.track(request());
      if (result._tag === "Success") setAwaitedFlowId(result.value.flowId);
      return result;
    });

  const startInput = (methodId?: string) => ({
    instanceId,
    callbackMode: readProviderAuthCallbackMode(environmentId),
    ...(methodId ? { methodId } : {}),
  });

  async function send(response: ProviderAuthResponse) {
    if (!auth?.flowId || !interaction) return false;
    return run(() =>
      respondAuth({
        environmentId,
        input: { instanceId, flowId: auth.flowId!, interactionId: interaction.id, response },
      }),
    );
  }

  async function openBrowser() {
    if (!url || readOnly) return;
    if (!isWebUrl(url)) {
      setError(gt`This sign-in link is not a web address, so it was not opened.`);
      return;
    }
    const requiresConsent = interaction?.type === "browser" && interaction.requiresConsent;
    // Reserve tabs before awaiting consent; browsers block later opens.
    const tab = requiresConsent && !window.desktopBridge ? window.open("", "_blank") : null;
    if (tab) tab.opener = null;
    try {
      if (requiresConsent && !(await send({ type: "browser", action: "accept" }))) {
        tab?.close();
        return;
      }
      if (tab) tab.location.href = url;
      else await ensureLocalApi().shell.openExternal(url);
      setError(null);
    } catch {
      tab?.close();
      setError(gt`Could not open the sign-in page. Copy the link and open it in your browser.`);
    }
  }

  function copyLink() {
    if (!url) return;
    // Copy during the click to retain clipboard activation; consent must still be
    // recorded before use.
    const copied = writeTextToClipboard(url, {
      target: "Provider sign-in link",
      unavailableMessage: msg("Clipboard API is unavailable while copying Provider sign-in link."),
      failureMessage: msg("Failed to copy Provider sign-in link to the clipboard."),
    });
    void (async () => {
      await copied;
      if (interaction?.type === "browser" && interaction.requiresConsent)
        await send({ type: "browser", action: "accept" });
    })().catch(() => setError(gt`Could not copy the sign-in link.`));
  }

  return {
    instanceId,
    auth,
    interaction,
    url,
    active: isProviderAuthActive(auth),
    pending,
    /** Started, but its live state has not arrived yet. */
    awaiting: awaitedFlowId !== null,
    cancelling,
    cancelError: cancelFailed
      ? gt`Could not cancel the sign-in. Try again. If you close this window, it ends by itself after 5 minutes.`
      : null,
    error,
    setError,
    queryError: query.error,
    start: (methodId?: string) =>
      requestSignIn(() =>
        startAuth({
          environmentId,
          input: { ...startInput(methodId), ...(exclusive ? { exclusive } : {}) },
        }),
      ),
    /**
     * For an account that is still being added: the server signs out first, so a cancelled second
     * try does not leave the first account signed in.
     */
    restart: (methodId?: string) =>
      requestSignIn(() => restartAuth({ environmentId, input: startInput(methodId) })),
    /** Works while a start or another command is under way. False when it did not go through. */
    cancel: async () => {
      if (cancelling) return false;
      cancelsRef.current += 1;
      setCancelling(true);
      setCancelFailed(false);
      setError(null);
      const cancelled = await signIn.cancel(
        instanceId,
        isProviderAuthActive(auth) ? (auth?.flowId ?? null) : awaitedFlowId,
      );
      setCancelling(false);
      setCancelFailed(!cancelled);
      return cancelled;
    },
    logout: () => run(() => logoutAuth(target)),
    complete: async (callbackUrl: string) => {
      const flowId = auth?.flowId;
      return flowId
        ? run(() => completeAuth({ environmentId, input: { instanceId, flowId, callbackUrl } }))
        : false;
    },
    send,
    openBrowser,
    copyLink,
  };
}

export type ProviderAuthFlow = ReturnType<typeof useProviderAuthFlow>;
