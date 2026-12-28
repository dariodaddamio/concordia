import { thrownErrorMessage } from "@concordia/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@concordia/client-runtime/state/runtime";
import {
  AuthProvidersManageScope,
  type EnvironmentId,
  type ProviderAccountFolder,
  type ProviderDriverKind,
  type ProviderInstanceConfig,
  type ProviderInstanceId,
} from "@concordia/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useGT, useMessages } from "gt-react";
import { useRef, useState } from "react";

import { usePersistEnvironmentProviderInstanceMutation } from "../../hooks/useSettings";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { configText } from "./accountSetup.logic";
import { providerClients } from "./providerDriverMeta";
import { readProviderAuthCallbackMode } from "./providerSignInRouting";
import { useCancelableSignIn } from "./useProviderAuthFlow";

export interface AccountSetup {
  readonly driver: ProviderDriverKind;
  /** The CLI the new account runs, taken from the account whose card was used. */
  readonly binaryPath: string;
  readonly folder: ProviderAccountFolder | null;
  /** Set once the account is saved; the dialog then follows its sign-in. */
  readonly instanceId: ProviderInstanceId | null;
  /** The sign-in that was started for it. */
  readonly flowId: string | null;
  readonly error: string | null;
  readonly canRetry: boolean;
  /** The dialog was closed during the start, and stays until that sign-in is cancelled. */
  readonly cancelling?: boolean;
}

/**
 * Adds a Claude or Codex account in one go: a folder of its own, a saved account, then the
 * provider's own sign-in. A step that fails can be retried without repeating the ones before it.
 */
export function useAddAccount(
  environmentId: EnvironmentId,
  onSaved: (instanceId: ProviderInstanceId) => void,
) {
  const gt = useGT();
  const m = useMessages();
  const quiet = { reportFailure: false, reportDefect: false };
  const createFolder = useAtomCommand(serverEnvironment.createProviderAccountFolder, quiet);
  const startAuth = useAtomCommand(serverEnvironment.startProviderAuth, quiet);
  const signIn = useCancelableSignIn(environmentId);
  const persistProviderInstance = usePersistEnvironmentProviderInstanceMutation(environmentId);
  // Older servers cannot make the folder, and would ignore a request not to share one.
  const supported = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities.providerAccountFolders === true,
  );
  const [setup, setSetup] = useState<AccountSetup | null>(null);
  // Closing the dialog ends the run that belongs to it.
  const runRef = useRef(0);
  // The account whose sign-in was asked for but not answered yet.
  const startingRef = useRef<ProviderInstanceId | null>(null);

  const messageOf = (result: AtomCommandResult<unknown, unknown>) => {
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return null;
    const failure = squashAtomCommandFailure(result);
    return failure instanceof Error ? (thrownErrorMessage(failure, m) ?? failure.message) : null;
  };

  async function run(from: AccountSetup) {
    const id = ++runRef.current;
    const isCurrent = () => runRef.current === id;
    let current: AccountSetup = { ...from, error: null };
    const show = (patch: Partial<AccountSetup>) => {
      if (!isCurrent()) return;
      current = { ...current, ...patch };
      setSetup(current);
    };
    show({});
    if (!supported) {
      show({
        error: gt`This device runs an older version of Concordia. Update it to add accounts.`,
        canRetry: false,
      });
      return;
    }
    if (!readEnvironmentScope(environmentId, AuthProvidersManageScope)) return;

    if (current.folder === null) {
      const created = await createFolder({ environmentId, input: { driver: current.driver } });
      if (!isCurrent()) return;
      if (created._tag !== "Success") {
        show({ error: messageOf(created) ?? gt`Could not create a folder for the new account.` });
        return;
      }
      show({ folder: created.value });
    }
    const { homePath, instanceId } = current.folder!;

    if (current.instanceId === null) {
      const label = providerClients.get(current.driver)?.label ?? String(current.driver);
      const instance: ProviderInstanceConfig = {
        driver: current.driver,
        enabled: true,
        accountSetup: "open",
        displayName: gt`New ${{ provider: label }} account`,
        config: {
          ...(current.driver === "codex" ? { setupMode: "existing" } : {}),
          ...(current.binaryPath ? { binaryPath: current.binaryPath } : {}),
          homePath,
        },
      };
      const saved = await persistProviderInstance({ operation: "create", instanceId, instance });
      if (saved._tag !== "Success") {
        show({ error: messageOf(saved) ?? gt`Could not save the new account.` });
        return;
      }
      onSaved(instanceId);
    }
    if (!isCurrent()) return;
    startingRef.current = instanceId;
    const started = await signIn.track(
      startAuth({
        environmentId,
        input: {
          instanceId,
          exclusive: true,
          callbackMode: readProviderAuthCallbackMode(environmentId),
        },
      }),
    );
    if (startingRef.current === instanceId) startingRef.current = null;
    show({
      instanceId,
      flowId: started._tag === "Success" ? started.value.flowId : null,
      error:
        started._tag === "Success"
          ? null
          : (messageOf(started) ?? gt`Provider sign-in failed. Try again.`),
    });
  }

  return {
    setup,
    add: (driver: ProviderDriverKind, source: ProviderInstanceConfig) =>
      void run({
        driver,
        binaryPath: configText(source.config, "binaryPath"),
        folder: null,
        instanceId: null,
        flowId: null,
        error: null,
        canRetry: true,
      }),
    /** Reopens an account that was saved but not finished. */
    resume: (driver: ProviderDriverKind, instanceId: ProviderInstanceId) => {
      runRef.current += 1;
      setSetup({
        driver,
        binaryPath: "",
        folder: null,
        instanceId,
        flowId: null,
        error: null,
        canRetry: true,
      });
    },
    retry: () => {
      if (setup) void run(setup);
    },
    clearError: () => setSetup((current) => current && { ...current, error: null }),
    close: async () => {
      if (setup?.cancelling) return;
      const id = ++runRef.current;
      const instanceId = startingRef.current;
      if (instanceId !== null) {
        setSetup((current) => current && { ...current, cancelling: true });
        const cancelled = await signIn.cancel(instanceId, null);
        if (runRef.current !== id) return;
        if (!cancelled) {
          setSetup(
            (current) =>
              current && {
                ...current,
                instanceId,
                cancelling: false,
                error: gt`Could not cancel the sign-in. Try again. If you close this window, it ends by itself after 5 minutes.`,
              },
          );
          return;
        }
      }
      setSetup(null);
    },
  };
}
