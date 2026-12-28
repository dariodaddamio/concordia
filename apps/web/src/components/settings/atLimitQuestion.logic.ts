import {
  isManagedSettingPath,
  isProviderAvailable,
  resolveProjectProviderInstanceEnabled,
  type ServerConfig,
  type ServerProvider,
  type ServerSettings,
} from "@concordia/contracts";
import { accountRole } from "@concordia/shared/accountRoles";
import {
  ACCOUNT_SWITCH_DRIVERS,
  accountSwitchOrderFor,
  AT_LIMIT_CHOICES,
  type AtLimitChoice,
  atLimitDecided,
  sharesRole,
} from "@concordia/shared/accountSwitch";

/** The same person's sign-in in two folders has one limit, so neither can help the other. */
const sameSignIn = (left: ServerProvider, right: ServerProvider) =>
  left.driver === right.driver &&
  left.auth.email !== undefined &&
  left.auth.email === right.auth.email &&
  left.auth.workspaceId === right.auth.workspaceId;

/**
 * Whether two accounts could take over for each other by themselves. What a provider has not said
 * yet about extra usage does not count against an account: the question can come before that check.
 */
function accountsCouldTakeOver(
  settings: ServerSettings,
  providers: ReadonlyArray<ServerProvider>,
): boolean {
  const usable = providers.filter(
    (provider) =>
      ACCOUNT_SWITCH_DRIVERS.includes(provider.driver) &&
      provider.enabled &&
      provider.installed &&
      isProviderAvailable(provider) &&
      provider.auth.status === "authenticated" &&
      provider.auth.billing === "subscription" &&
      provider.usageLimits?.extraUsage !== true &&
      resolveProjectProviderInstanceEnabled(settings, null, provider.instanceId),
  );
  return usable.some((from) => {
    const order = accountSwitchOrderFor(settings, from.driver);
    const role = accountRole(settings, from.instanceId);
    return usable.some(
      (to) =>
        to.instanceId !== from.instanceId &&
        !sameSignIn(from, to) &&
        order.includes(to.instanceId) &&
        sharesRole(settings, { role, driver: from.driver }, to),
    );
  });
}

type QuestionConfig = Pick<
  ServerConfig,
  "environment" | "managedPolicy" | "providers" | "settings"
>;

/** Whether nobody has answered what happens at a limit there, and the answer would matter. */
export function atLimitQuestionOpen(config: QuestionConfig | null): boolean {
  return (
    config !== null &&
    config.environment.capabilities?.accountSwitch === true &&
    !atLimitDecided(config.settings) &&
    !isManagedSettingPath(config.managedPolicy, "accountSwitchAtLimit") &&
    accountsCouldTakeOver(config.settings, config.providers)
  );
}

/** The choices a server can keep. An older one would drop the third. */
export const atLimitChoicesOn = (
  config: Pick<ServerConfig, "environment"> | null,
): ReadonlyArray<AtLimitChoice> =>
  config?.environment.capabilities?.accountSwitchOtherProvider === true
    ? AT_LIMIT_CHOICES
    : AT_LIMIT_CHOICES.filter((choice) => choice !== "other-provider");
