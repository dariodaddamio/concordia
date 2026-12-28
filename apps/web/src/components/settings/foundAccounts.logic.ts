import {
  defaultInstanceIdForDriver,
  type FoundAccount,
  type FoundAccountSignIn,
  type FoundApp,
  type ProviderInstanceConfig,
  type ProviderInstanceConfigMap,
  type ProviderInstanceId,
  type ServerProvider,
  resolveProviderInstanceEnabled,
} from "@concordia/contracts";
import { resolveProviderInstanceDisplayName } from "@concordia/client-runtime/state/provider-instance-display";

import { accountNameFromEmail } from "./accountSetup.logic";
import { providerClients } from "./providerDriverMeta";

export type FoundAccountUse =
  /** Works in Concordia now. */
  | "used"
  /** Concordia knows it, but it is turned off. */
  | "off"
  /** Added, but nobody confirmed which account it is. */
  | "unfinished"
  | "unused";

export interface FoundAccountRow {
  readonly account: FoundAccount;
  readonly use: FoundAccountUse;
  /** The Concordia account that signs in with this folder, or else one that keeps chats in it. */
  readonly instanceId: ProviderInstanceId | null;
  /** Concordia's name for it, or the provider's. */
  readonly name: string;
  readonly provider: string;
  readonly email: string | null;
  readonly signIn: "unchecked" | "checking" | "signedIn" | "signedOut" | "cliMissing" | "failed";
  readonly sameEmail: boolean;
  /** The first account of a provider has no way out but its switch. */
  readonly canStopUsing: boolean;
}

const configOf = (
  instances: ProviderInstanceConfigMap,
  driver: FoundAccount["driver"],
  id: ProviderInstanceId,
): ProviderInstanceConfig => instances[id] ?? { driver };

function usageOf(account: FoundAccount, instances: ProviderInstanceConfigMap): FoundAccountUse {
  const users = account.usedBy.map((id) => configOf(instances, account.driver, id));
  if (users.length === 0) return "unused";
  if (!users.some(resolveProviderInstanceEnabled)) return "off";
  return users[0]?.accountSetup === "open" ? "unfinished" : "used";
}

/** What this window asked about accounts that no running account answers for, by account id. */
export type AskedSignIns = Readonly<Record<string, FoundAccountSignIn | "checking">>;

/** A running account answers for itself, so its email follows a sign-in without a new look. */
function signInOf(
  account: FoundAccount,
  provider: ServerProvider | undefined,
  asked: AskedSignIns[string] | undefined,
) {
  const answer = account.signIn.status === "unchecked" && asked ? asked : account.signIn;
  if (answer === "checking") return { signIn: answer, email: null };
  const { status, email } = answer;
  if (status !== "concordia") return { signIn: status, email: email ?? null };
  const auth = provider?.auth;
  if (provider && !provider.installed && provider.status !== "warning") {
    return { signIn: "cliMissing" as const, email: null };
  }
  return auth?.status === "authenticated"
    ? { signIn: "signedIn" as const, email: auth.email?.trim() || null }
    : auth?.status === "unauthenticated"
      ? { signIn: "signedOut" as const, email: null }
      : { signIn: "failed" as const, email: null };
}

export function foundAccountRows(
  accounts: ReadonlyArray<FoundAccount>,
  instances: ProviderInstanceConfigMap,
  providers: ReadonlyArray<ServerProvider>,
  asked: AskedSignIns = {},
): ReadonlyArray<FoundAccountRow> {
  const rows = accounts.map((account) => {
    const instanceId = account.usedBy[0] ?? null;
    const live = providers.find((candidate) => candidate.instanceId === instanceId);
    const provider = providerClients.get(account.driver)?.label ?? String(account.driver);
    const savedName =
      instanceId === null ? undefined : instances[instanceId]?.displayName?.trim() || undefined;
    return {
      account,
      use: usageOf(account, instances),
      instanceId,
      name: savedName ?? (live ? resolveProviderInstanceDisplayName(live) : provider),
      provider,
      ...signInOf(account, live, asked[account.id]),
      canStopUsing:
        account.usedBy.length > 0 &&
        !account.usedBy.includes(defaultInstanceIdForDriver(account.driver)),
    };
  });
  const emails = new Map<string, number>();
  const emailKey = (row: (typeof rows)[number]) =>
    row.email && `${row.account.driver}\n${row.email.toLowerCase()}`;
  for (const row of rows) {
    const key = emailKey(row);
    if (key) emails.set(key, (emails.get(key) ?? 0) + 1);
  }
  return rows.map((row) => {
    const key = emailKey(row);
    return { ...row, sameEmail: key !== null && key !== "" && (emails.get(key) ?? 0) > 1 };
  });
}

/** The name its owner gave the folder, such as "Work" for `.claude-work`. */
function ownerName(folder: string) {
  const named = /(?:^|[\\/])\.?(?:claude|codex)[-_.]([a-z][a-z_.-]*)$/iu.exec(folder)?.[1];
  if (named === undefined) return null;
  const words = named.replaceAll(/[-_.]+/gu, " ").trim();
  return words === "" ? null : words[0]!.toUpperCase() + words.slice(1);
}

/** The number of a folder that programs or people count up, such as 3 for `.codex-3`. */
const folderNumber = (folder: string) =>
  Number(/(?:^|[\\/])\.?(?:claude|codex)[-_]?(\d{1,4})$/iu.exec(folder)?.[1] ?? 0);

function freeName(row: FoundAccountRow, taken: ReadonlySet<string>) {
  const own = ownerName(row.account.folder);
  if (own !== null) {
    let name = own;
    for (let number = 2; taken.has(name); number += 1) name = `${own} ${number}`;
    return name;
  }
  if (row.email !== null) return accountNameFromEmail(row.email, taken);
  let number = Math.max(2, folderNumber(row.account.folder));
  while (taken.has(`${row.provider} ${number}`)) number += 1;
  return `${row.provider} ${number}`;
}

/**
 * What Concordia calls an account it starts to use: its folder's name, its email, or a number.
 * No two accounts in the list are offered under one name.
 */
export function newAccountName(row: FoundAccountRow, rows: ReadonlyArray<FoundAccountRow>) {
  const taken = new Set(
    rows.filter((other) => other.instanceId !== null).map((other) => other.name),
  );
  for (const other of rows) {
    if (other.account.id === row.account.id) break;
    if (other.instanceId === null) taken.add(freeName(other, taken));
  }
  return freeName(row, taken);
}

/** The apps whose account no provider in Concordia is signed in to yet, by the provider to use. */
export function appsToSignIn(
  apps: ReadonlyArray<FoundApp> | undefined,
  providers: ReadonlyArray<ServerProvider>,
) {
  const byDriver = new Map<FoundApp["driver"], Array<FoundApp["app"]>>();
  for (const { app, driver } of apps ?? []) {
    const own = providers.filter((provider) => provider.driver === driver);
    if (own.length === 0 || own.some(({ auth }) => auth.status === "authenticated")) continue;
    byDriver.set(driver, [...(byDriver.get(driver) ?? []), app]);
  }
  return byDriver;
}

export const FOUND_APP_NAMES: Record<FoundApp["app"], string> = {
  cursor: "Cursor",
  grok: "Grok",
  antigravity: "Antigravity",
};

/** A link to somewhere else may not be an account at all, so it is listed but not counted. */
export function countFoundAccounts(rows: ReadonlyArray<FoundAccountRow>) {
  const counted = rows.filter((row) => row.account.problem !== "linkedElsewhere");
  return {
    total: counted.length,
    unused: counted.filter((row) => row.use === "unused" || row.use === "off").length,
  };
}
