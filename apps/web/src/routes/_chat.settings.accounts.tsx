import { createFileRoute } from "@tanstack/react-router";
import { EnvironmentId, ProviderInstanceId } from "@concordia/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { AccountsSettingsPanel } from "../components/settings/AccountsSettingsPanel";

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeProviderInstanceId = Schema.decodeUnknownOption(ProviderInstanceId);

function SettingsAccountsRoute() {
  const { instanceId } = Route.useSearch();
  return <AccountsSettingsPanel instanceId={instanceId} />;
}

export const Route = createFileRoute("/_chat/settings/accounts")({
  validateSearch: (
    raw: Record<string, unknown>,
  ): { environmentId?: EnvironmentId; instanceId?: ProviderInstanceId | undefined } => {
    const environmentId = Option.getOrUndefined(decodeEnvironmentId(raw.environmentId));
    return {
      ...(environmentId ? { environmentId } : {}),
      // An explicit undefined stops an invalid raw id from surviving the router's search merge.
      instanceId: Option.getOrUndefined(decodeProviderInstanceId(raw.instanceId)),
    };
  },
  component: SettingsAccountsRoute,
});
