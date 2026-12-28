import { toServerClock } from "@concordia/client-runtime/clock";
import { resolveProviderInstanceDisplayName } from "@concordia/client-runtime/state/provider-instance-display";
import {
  type EnvironmentId,
  isProviderAvailable,
  PROVIDER_DISPLAY_NAMES,
  type ProviderConsumeResetCreditInput,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageLimits,
  type ServerProviderUsageWindow,
  type UsageLimitSourceId,
  type UsageLimitSourceSnapshots,
} from "@concordia/contracts";
import {
  collectHttpQuotaSources,
  instanceHubs,
  type LimitPresentations,
  planUsageWindows,
  sortUsageWindows,
  windowLimitsModel,
} from "@concordia/shared/usageLimits";

import { resolveThreadHttpQuotas } from "../chat/ThreadDetailsUsage.logic";

export type UsageAccountState =
  | { readonly kind: "checking" }
  | {
      readonly kind: "ready";
      readonly windows: readonly ServerProviderUsageWindow[];
      readonly checkedAt: string;
      /** Only some windows arrived, from a running chat, and no full check has worked yet. */
      readonly partial: boolean;
      /** The account's machine tried to renew this reading and could not. */
      readonly renewalFailed: boolean;
    }
  | { readonly kind: "failed" }
  | { readonly kind: "unsupported"; readonly reason: string | null }
  | { readonly kind: "needsAccess" }
  | { readonly kind: "signedOut" }
  /** It spends the logins of a hub, which does not say which one a chat uses. */
  | {
      readonly kind: "hub";
      readonly label: string;
      readonly sourceIds: readonly UsageLimitSourceId[];
    }
  /** The chat's account was removed, turned off or cannot run here. */
  | { readonly kind: "unavailable" };

export interface UsageAccount {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  /** Null when only one environment is shown. */
  readonly environmentLabel: string | null;
  /** Null for an account a hub reports, which has no instance here. */
  readonly instanceId: ProviderInstanceId | null;
  /** The instance to ask for a new reading. Null when a hub or quota source reads this account. */
  readonly checkInstanceId: ProviderInstanceId | null;
  /** The hub that reports this account. */
  readonly sourceId: UsageLimitSourceId | null;
  readonly driver: ServerProvider["driver"];
  readonly name: string;
  /** Tells apart accounts that carry the same name. */
  readonly nameDetail: string | null;
  readonly email: string | undefined;
  readonly workspaceId: string | undefined;
  readonly plan: string | undefined;
  readonly accentColor: string | undefined;
  readonly models: ServerProvider["models"];
  readonly state: UsageAccountState;
  /** How to spend a banked reset of this account. Null when it has none. */
  readonly redeem: ProviderConsumeResetCreditInput | null;
  readonly limits: ServerProviderUsageLimits | undefined;
}

/** A full check of these always answers with limits or a reason, so a missing answer is pending. */
const alwaysAnswers = (driver: ServerProvider["driver"]) =>
  driver === "codex" || driver === "claudeAgent";

function limitsState(
  driver: ServerProvider["driver"],
  limits: ServerProviderUsageLimits,
): UsageAccountState {
  if (limits.needsUsageAccess) return { kind: "needsAccess" };
  if (limits.unavailable?.reason === "unsupported") {
    return { kind: "unsupported", reason: limits.unavailable.message ?? null };
  }
  const partial = limits.unavailable?.reason === "probeFailed";
  if (partial && limits.windows.length === 0) return { kind: "failed" };
  return {
    kind: "ready",
    windows: sortUsageWindows(driver, limits.windows),
    checkedAt: limits.checkedAt,
    partial,
    renewalFailed: limits.failedCheckAt !== undefined,
  };
}

/** Whether a check of all accounts always brings this one a new reading, unless it failed. */
export const answersEveryCheck = ({ sourceId, driver }: UsageAccount) =>
  sourceId !== null || alwaysAnswers(driver);

/** What to ask when the user allows access for one account. */
export function accessPromptsFor(account: UsageAccount) {
  const { environmentId, instanceId, driver } = account;
  if (instanceId === null) return [];
  return [{ environmentId, environmentLabel: account.environmentLabel ?? "", instanceId, driver }];
}

function usageAccountState(provider: ServerProvider): UsageAccountState {
  if (provider.auth.status === "unauthenticated") return { kind: "signedOut" };
  if (provider.usageLimits) return limitsState(provider.driver, provider.usageLimits);
  // Until its first check, an instance is a placeholder that is neither installed nor in error.
  if (!provider.installed && provider.status === "warning") return { kind: "checking" };
  if (provider.status === "error" || provider.auth.status === "unknown") return { kind: "failed" };
  return alwaysAnswers(provider.driver)
    ? { kind: "checking" }
    : { kind: "unsupported", reason: null };
}

function reportsUsage(provider: ServerProvider): boolean {
  if (!provider.enabled || !isProviderAvailable(provider)) return false;
  if (provider.auth.status === "unauthenticated") return false;
  if (provider.usageLimits) return true;
  if (!alwaysAnswers(provider.driver)) return false;
  return provider.installed || provider.status === "warning";
}

function instanceAccount(
  environmentId: EnvironmentId,
  environmentLabel: string | null,
  provider: ServerProvider,
  sources: UsageLimitSourceSnapshots,
): UsageAccount {
  const own = usageAccountState(provider);
  const readable = own.kind === "ready" && own.windows.length > 0;
  const quotas = readable ? [] : resolveThreadHttpQuotas(provider.instanceId, sources);
  const hubs =
    own.kind === "unsupported" || own.kind === "failed" || own.kind === "ready"
      ? instanceHubs(provider, sources)
      : [];
  const state: UsageAccountState =
    quotas.length > 0
      ? {
          kind: "ready",
          windows: quotas.map((quota) => quota.window),
          checkedAt: sources
            .flatMap((source) =>
              source.quotaAccounts?.some(
                (account) => account.providerInstanceId === provider.instanceId,
              )
                ? [source.checkedAt]
                : [],
            )
            .reduce((oldest, next) => (Date.parse(next) < Date.parse(oldest) ? next : oldest)),
          partial: false,
          renewalFailed: false,
        }
      : !readable && hubs.length > 0
        ? {
            kind: "hub",
            label: hubs.map((source) => source.label).join(", "),
            sourceIds: hubs.map((source) => source.id),
          }
        : own;
  return {
    key: JSON.stringify([environmentId, provider.instanceId]),
    environmentId,
    environmentLabel,
    instanceId: provider.instanceId,
    checkInstanceId: quotas.length > 0 ? null : provider.instanceId,
    sourceId: null,
    driver: provider.driver,
    name: resolveProviderInstanceDisplayName(provider),
    nameDetail: null,
    email: provider.auth.email,
    workspaceId: provider.auth.workspaceId,
    plan: provider.auth.label,
    accentColor: provider.accentColor,
    models: provider.models,
    state,
    redeem: provider.usageLimits?.resetCredits ? { instanceId: provider.instanceId } : null,
    limits: provider.usageLimits,
  };
}

/**
 * Numbers accounts that carry the same name. Never shows an instance ID: it is made from the name
 * the account was added with, which can be an e-mail that nothing else mentions any more.
 */
function withNameDetails(accounts: readonly UsageAccount[]): readonly UsageAccount[] {
  const groups = new Map<string, UsageAccount[]>();
  for (const account of accounts) {
    // A reported e-mail already tells a hub's accounts apart.
    if (account.instanceId === null && account.email !== undefined) continue;
    const { environmentId, sourceId, driver, name } = account;
    const identity = JSON.stringify([environmentId, sourceId, driver, name.toLowerCase()]);
    groups.set(identity, [...(groups.get(identity) ?? []), account]);
  }
  const details = new Map<string, string>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    group.forEach((account, index) => details.set(account.key, `#${index + 1}`));
  }
  return accounts.map((account) => ({ ...account, nameDetail: details.get(account.key) ?? null }));
}

/** One row per provider instance or hub account. Rows never merge by name or e-mail. */
export function collectUsageAccounts(presentations: LimitPresentations): readonly UsageAccount[] {
  const accounts: UsageAccount[] = [];
  for (const [environmentId, presentation] of presentations) {
    const environmentLabel = presentations.size > 1 ? presentation.entry.target.label : null;
    const sources = presentation.serverConfig?.usageLimitSources ?? [];
    for (const provider of presentation.serverConfig?.providers ?? []) {
      if (!reportsUsage(provider)) continue;
      accounts.push(instanceAccount(environmentId, environmentLabel, provider, sources));
    }
    for (const source of sources) {
      for (const account of source.accounts) {
        const creditId = account.usageLimits.resetCredits?.nextCreditId;
        accounts.push({
          key: JSON.stringify([environmentId, source.id, account.id, account.workspaceId ?? null]),
          environmentId,
          environmentLabel:
            environmentLabel === null ? source.label : `${environmentLabel} · ${source.label}`,
          instanceId: null,
          checkInstanceId: null,
          sourceId: source.id,
          driver: account.driver,
          name: PROVIDER_DISPLAY_NAMES[account.driver] ?? account.driver,
          nameDetail: null,
          email: account.email,
          workspaceId: account.workspaceId,
          plan: account.plan,
          accentColor: undefined,
          models: [],
          state: limitsState(account.driver, account.usageLimits),
          redeem: creditId ? { sourceId: source.id, accountId: account.id, creditId } : null,
          limits: account.usageLimits,
        });
      }
    }
  }
  return withNameDetails(accounts);
}

/** The account a chat runs on, read only from its own instance. */
export function resolveChatUsageAccount(input: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId | null;
  /** Names the account when its instance is gone. */
  readonly driver: ServerProvider["driver"];
  /** Null until the environment has reported its accounts. */
  readonly providers: readonly ServerProvider[] | null;
  readonly sources: UsageLimitSourceSnapshots;
}): UsageAccount | null {
  const { environmentId, instanceId, driver, providers, sources } = input;
  if (instanceId === null) return null;
  const provider = providers?.find((entry) => entry.instanceId === instanceId);
  if (provider) {
    const account = instanceAccount(environmentId, null, provider, sources);
    return provider.enabled && isProviderAvailable(provider)
      ? account
      : { ...account, checkInstanceId: null, state: { kind: "unavailable" } };
  }
  return {
    key: JSON.stringify([environmentId, instanceId]),
    environmentId,
    environmentLabel: null,
    instanceId,
    checkInstanceId: null,
    sourceId: null,
    driver,
    name: PROVIDER_DISPLAY_NAMES[driver] ?? driver,
    nameDetail: null,
    email: undefined,
    workspaceId: undefined,
    plan: undefined,
    accentColor: undefined,
    models: [],
    state: { kind: providers === null ? "checking" : "unavailable" },
    redeem: null,
    limits: undefined,
  };
}

/** Readings and resets are stamped by the account's machine, whose clock can differ from ours. */
export const accountNow = (account: Pick<UsageAccount, "environmentId">, clientNow: number) =>
  toServerClock(account.environmentId, clientNow);

/** HTTP quota sources, each with the time on the clock of the machine that read it. */
export const collectQuotaSources = (presentations: LimitPresentations, clientNow: number) =>
  collectHttpQuotaSources(presentations).map((source) => ({
    ...source,
    now: accountNow(source, clientNow),
  }));

export function hasReset(window: ServerProviderUsageWindow, now: number): boolean {
  return window.resetsAt !== undefined && Date.parse(window.resetsAt) <= now;
}

const isScoped = (window: ServerProviderUsageWindow) => !windowLimitsModel(window, null);

/** Windows that can stop a chat on this model. */
function windowsForModel(
  account: Pick<UsageAccount, "driver" | "models">,
  all: readonly ServerProviderUsageWindow[],
  selectedModel: string | null,
) {
  // A saved default is an alias of the model it stands for, and limits name the model.
  const model =
    account.models.find((entry) => selectedModel && entry.aliases?.includes(selectedModel))?.slug ??
    selectedModel;
  const windows = planUsageWindows(account.driver, all);
  // Extra spend only starts once the plan's own windows are used up.
  const hasClaudePlan =
    account.driver === "claudeAgent" &&
    windows.some(({ id }) => id === "five_hour" || id === "seven_day");
  const family = model?.match(/^(gemini|claude|gpt)-/)?.[1];
  return windows.filter((window) => {
    if (!windowLimitsModel(window, model)) return false;
    if (hasClaudePlan && window.id === "monthly_spend") return false;
    if (window.modelIds && model !== null && !window.modelIds.includes(model)) return false;
    if (window.providerIds && model !== null) {
      if (!window.providerIds.includes(model.split("/")[0] ?? "")) return false;
    }
    if (account.driver === "opencode" && window.id.startsWith("go_") && model !== null) {
      return model.startsWith("opencode-go/");
    }
    if (account.driver === "antigravity" && family !== undefined) {
      const pool = window.id.match(/^(gemini|3p)-/)?.[1];
      return pool === undefined || (pool === "gemini") === (family === "gemini");
    }
    if (account.driver === "cursor" && model !== null && window.id !== "totalPercentUsed") {
      return (window.id === "autoPercentUsed") === /^(auto|default|grok|composer)/.test(model);
    }
    return true;
  });
}

/** A used-up weekly limit also stops the 5-hour one, however empty that looks. */
export function sessionBlock(
  account: Pick<UsageAccount, "driver">,
  windows: readonly ServerProviderUsageWindow[],
  session: ServerProviderUsageWindow,
  now: number,
): { readonly usableAt: number | null } | null {
  if (session.kind !== "session" || !alwaysAnswers(account.driver)) return null;
  const weekly = windows.find(
    (window) =>
      window.kind === "weekly" &&
      !isScoped(window) &&
      window.usedPercent >= 100 &&
      !hasReset(window, now),
  );
  if (!weekly) return null;
  const resets = [weekly, ...(session.usedPercent >= 100 ? [session] : [])].map((window) =>
    Date.parse(window.resetsAt ?? ""),
  );
  return { usableAt: resets.some(Number.isNaN) ? null : Math.max(...resets) };
}

export type UsageMeterReading =
  | { readonly kind: "window"; readonly window: ServerProviderUsageWindow }
  /** Every window that counts has passed its reset time since the last check. */
  | { readonly kind: "reset" }
  | { readonly kind: "none" | Exclude<UsageAccountState["kind"], "ready"> };

export function usageMeterReading(
  account: UsageAccount | null,
  model: string | null,
  clientNow: number,
): UsageMeterReading {
  if (account === null) return { kind: "none" };
  const { state } = account;
  if (state.kind !== "ready") return { kind: state.kind };
  const now = accountNow(account, clientNow);
  const windows = windowsForModel(account, state.windows, model);
  const live = windows.filter((window) => !hasReset(window, now));
  if (live.length === 0) return { kind: windows.length > 0 ? "reset" : "none" };
  return {
    kind: "window",
    window: live.reduce((fullest, window) =>
      window.usedPercent > fullest.usedPercent ? window : fullest,
    ),
  };
}

export type UsageSlotKind = "session" | "weekly" | "monthly";

export interface UsageSlot {
  readonly key: string;
  readonly kind: UsageSlotKind | "other";
  readonly window: ServerProviderUsageWindow | null;
}

const SLOT_KINDS: readonly UsageSlotKind[] = ["session", "weekly", "monthly"];

/**
 * Codex and Claude always show a 5-hour, a weekly and a monthly place, and model-specific limits
 * after them. Other agents name and count their windows differently, so theirs show as reported.
 */
export function usageSlots(
  account: Pick<UsageAccount, "driver">,
  windows: readonly ServerProviderUsageWindow[],
): readonly UsageSlot[] {
  if (!alwaysAnswers(account.driver)) {
    return windows.map((window) => ({
      key: `${window.kind}:${window.id}`,
      kind: "other" as const,
      window,
    }));
  }
  const main = SLOT_KINDS.map((kind) => ({
    key: kind,
    kind,
    window: windows.find((window) => window.kind === kind && !isScoped(window)) ?? null,
  }));
  const shown = new Set(main.map((slot) => slot.window));
  return [
    ...main,
    ...windows
      .filter((window) => !shown.has(window))
      .map((window) => ({
        key: `${window.kind}:${window.id}`,
        kind: "other" as const,
        window,
      })),
  ];
}

export type UsageTone = "error" | "warning" | null;

export function usageTone(usedPercent: number): UsageTone {
  if (usedPercent >= 90) return "error";
  if (usedPercent >= 80) return "warning";
  return null;
}

/** Idle accounts are read every 15 minutes on a 5-minute timer; older than this, a check failed. */
const STALE_READING_MS = 25 * 60_000;

const isPastReset = ({ state }: UsageAccount, now: number) =>
  state.kind === "ready" && state.windows.some((window) => hasReset(window, now));

/** Identifies a reading, so an unchanged one after a check shows that the check failed. */
export const readingStamp = ({ state, limits }: UsageAccount): string =>
  state.kind === "ready" ? state.checkedAt : (limits?.checkedAt ?? "");

export interface UsageCheckRun {
  /** The reading when the check started. A newer one ends it. */
  readonly reading: string;
  readonly automatic: boolean;
}

export interface UsageCheckStatus {
  readonly checking: boolean;
  /** The last check brought nothing, so any reading shown is from before it. */
  readonly failed: boolean;
  readonly old: boolean;
}

export function usageCheckStatus(
  account: UsageAccount,
  checks: {
    readonly run: UsageCheckRun | undefined;
    /** The reading a user's check left unchanged. */
    readonly unansweredReading: string | undefined;
  },
  clientNow: number,
): UsageCheckStatus {
  const { state } = account;
  const now = accountNow(account, clientNow);
  const reading = readingStamp(account);
  const running = checks.run?.reading === reading ? checks.run : undefined;
  const failed =
    state.kind === "failed" ||
    (state.kind === "ready" && state.renewalFailed) ||
    checks.unansweredReading === reading;
  const old = state.kind === "ready" && now - Date.parse(state.checkedAt) >= STALE_READING_MS;
  // An automatic check often finds that a reading is recent enough, so it only shows when it isn't.
  const checking =
    state.kind === "checking" ||
    (running !== undefined && (!running.automatic || failed || old || isPastReset(account, now)));
  return { checking, failed: failed && !checking, old };
}

/** Accounts to ask for a new reading because a window has reset since the last one. */
export function accountsPastReset(accounts: readonly UsageAccount[], clientNow: number) {
  return accounts.filter(
    (account) =>
      account.checkInstanceId !== null && isPastReset(account, accountNow(account, clientNow)),
  );
}
