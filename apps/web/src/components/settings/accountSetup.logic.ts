import type {
  ProviderAuthState,
  ProviderDriverKind,
  ProviderInstanceConfig,
  ServerProvider,
} from "@concordia/contracts";

import { welcomeAgentState } from "../../onboarding/welcomePage.logic";
import { isProviderAuthActive } from "./useProviderAuthFlow";

/** The drivers whose CLI keeps one account per folder, so another one needs only a new folder. */
export const addsAccountsByFolder = (driver: ProviderDriverKind) =>
  driver === "claudeAgent" || driver === "codex";

export function configText(config: unknown, key: string): string {
  if (config === null || typeof config !== "object") return "";
  const value = (config as Record<string, unknown>)[key];
  return typeof value === "string" ? value.trim() : "";
}

// Matches the folders `providerAccountFolder.ts` creates on the server.
const ACCOUNT_FOLDER = /[\\/]homes[\\/](?:claude|codex)-[0-9a-f]{12}$/;

export const hasAccountFolder = (instance: Pick<ProviderInstanceConfig, "config">) =>
  ACCOUNT_FOLDER.test(configText(instance.config, "homePath"));

/** Concordia made this account's folder, so its sign-in must stay in there. */
export const ownsAccountFolder = (instance: ProviderInstanceConfig) =>
  instance.accountSetup !== undefined && hasAccountFolder(instance);

const shorten = (text: string, keep: number) => {
  const characters = Array.from(text);
  return `${characters.slice(0, Math.min(keep, characters.length - 1)).join("")}••`;
};

/**
 * An account name taken from its email. Names show in pickers, chats and tooltips, and agents can
 * read them, so the name carries only enough of the address to tell two accounts apart.
 */
export function accountNameFromEmail(email: string, taken: Iterable<string>): string {
  const at = email.lastIndexOf("@");
  const domain = email.slice(at + 1);
  const dot = domain.lastIndexOf(".");
  const name =
    at < 0
      ? shorten(email, 2)
      : dot < 0
        ? `${shorten(email.slice(0, at), 2)}@${shorten(domain, 2)}`
        : `${shorten(email.slice(0, at), 2)}@${shorten(domain.slice(0, dot), 2)}${domain.slice(dot)}`;
  const used = new Set(taken);
  let candidate = name;
  for (let number = 2; used.has(candidate); number += 1) candidate = `${name} ${number}`;
  return candidate;
}

/**
 * Another account of the same provider with the same email. `sameWorkspace` is false when either
 * side does not report its workspace, as Claude does without usage access.
 */
export function findSameAccount(
  provider: Pick<ServerProvider, "instanceId" | "driver" | "auth">,
  providers: ReadonlyArray<ServerProvider>,
): { readonly provider: ServerProvider; readonly sameWorkspace: boolean } | null {
  const email = provider.auth.email?.trim().toLowerCase();
  if (!email) return null;
  const { workspaceId } = provider.auth;
  let unsure: ServerProvider | null = null;
  for (const other of providers) {
    if (
      other.instanceId === provider.instanceId ||
      other.driver !== provider.driver ||
      other.auth.status !== "authenticated" ||
      other.auth.email?.trim().toLowerCase() !== email
    )
      continue;
    if (workspaceId !== undefined && other.auth.workspaceId === workspaceId)
      return { provider: other, sameWorkspace: true };
    if (workspaceId === undefined || other.auth.workspaceId === undefined) unsure ??= other;
  }
  return unsure && { provider: unsure, sameWorkspace: false };
}

export type AccountSetupView =
  | "elsewhere"
  | "starting"
  | "waiting"
  | "verifying"
  | "cliMissing"
  | "failed"
  | "signedOut"
  | "name"
  | "duplicate"
  | "confirm";

/** What Add account shows for an account that is saved but not confirmed yet. */
export function accountSetupView(input: {
  readonly auth: ProviderAuthState | null;
  readonly provider: ServerProvider | undefined;
  readonly pending: boolean;
  readonly failed: boolean;
  readonly duplicate: boolean;
}): AccountSetupView {
  const { auth, provider } = input;
  if (isProviderAuthActive(auth)) {
    // The server gives the id of a sign-in only to the client that started it.
    if (!auth?.flowId) return "elsewhere";
    return auth?.phase === "waiting" && auth.interaction
      ? "waiting"
      : auth?.phase === "verifying"
        ? "verifying"
        : "starting";
  }
  if (input.pending) return "starting";
  const status = provider?.auth.status;
  // The server confirms only a finished sign-in, so one that was cut short must run again.
  const cutShort = auth?.phase === "failed" || auth?.phase === "cancelled";
  if (
    !cutShort &&
    (status === "authenticated" || (status === "unknown" && auth?.phase === "succeeded"))
  ) {
    if (auth === null && !input.failed) return "verifying";
    if (!provider?.auth.email?.trim()) return "name";
    return input.duplicate ? "duplicate" : "confirm";
  }
  // The new sign-in is announced before the account's own check of it arrives.
  if (auth?.phase === "succeeded" && !input.failed) return "verifying";
  if (provider && !provider.installed && welcomeAgentState(provider, null) !== "checking")
    return "cliMissing";
  return input.failed || auth?.phase === "failed" ? "failed" : "signedOut";
}
