import {
  AgentSessionSource,
  isManagedSettingPath,
  managedRuntimeModeDenial,
  type ManagedPolicySummary,
  type RuntimeMode,
  type ServerConfig,
  type ServerProvider,
  type ServerSettings,
} from "@concordia/contracts";
import * as Schema from "effect/Schema";

import { atLimitQuestionOpen } from "../components/settings/atLimitQuestion.logic";

export const SetupStep = Schema.Literals(["commands", "limit", "alerts", "time", "usage"]);
export type SetupStep = typeof SetupStep.Type;

const COMMAND_MODES = ["full-access", "auto", "approval-required"] as const;
export type CommandMode = (typeof COMMAND_MODES)[number];

/** The modes the setup offers, the freest one a policy allows first. */
export const commandModes = (
  policy: ManagedPolicySummary | undefined,
): ReadonlyArray<CommandMode> =>
  COMMAND_MODES.filter((mode) => managedRuntimeModeDenial(policy, mode) === undefined);

const isImportSource = Schema.is(AgentSessionSource);

/** The agents whose usage access a yes allows: those with chats to import and no answer yet. */
export const usageAgents = (
  settings: Pick<ServerSettings, "providerInstances">,
  providers: ReadonlyArray<ServerProvider>,
): ReadonlyArray<ServerProvider> =>
  providers.filter(
    (provider) =>
      provider.enabled &&
      isImportSource(provider.driver) &&
      settings.providerInstances[provider.instanceId]?.usageAccess === undefined,
  );

/** What the setup still has to ask on this computer. What is already chosen or fixed is left out. */
export function setupSteps({
  config,
  agentReady,
  canWriteSettings,
  canManageProviders,
  alertsOpen,
}: {
  readonly config: Pick<
    ServerConfig,
    "environment" | "managedPolicy" | "providers" | "settings"
  > | null;
  readonly agentReady: boolean;
  readonly canWriteSettings: boolean;
  readonly canManageProviders: boolean;
  /** Alerts belong to this device, not to the server, and are still off. */
  readonly alertsOpen: boolean;
}): ReadonlyArray<SetupStep> {
  if (config === null) return [];
  const { managedPolicy, settings, providers } = config;
  const modes = commandModes(managedPolicy);
  const defaultMode: RuntimeMode = settings.defaultRuntimeMode;
  return [
    ...(canWriteSettings &&
    modes.length > 1 &&
    // Any other mode was chosen here or came over from T3 Code.
    defaultMode === modes[0] &&
    !isManagedSettingPath(managedPolicy, "defaultRuntimeMode")
      ? (["commands"] as const)
      : []),
    ...(canWriteSettings && atLimitQuestionOpen(config) ? (["limit"] as const) : []),
    ...(alertsOpen && agentReady ? (["alerts"] as const) : []),
    ...(canWriteSettings &&
    agentReady &&
    !settings.tellAgentsTime &&
    !isManagedSettingPath(managedPolicy, "tellAgentsTime")
      ? (["time"] as const)
      : []),
    ...(canManageProviders &&
    agentReady &&
    !isManagedSettingPath(managedPolicy, "providerInstances") &&
    usageAgents(settings, providers).some((provider) => provider.installed)
      ? (["usage"] as const)
      : []),
  ];
}
