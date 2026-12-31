import type { EnvironmentId, ProviderInstanceId } from "@concordia/contracts";
import { useGT } from "gt-react";
import { Fragment } from "react";

import { useAtomValue } from "@effect/atom-react";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { useManagedPolicy } from "../../state/managedPolicy";
import { providersIgnoringCheckedAtAtom } from "../../state/server";
import {
  AutoResumeLimitedThreadsRow,
  BackgroundCompactionRow,
  CloudAgentMonitorSetting,
  CompactIdleThreadsRow,
  FreshSessionPercentRow,
  FreshSessionTokenLimitRow,
  FreshSessionWhenFullRow,
  McpGatewayRow,
  ProviderUpdateChecksRow,
  ShowUsageConsumedRow,
  SnoozeLimitedThreadsRow,
} from "./AccountSettingsRows";
import { AccountSwitchSection } from "./AccountSwitchSection";
import {
  ProviderCliUpdateRows,
  ProviderSettingsSections,
  useProviderSettingsAccess,
} from "./ProviderSettingsPanel";
import { SecretsSections } from "./SecretsSettings";
import { SettingsFold, SettingsMore } from "./SettingsFold";
import { SettingsGroup } from "./SettingsGroup";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingsPageContainer, SettingsSection } from "./settingsLayout";
import { TextGeneratorsSettings } from "./TextGeneratorsSettings";
import { ToolsSections } from "./ToolsSettingsPanel";
import { UsageProviderSettings } from "./UsageProviderSettings";
import { useHasSecretProvidersEnvironment } from "./useAvailableSettingsSearchItems";

export function AccountsSettingsPanel({
  instanceId,
}: {
  readonly instanceId?: ProviderInstanceId | undefined;
}) {
  const gt = useGT();
  const { environment, scope } = useSettingsScope();
  return (
    <SettingsPageContainer className="@container/providers gap-8">
      {environment === null ? (
        <>
          <p className="px-3 text-sm text-muted-foreground sm:px-4">
            {scope.kind === "environment"
              ? gt`Reconnect ${{ label: scope.label }} to set up its providers.`
              : gt`Connect an environment to set up its providers.`}
          </p>
          <SettingsGroup>
            <ShowUsageConsumedRow />
          </SettingsGroup>
        </>
      ) : (
        <Fragment key={environment.environmentId}>
          <ProviderSettingsSections
            environmentId={environment.environmentId}
            {...(instanceId ? { instanceId } : {})}
            projectIds={
              scope.kind === "project" || scope.kind === "checkout"
                ? scope.members
                    .filter((member) => member.environmentId === environment.environmentId)
                    .map((member) => member.id)
                : []
            }
            scoped
          />
          <LimitAndToolSections
            environmentId={environment.environmentId}
            environmentLabel={environment.label}
          />
        </Fragment>
      )}
    </SettingsPageContainer>
  );
}

function LimitAndToolSections({
  environmentId,
  environmentLabel,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
}) {
  const gt = useGT();
  const access = useProviderSettingsAccess(environmentId);
  const settings = useEnvironmentSettings(environmentId);
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(environmentId));
  // The server drops text generators under a provider allow-list.
  const allowsTextGenerators =
    useManagedPolicy(environmentId)?.limits?.providers?.allowedDrivers === undefined;
  const hasSecrets = useHasSecretProvidersEnvironment();
  const shared = { environmentId, environmentLabel };
  return (
    <>
      <CloudAgentMonitorSetting />
      <SettingsSection id="limits" title={gt`At a limit`}>
        {access ? (
          <AccountSwitchSection
            environmentId={environmentId}
            providers={providers}
            readOnly={access.readOnly}
          />
        ) : null}
        <FreshSessionWhenFullRow />
        <FreshSessionPercentRow />
        <FreshSessionTokenLimitRow />
        <ShowUsageConsumedRow />
      </SettingsSection>
      <SettingsMore>
        <SettingsFold
          fold="limits-in-detail"
          content="sections"
          summary={gt`After a reset, compaction, other usage sources`}
        >
          <SettingsGroup>
            <AutoResumeLimitedThreadsRow />
            <SnoozeLimitedThreadsRow />
            <CompactIdleThreadsRow />
            <BackgroundCompactionRow />
          </SettingsGroup>
          {access ? (
            <UsageProviderSettings
              {...shared}
              sources={settings.usageLimitSources}
              readOnly={access.readOnly}
            />
          ) : null}
        </SettingsFold>
        <SettingsFold fold="updates-and-checks" summary={gt`How the agents' programs stay current`}>
          <ProviderUpdateChecksRow />
          {access ? (
            <ProviderCliUpdateRows environmentId={environmentId} readOnly={access.readOnly} />
          ) : null}
        </SettingsFold>
        <SettingsFold
          fold="account-tools"
          content="sections"
          summary={gt`MCP servers, the gateway, text generators`}
        >
          <SettingsGroup>
            <McpGatewayRow />
          </SettingsGroup>
          <ToolsSections environmentId={environmentId} />
          {access && allowsTextGenerators ? (
            <TextGeneratorsSettings {...shared} providers={providers} readOnly={access.readOnly} />
          ) : null}
        </SettingsFold>
        {hasSecrets ? (
          <SettingsFold
            fold="account-secrets"
            content="sections"
            summary={gt`Where agents read keys from`}
          >
            <SecretsSections />
          </SettingsFold>
        ) : null}
      </SettingsMore>
    </>
  );
}
