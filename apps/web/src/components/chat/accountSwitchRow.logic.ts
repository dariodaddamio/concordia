import type {
  OrchestrationV2AccountSwitch,
  OrchestrationV2ThreadShell,
  ServerConfig,
} from "@concordia/contracts";
import { accountSwitchEnabled, paidByPlan } from "@concordia/shared/accountSwitch";

/** What a person can still change on the row of a switch, or null once the chat has moved on. */
export function switchRowChoices(
  accountSwitch: OrchestrationV2AccountSwitch,
  thread: Pick<OrchestrationV2ThreadShell, "accountRouting" | "modelSelection">,
  { settings, providers }: Pick<ServerConfig, "settings" | "providers">,
): { readonly account: string; readonly canGoBack: boolean; readonly goesBack: boolean } | null {
  const { latest, home, goBack, stay } = thread.accountRouting ?? {};
  if (
    stay === true ||
    home === undefined ||
    latest?.ofRunId !== accountSwitch.ofRunId ||
    latest.toInstanceId !== thread.modelSelection.instanceId ||
    !accountSwitchEnabled(settings)
  )
    return null;
  const { instanceId } = home.modelSelection;
  const homeProvider = providers.find((provider) => provider.instanceId === instanceId);
  // The server goes back by itself only to an account whose plan covers the work.
  const canGoBack =
    homeProvider !== undefined &&
    paidByPlan(homeProvider) &&
    !(
      settings.accountSwitchOtherProviderOnly &&
      homeProvider.driver ===
        providers.find((provider) => provider.instanceId === latest.toInstanceId)?.driver
    );
  return {
    // After several switches in one turn the first account is not the one this row starts with.
    account:
      instanceId === accountSwitch.fromInstanceId
        ? accountSwitch.fromLabel
        : (homeProvider?.displayName ?? instanceId),
    canGoBack,
    goesBack: canGoBack && (goBack ?? settings.accountSwitchReturn),
  };
}
