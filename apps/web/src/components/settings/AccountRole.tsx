import { useAtomValue } from "@effect/atom-react";
import {
  type EnvironmentId,
  type ProviderInstanceId,
  resolveProjectProviderInstanceEnabled,
  type ServerProvider,
} from "@concordia/contracts";
import { accountRole, accountRules } from "@concordia/shared/accountRoles";
import { useGT, useMessages } from "gt-react";

import {
  ACCOUNT_ROLE_CHOICES,
  ACCOUNT_ROLE_COPY,
  type AccountRoleChoice,
} from "../../accountRoleCopy";
import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { serverEnvironment } from "../../state/server";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { withAccountRole } from "./accountSwitch.logic";
import { SettingsRow } from "./settingsLayout";

/** Whether the server enforces roles; one that does not would drop the choice. */
export const useSupportsAccountRoles = (environmentId: EnvironmentId): boolean =>
  useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities.accountRoles === true,
  );

export function AccountRoleSelect({
  value,
  disabled,
  onValueChange,
}: {
  readonly value: AccountRoleChoice;
  readonly disabled: boolean;
  readonly onValueChange: (role: AccountRoleChoice) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  return (
    <Select
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        if (next !== null) onValueChange(next);
      }}
    >
      <SelectTrigger size="sm" className="w-full sm:w-40" aria-label={gt`Role of this account`}>
        <SelectValue>{m(ACCOUNT_ROLE_COPY[value].name)}</SelectValue>
      </SelectTrigger>
      <SelectPopup>
        {ACCOUNT_ROLE_CHOICES.map((choice) => (
          <SelectItem key={choice} value={choice}>
            {m(ACCOUNT_ROLE_COPY[choice].name)}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

/** The role of a saved account, with what it can and can't do. */
export function AccountRoleRow({
  environmentId,
  instanceId,
  providers,
  readOnly,
}: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly readOnly: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const settings = useEnvironmentSettings(environmentId);
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const supported = useSupportsAccountRoles(environmentId);
  if (!supported) return null;
  const role = accountRole(settings, instanceId) ?? "none";
  const startsNoChat =
    !accountRules(settings, instanceId).startsChats &&
    !providers.some(
      (provider) =>
        accountRules(settings, provider.instanceId).startsChats &&
        resolveProjectProviderInstanceEnabled(settings, null, provider.instanceId),
    );
  return (
    <SettingsRow
      title={gt({ context: "what an account is for" })`Role`}
      settingKeys={["accountRoles"]}
      description={
        <>
          {m(ACCOUNT_ROLE_COPY[role].line)}
          {startsNoChat ? (
            <span className="block text-warning-foreground">
              {gt`No account is left for new chats. Give one the role Lead or no role.`}
            </span>
          ) : null}
        </>
      }
      control={
        <AccountRoleSelect
          value={role}
          disabled={readOnly}
          onValueChange={(next) =>
            updateSettings({ accountRoles: withAccountRole(settings, instanceId, next) })
          }
        />
      }
    />
  );
}
