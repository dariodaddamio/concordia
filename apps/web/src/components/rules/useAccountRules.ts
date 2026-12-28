import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ProviderInstanceId, ProviderRulesState } from "@concordia/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";

import { serverEnvironment } from "../../state/server";
import { useEnvironmentQuerySelector } from "../../state/query";
import { awaitsTrust } from "./rules.logic";

const NO_INPUT = {};

function useRulesAtom(environmentId: EnvironmentId | null) {
  // A server from before rules has nothing to subscribe to.
  const supported = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities.providerRules === true,
  );
  return environmentId !== null && supported
    ? serverEnvironment.providerRules({ environmentId, input: NO_INPUT })
    : null;
}

/** Whether one account follows its rules; null while nobody can say. */
export function useAccountRules(
  environmentId: EnvironmentId | null,
  instanceId: ProviderInstanceId | null,
): ProviderRulesState | null {
  return useEnvironmentQuerySelector(
    useRulesAtom(environmentId),
    (result) =>
      Option.getOrNull(AsyncResult.value(result))?.accounts.find(
        (account) => account?.instanceId === instanceId,
      )?.state ?? null,
  );
}

/** The name of the program that holds one account's rules; empty while nobody can say. */
export function useAccountRulesProgram(
  environmentId: EnvironmentId | null,
  instanceId: ProviderInstanceId | null,
): string {
  return useEnvironmentQuerySelector(
    useRulesAtom(environmentId),
    (result) =>
      Option.getOrNull(AsyncResult.value(result))?.accounts.find(
        (account) => account?.instanceId === instanceId,
      )?.program ?? "",
  );
}

/** The ids of a device's accounts whose hooks wait for a person, joined so it compares by value. */
export function useAccountsAwaitingTrust(
  environmentId: EnvironmentId | null,
): ReadonlyArray<ProviderInstanceId> {
  const ids = useEnvironmentQuerySelector(useRulesAtom(environmentId), (result) =>
    (Option.getOrNull(AsyncResult.value(result))?.accounts ?? [])
      .flatMap((account) => (account && awaitsTrust(account.state) ? [account.instanceId] : []))
      .join("\n"),
  );
  return ids === "" ? [] : (ids.split("\n") as Array<ProviderInstanceId>);
}
