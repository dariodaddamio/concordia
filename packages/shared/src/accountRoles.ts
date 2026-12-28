import type { AccountRole, ProviderInstanceId, ServerSettings } from "@concordia/contracts";

export interface AccountRules {
  /** Whether its chats may start or instruct other agents through Concordia. */
  readonly handsWorkOn: boolean;
  /** The role that gets the work its chats hand on without naming an account; null for its own account. */
  readonly workGoesTo: AccountRole | null;
  /** Whether a person may pick it for a new chat. */
  readonly startsChats: boolean;
}

/**
 * What each role can do. The server enforces every entry, so a rule it cannot enforce does not
 * belong here. The sentences people read are in `accountRoleCopy.ts` in the web app.
 */
const ACCOUNT_RULES: Record<AccountRole, AccountRules> = {
  lead: { handsWorkOn: true, workGoesTo: "worker", startsChats: true },
  worker: { handsWorkOn: false, workGoesTo: null, startsChats: false },
};

/** How every account worked before there were roles. */
const NO_ROLE: AccountRules = { handsWorkOn: true, workGoesTo: null, startsChats: true };

type RoleSettings = Pick<ServerSettings, "accountRoles">;

export const accountRole = (
  settings: RoleSettings,
  instanceId: ProviderInstanceId,
): AccountRole | undefined =>
  Object.hasOwn(settings.accountRoles, instanceId) ? settings.accountRoles[instanceId] : undefined;

export function accountRules(settings: RoleSettings, instanceId: ProviderInstanceId): AccountRules {
  const role = accountRole(settings, instanceId);
  return role === undefined ? NO_ROLE : ACCOUNT_RULES[role];
}

/** The name of a role in what the server and agents read. */
export const ACCOUNT_ROLE_NAMES: Record<AccountRole, string> = { lead: "Lead", worker: "Worker" };
