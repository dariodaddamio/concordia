import {
  isProviderAvailable,
  PROVIDER_DISPLAY_NAMES,
  type ServerProvider,
  type ServerProviderUsageLimits,
  type ServerProviderUsageWindow,
  type UsageLimitSourceSnapshot,
} from "@concordia/contracts";
import {
  planUsageWindows,
  sortUsageWindows,
  windowLimitsModel,
} from "@concordia/shared/usageLimits";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import * as ProviderRegistry from "../../../provider/ProviderRegistry.ts";
import * as UsageLimitSources from "../../../usage/UsageLimitSources.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { type AccountLimits, UsageToolkit } from "./tools.ts";

type Driver = ServerProvider["driver"];

/** Agents may ask often, and providers refuse accounts that are read too often. */
const REFRESH_AFTER_MS = 60_000;

const hasPlanWindows = (driver: Driver) => driver === "codex" || driver === "claudeAgent";

function meterName(driver: Driver | undefined, window: ServerProviderUsageWindow): string {
  if (driver === undefined || !hasPlanWindows(driver)) return window.label;
  if (window.kind === "session") {
    return `${Math.round((window.windowDurationMins ?? 300) / 60)}-hour`;
  }
  if (window.kind === "weekly" && window.label !== "Weekly") return `${window.label} weekly`;
  return window.label;
}

const hasReset = (window: Pick<ServerProviderUsageWindow, "resetsAt">, now: number) =>
  window.resetsAt !== undefined && Date.parse(window.resetsAt) <= now;

const meters = (
  driver: Driver | undefined,
  windows: ReadonlyArray<ServerProviderUsageWindow>,
  now: number,
): AccountLimits["meters"] =>
  windows.map((window) => ({
    name: meterName(driver, window),
    kind: window.kind,
    usedPercent: window.usedPercent,
    ...(window.resetsAt === undefined ? {} : { resetsAt: window.resetsAt }),
    ...(hasReset(window, now) ? { resetSinceCheck: true as const } : {}),
  }));

function blockOf(
  driver: Driver,
  limits: ServerProviderUsageLimits,
  now: number,
): AccountLimits["blocked"] {
  // Other drivers' windows are pools of models, so one that is used up leaves the rest working.
  if (!hasPlanWindows(driver) || limits.extraUsage === true) return undefined;
  const spent = planUsageWindows(driver, limits.windows).filter(
    (window) =>
      (window.kind === "session" || window.kind === "weekly" || driver === "codex") &&
      window.usedPercent >= 100 &&
      window.modelIds === undefined &&
      windowLimitsModel(window, null) &&
      !hasReset(window, now),
  );
  if (spent.length === 0) return undefined;
  const last = spent.reduce((latest, window) =>
    window.resetsAt === undefined ||
    (latest.resetsAt !== undefined && Date.parse(window.resetsAt) > Date.parse(latest.resetsAt))
      ? window
      : latest,
  );
  return { by: meterName(driver, last), until: last.resetsAt ?? null };
}

function resetsOf(limits: ServerProviderUsageLimits, now: number): AccountLimits["resets"] {
  const credits = limits.resetCredits;
  if (credits === undefined) return undefined;
  const all = credits.options?.map((option) => ({
    name: option.label,
    left: option.availableCount,
    expiresAt: option.expiresAt,
  })) ?? [{ name: "Reset", left: credits.availableCount, expiresAt: credits.nextExpiresAt }];
  const usable = all.filter(
    ({ left, expiresAt }) => left > 0 && (expiresAt === undefined || Date.parse(expiresAt) > now),
  );
  return usable.length === 0
    ? undefined
    : usable.map(({ expiresAt, ...reset }) => ({
        ...reset,
        ...(expiresAt === undefined ? {} : { expiresAt }),
      }));
}

function reading(driver: Driver, limits: ServerProviderUsageLimits | undefined, now: number) {
  if (limits === undefined) {
    return {
      status: hasPlanWindows(driver) ? ("checking" as const) : ("unsupported" as const),
      meters: [],
    };
  }
  const status = limits.needsUsageAccess
    ? ("needs_access" as const)
    : limits.unavailable?.reason === "unsupported"
      ? ("unsupported" as const)
      : limits.unavailable !== undefined && limits.windows.length === 0
        ? ("failed" as const)
        : ("ready" as const);
  const blocked = blockOf(driver, limits, now);
  const resets = resetsOf(limits, now);
  return {
    status,
    checkedAt: limits.checkedAt,
    ...(limits.failedCheckAt === undefined ? {} : { failedCheckAt: limits.failedCheckAt }),
    meters: meters(driver, sortUsageWindows(driver, limits.windows), now),
    ...(blocked === undefined ? {} : { blocked }),
    ...(resets === undefined ? {} : { resets }),
    ...(limits.usageCredits === undefined ? {} : { credits: limits.usageCredits }),
    ...(limits.extraUsage === undefined ? {} : { extraUsage: limits.extraUsage }),
  };
}

function loginOf({ driver, auth, usageLimits }: ServerProvider): string | null {
  const email = auth.email?.trim().toLowerCase();
  if (email) return JSON.stringify([driver, email, auth.workspaceId ?? null]);
  return usageLimits?.credentialFingerprint
    ? JSON.stringify([driver, usageLimits.credentialFingerprint])
    : null;
}

const isListed = (provider: ServerProvider) =>
  provider.enabled &&
  provider.installed &&
  isProviderAvailable(provider) &&
  provider.auth.status !== "unauthenticated";

const planOf = (plan: string | undefined) => (plan === undefined ? {} : { plan });

/** The accounts of Usage > Limits, without the e-mail addresses that page blurs. */
function accountLimits(
  allProviders: ReadonlyArray<ServerProvider>,
  sources: ReadonlyArray<UsageLimitSourceSnapshot>,
  now: number,
): ReadonlyArray<AccountLimits> {
  const providers = allProviders.filter(isListed);
  return [
    ...providers.map((provider): AccountLimits => {
      const login = loginOf(provider);
      const sameLoginAs = providers
        .filter((other) => other !== provider && login !== null && loginOf(other) === login)
        .map((other) => other.instanceId);
      return {
        providerInstanceId: provider.instanceId,
        name:
          provider.displayName?.trim() ||
          PROVIDER_DISPLAY_NAMES[provider.driver] ||
          provider.driver,
        driverKind: provider.driver,
        ...planOf(provider.auth.label),
        ...(sameLoginAs.length === 0 ? {} : { sameLoginAs }),
        ...reading(provider.driver, provider.usageLimits, now),
      };
    }),
    ...sources.flatMap((source) => [
      ...source.accounts.map((account, index): AccountLimits => ({
        source: source.label,
        name: `${PROVIDER_DISPLAY_NAMES[account.driver] ?? account.driver} #${index + 1}`,
        driverKind: account.driver,
        ...planOf(account.plan),
        ...reading(account.driver, account.usageLimits, now),
      })),
      ...(source.quotaAccounts ?? []).map((account): AccountLimits => ({
        ...(account.providerInstanceId === undefined
          ? {}
          : { providerInstanceId: account.providerInstanceId }),
        source: source.label,
        name: account.label,
        status: "ready",
        checkedAt: source.checkedAt,
        meters: meters(undefined, account.windows, now),
      })),
    ]),
  ];
}

const refreshLimits = Effect.fn("UsageToolkit.refreshLimits")(function* () {
  const registry = yield* ProviderRegistry.ProviderRegistry;
  const sources = yield* UsageLimitSources.UsageLimitSources;
  const now = DateTime.toEpochMillis(yield* DateTime.now);
  const isOld = (checkedAt: string | undefined) =>
    checkedAt === undefined || now - Date.parse(checkedAt) >= REFRESH_AFTER_MS;
  const providers = (yield* registry.getProviders).filter(
    (provider) => isListed(provider) && isOld(provider.usageLimits?.checkedAt),
  );
  const refreshSources = (yield* sources.current).some(({ checkedAt }) => isOld(checkedAt));
  yield* Effect.all(
    [
      ...providers.map(({ instanceId }) =>
        registry.refreshUsageLimits(instanceId, { fresh: true }),
      ),
      ...(refreshSources ? [sources.refresh] : []),
    ],
    { concurrency: "unbounded", discard: true },
  );
});

export const layer = McpToolAccess.toLayer(UsageToolkit, {
  usage_limits_read: McpToolAccess.reads(({ refresh }) =>
    Effect.gen(function* () {
      const registry = yield* ProviderRegistry.ProviderRegistry;
      const sources = yield* UsageLimitSources.UsageLimitSources;
      // A provider that answers late keeps its last reading, whose `checkedAt` shows its age.
      if (refresh === true) yield* refreshLimits().pipe(Effect.timeoutOption("20 seconds"));
      const now = yield* DateTime.now;
      return {
        now: DateTime.formatIso(now),
        accounts: accountLimits(
          yield* registry.getProviders,
          yield* sources.current,
          DateTime.toEpochMillis(now),
        ),
      };
    }),
  ),
});
