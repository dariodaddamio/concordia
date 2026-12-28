import { thrownErrorMessage } from "@concordia/client-runtime/errors";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@concordia/client-runtime/state/runtime";
import type {
  EnvironmentId,
  ProviderHookOwner,
  ProviderHook,
  ProviderInstanceId,
  ProviderRulesReport,
} from "@concordia/contracts";
import { useGT, useMessages } from "gt-react";
import { useEffect, useEffectEvent, useState } from "react";

import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";

export interface AccountRules {
  readonly report: ProviderRulesReport | null;
  readonly error: string | null;
  /** What the last acceptance came to, when it was not simply accepted. */
  readonly notice: "changed" | "unconfirmed" | null;
}
const UNREAD: AccountRules = { report: null, error: null, notice: null };
const QUIET = { reportFailure: false, reportDefect: false };

/** The rules of one or more accounts, read when the review opens and again after every step. */
export function useRulesReview(
  environmentId: EnvironmentId,
  instanceIds: ReadonlyArray<ProviderInstanceId>,
) {
  const gt = useGT();
  const m = useMessages();
  const readRules = useAtomCommand(serverEnvironment.readProviderRules, QUIET);
  const installRules = useAtomCommand(serverEnvironment.installProviderRules, QUIET);
  const trustRules = useAtomCommand(serverEnvironment.trustProviderRules, QUIET);
  const [accounts, setAccounts] = useState<ReadonlyMap<ProviderInstanceId, AccountRules>>(
    new Map(),
  );
  const [busy, setBusy] = useState<"reading" | "installing" | "trusting" | null>("reading");

  /** Counts the answers to an acceptance, so each one is read from its top. */
  const [round, setRound] = useState(0);

  const update = (instanceId: ProviderInstanceId, patch: Partial<AccountRules>) =>
    setAccounts((current) =>
      new Map(current).set(instanceId, { ...(current.get(instanceId) ?? UNREAD), ...patch }),
    );
  const settle = <A>(
    instanceId: ProviderInstanceId,
    result: AtomCommandResult<A, unknown>,
    onSuccess: (value: A) => Partial<AccountRules>,
  ) => {
    if (result._tag === "Success") {
      update(instanceId, { error: null, notice: null, ...onSuccess(result.value) });
      return;
    }
    if (isAtomCommandInterrupted(result)) return;
    const failure = squashAtomCommandFailure(result);
    update(instanceId, {
      error:
        failure instanceof Error
          ? (thrownErrorMessage(failure, m) ?? failure.message)
          : gt`The rules could not be checked. Try again.`,
    });
  };

  const requestAll = () =>
    Promise.all(
      instanceIds.map(async (instanceId) => ({
        instanceId,
        result: await readRules({ environmentId, input: { instanceId } }),
      })),
    );
  const showAll = (answers: Awaited<ReturnType<typeof requestAll>>) => {
    for (const { instanceId, result } of answers) {
      settle(instanceId, result, (report) => ({ report }));
    }
    setBusy(null);
  };
  const read = async () => {
    setBusy("reading");
    showAll(await requestAll());
  };
  const requestOnOpen = useEffectEvent(requestAll);
  const showOnOpen = useEffectEvent(showAll);
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- asks the device for the hooks as they are when the review opens; its answer is not derived from anything here
  useEffect(() => {
    void requestOnOpen().then((answers) => showOnOpen(answers));
  }, []);

  const install = async (instanceId: ProviderInstanceId) => {
    setBusy("installing");
    const result = await installRules({ environmentId, input: { instanceId } });
    settle(instanceId, result, (report) => ({ report }));
    setBusy(null);
  };

  /** Accepts, for each account, exactly the hooks its report showed. */
  const trust = async (
    owner: ProviderHookOwner,
    shown: ReadonlyArray<{
      readonly instanceId: ProviderInstanceId;
      readonly hooks: ReadonlyArray<ProviderHook>;
    }>,
  ) => {
    setBusy("trusting");
    for (const { instanceId, hooks } of shown) {
      const [first, ...rest] = hooks.map(({ id, hash }) => ({ id, hash }));
      if (first === undefined) continue;
      const result = await trustRules({
        environmentId,
        input: { instanceId, owner, hooks: [first, ...rest] },
      });
      settle(instanceId, result, ({ outcome, report }) => ({
        report,
        notice: outcome === "trusted" ? null : outcome,
      }));
    }
    setRound((current) => current + 1);
    setBusy(null);
  };

  return { accounts, busy, round, read, install, trust };
}
