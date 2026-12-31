import {
  type AccountRole,
  type ChatAttachment,
  defaultInstanceIdForDriver,
  isDelegatedAppThread,
  isProviderAvailable,
  type OrchestrationV2AppThread,
  type OrchestrationV2ProviderFailure,
  type OrchestrationV2Run,
  type ModelSelection,
  type OrchestrationV2AccountWait,
  type OrchestratorMcpTarget,
  PROVIDER_DISPLAY_NAMES,
  type ProviderDriverKind,
  type ProviderInstanceId,
  resolveProjectProviderInstanceEnabled,
  type RuntimeMode,
  type ServerProvider,
  type ServerSettings,
} from "@concordia/contracts";
import { accountRole, accountRules } from "@concordia/shared/accountRoles";
import {
  accountsLeft,
  accountSwitchEnabled,
  accountSwitchOrderFor,
  canTakeOver,
  HELD_LAUNCH_CODE,
  modeOnAccount,
  offers,
  paidByPlan,
  selectionOnAccount,
  sharesRole,
} from "@concordia/shared/accountSwitch";
import { modelOf } from "@concordia/shared/modelStandIns";
import {
  exhaustedUsageWindow,
  planUsageWindows,
  windowLimitsModel,
} from "@concordia/shared/usageLimits";
import { makeProviderFailure } from "@concordia/provider-core/server/failure";
import { handoffBudget } from "@concordia/provider-core/server/handoffBudget";
import * as DateTime from "effect/DateTime";

import type { LaunchHold } from "./DelegateLaunches.ts";
import type { AccountSwitchCandidate, ActiveAccountLimit } from "./ProjectionStore.ts";
import { limitResumePlan, UNKNOWN_RESET_HOLD_MS } from "./usageLimitRecovery.ts";

export interface AccountsNow {
  readonly settings: ServerSettings;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly limits: ReadonlyArray<ActiveAccountLimit>;
  readonly nowMs: number;
}

export type AccountSwitchDecision =
  | { readonly type: "none" }
  | {
      readonly type: "go";
      readonly modelSelection: ModelSelection;
      readonly fromLabel: string;
      readonly toLabel: string;
      readonly usedInstanceIds: ReadonlyArray<ProviderInstanceId>;
      /** What the chat did not keep: its model, or its mode where only a stricter one is offered. */
      readonly toModel?: string;
      readonly runtimeMode?: RuntimeMode;
    }
  | {
      readonly type: "wait";
      readonly wait: OrchestrationV2AccountWait;
      /** When to look again, for a chat that goes on by itself. */
      readonly recheckAtMs: number | null;
    };

const none = { type: "none" } as const;

export function accountLabel(
  providers: ReadonlyArray<ServerProvider>,
  instanceId: ProviderInstanceId,
): string {
  const provider = providers.find((candidate) => candidate.instanceId === instanceId);
  return (
    provider?.displayName ??
    (provider === undefined ? undefined : PROVIDER_DISPLAY_NAMES[provider.driver]) ??
    instanceId
  );
}

const sameLogin = (left: ServerProvider | undefined, right: ServerProvider) =>
  left !== undefined &&
  left.driver === right.driver &&
  left.auth.email !== undefined &&
  left.auth.email === right.auth.email &&
  left.auth.workspaceId === right.auth.workspaceId &&
  left.auth.profileId === right.auth.profileId;

/** Null while the account can work; otherwise when it can again, if a provider said. */
function accountLimit(
  { providers, limits, nowMs }: Omit<AccountsNow, "settings">,
  provider: ServerProvider,
  model: string,
  { trustUsage = false }: { readonly trustUsage?: boolean } = {},
): { readonly untilMs: number | null; readonly heldUntilMs: number } | null {
  const ends: Array<number | null> = [];
  let heldUntilMs = nowMs;
  const window = exhaustedUsageWindow(provider, nowMs, model);
  // Credits or an early reset can free an account before the time its limit named.
  const usage = provider.usageLimits;
  const freeSinceMs =
    trustUsage && window === undefined && !usage?.unavailable && usage?.windows.length
      ? Date.parse(usage.checkedAt)
      : 0;
  for (const limit of limits) {
    if (limit.scope === "model" && limit.model !== model) continue;
    if (
      limit.instanceId !== provider.instanceId &&
      // Two folders signed in as one person share that person's limit.
      !sameLogin(
        providers.find((entry) => entry.instanceId === limit.instanceId),
        provider,
      )
    )
      continue;
    if (Date.parse(limit.limitedAt) < freeSinceMs) continue;
    const reset = limit.resetAt === null ? null : Date.parse(limit.resetAt);
    ends.push(reset);
    heldUntilMs = Math.max(
      heldUntilMs,
      reset ?? Date.parse(limit.limitedAt) + UNKNOWN_RESET_HOLD_MS,
    );
  }
  if (window !== undefined) {
    const reset = window.resetsAt === undefined ? null : Date.parse(window.resetsAt);
    ends.push(reset);
    heldUntilMs = Math.max(heldUntilMs, reset ?? nowMs + UNKNOWN_RESET_HOLD_MS);
  }
  if (ends.length === 0) return null;
  const known = ends.filter((end): end is number => end !== null);
  return { untilMs: known.length === ends.length ? Math.max(...known) : null, heldUntilMs };
}

/** The parts of a chat that an account must be able to take. */
type MovingChat = Pick<
  AccountSwitchCandidate["thread"],
  "projectId" | "interactionMode" | "runtimeMode"
>;

/** The account when it is ready to run this chat, its limit aside. */
function usableAccount(
  { settings, providers }: AccountsNow,
  thread: MovingChat,
  instanceId: ProviderInstanceId,
  signIns: ReadonlyArray<ServerProvider["auth"]["status"]> = ["authenticated"],
): ServerProvider | null {
  const provider = providers.find((entry) => entry.instanceId === instanceId);
  if (
    provider === undefined ||
    !provider.enabled ||
    !provider.installed ||
    !isProviderAvailable(provider) ||
    !signIns.includes(provider.auth.status) ||
    !resolveProjectProviderInstanceEnabled(settings, thread.projectId, instanceId) ||
    modeOnAccount(provider, thread.runtimeMode) === null ||
    // Without a plan mode the chat would start to edit files.
    (thread.interactionMode === "plan" && provider.showInteractionModeToggle === false)
  )
    return null;
  return provider;
}

/** Room for a whole map of the usual size, in the pessimistic units of `handoffBudget`. */
const MAP_ALLOWANCE = 8_000;

/** Whether a model has room for the map of a chat beside what a person sent in this turn. */
export function handoffFits(
  sent: ReadonlyArray<{
    readonly text: string;
    readonly attachments: ReadonlyArray<ChatAttachment>;
  }>,
  target: Pick<ServerProvider, "driver" | "models">,
  model: string,
): boolean {
  return (
    handoffBudget({
      tokenCap: MAP_ALLOWANCE,
      userText: sent.map(({ text }) => text).join("\n"),
      attachments: sent.flatMap(({ attachments }) => attachments),
      nativeContextEstimate: 0,
      modelContextWindow: modelOf([target], target.driver, model)?.contextWindowTokens,
    }) >= MAP_ALLOWANCE
  );
}

/** The failure of a run whose account is out until the hold ends, as if the provider refused it. */
export function heldLaunchFailure(
  accounts: Omit<AccountsNow, "settings">,
  run: Pick<OrchestrationV2Run, "providerInstanceId" | "modelSelection">,
  hold: LaunchHold,
): OrchestrationV2ProviderFailure {
  const provider = accounts.providers.find((entry) => entry.instanceId === run.providerInstanceId);
  // Only a limit that a provider named may spend another account. Behind any other hold the chat
  // waits for its own.
  const named =
    provider !== undefined && accountLimit(accounts, provider, run.modelSelection.model) !== null;
  return {
    ...makeProviderFailure({
      class: "usage_limit",
      code: HELD_LAUNCH_CODE,
      message: `${accountLabel(accounts.providers, run.providerInstanceId)} has reached its usage limit, so this turn has not started.`,
      retryable: true,
      resetAt: DateTime.formatIso(DateTime.makeUnsafe(hold.untilMs)),
    }),
    ...(named ? { accountLimit: { signal: "launch.held", scope: hold.scope } } : {}),
  };
}

/** How much of its plan an account has left for this model, in percent; -1 where nobody knows. */
function roomLeft(provider: ServerProvider, model: string, nowMs: number): number {
  const used = planUsageWindows(provider.driver, provider.usageLimits?.windows ?? [])
    .filter((window) => window.id !== "monthly_spend" && windowLimitsModel(window, model))
    .map(({ usedPercent, resetsAt }) =>
      resetsAt !== undefined && Date.parse(resetsAt) <= nowMs ? 0 : (usedPercent ?? 0),
    );
  return used.length === 0 ? -1 : 100 - Math.max(...used);
}

interface CloudAgentAccountChoice {
  readonly instanceId: ProviderInstanceId;
  readonly label: string;
  /** Absent leaves it to the cloud. */
  readonly model?: string;
}

/**
 * The Claude account that a chat's cloud agent starts on: the one it names, else the Worker with
 * the most room, else its own. A text says why there is none.
 */
export function accountForCloudAgent(
  accounts: AccountsNow,
  thread: MovingChat,
  selection: ModelSelection,
  asked: Pick<OrchestratorMcpTarget, "providerInstanceId" | "driverKind" | "model"> = {},
): CloudAgentAccountChoice | string {
  const { settings, providers, nowMs } = accounts;
  const isClaude = (instanceId: ProviderInstanceId) =>
    providers.find((entry) => entry.instanceId === instanceId)?.driver === "claudeAgent";
  const named = asked.providerInstanceId;
  if (
    (asked.driverKind !== undefined && asked.driverKind !== "claudeAgent") ||
    (named !== undefined &&
      providers.some((entry) => entry.instanceId === named) &&
      !isClaude(named))
  )
    return "Only Claude has cloud agents. Name a Claude account, or leave the cloud out for another provider.";
  const choose = (instanceId: ProviderInstanceId) => {
    const provider = usableAccount(accounts, thread, instanceId, ["authenticated", "unknown"]);
    if (provider === null || (asked.model !== undefined && !offers(provider, asked.model)))
      return null;
    const model = asked.model ?? selectionOnAccount(accounts, selection, provider)?.model;
    return {
      provider,
      choice: {
        instanceId,
        label: accountLabel(providers, instanceId),
        ...(model === undefined ? {} : { model }),
      } satisfies CloudAgentAccountChoice,
    };
  };
  const unusable = (instanceId: ProviderInstanceId) =>
    `${accountLabel(providers, instanceId)} (${instanceId}) cannot start one: it is not signed in, not turned on for this project${asked.model === undefined ? "" : `, or does not offer the model ${asked.model}`}.`;
  if (named !== undefined) return choose(named)?.choice ?? unusable(named);
  const workers = providers.flatMap(({ instanceId }) => {
    if (
      !isClaude(instanceId) ||
      accountRole(settings, instanceId) !== "worker" ||
      settings.providerInstances[instanceId]?.usageAccess !== "allowed"
    )
      return [];
    const chosen = choose(instanceId);
    const model = chosen?.choice.model ?? "";
    return chosen === null || accountLimit(accounts, chosen.provider, model) !== null
      ? []
      : [{ choice: chosen.choice, room: roomLeft(chosen.provider, model, nowMs) }];
  });
  const [best] = workers.toSorted((left, right) => right.room - left.room);
  if (best !== undefined) return best.choice;
  const own = selection.instanceId;
  if (isClaude(own)) return choose(own)?.choice ?? unusable(own);
  return "No Claude account can take it: no Worker is signed in, allows usage access and has usage left, and this chat does not run on Claude. Name an account in target.providerInstanceId, or ask the user to look at Settings > Accounts & limits.";
}

/** The accounts that could take this chat's turn now. One that a person took out is not offered. */
export function freeAccounts(
  accounts: AccountsNow,
  thread: MovingChat & Pick<AccountSwitchCandidate["thread"], "accountRouting">,
  selection: ModelSelection,
) {
  const { settings, providers } = accounts;
  const driver = providers.find((entry) => entry.instanceId === selection.instanceId)?.driver;
  const order = driver === undefined ? [] : accountSwitchOrderFor(settings, driver);
  const from = {
    role: accountRole(settings, selection.instanceId),
    driver,
    left: accountsLeft(accounts, thread.accountRouting),
  };
  return providers.flatMap((candidate) => {
    const { instanceId } = candidate;
    if (instanceId === selection.instanceId || !canTakeOver(settings, from, candidate)) return [];
    if (order.length > 0 && !order.includes(instanceId)) return [];
    // An agent reads this list, and only a person may spend money beyond a plan.
    if (!paidByPlan(candidate)) return [];
    const provider = usableAccount(accounts, thread, instanceId);
    const target = provider && selectionOnAccount(accounts, selection, provider);
    return target && accountLimit(accounts, provider, target.model) === null
      ? [
          {
            providerInstanceId: instanceId,
            label: accountLabel(providers, instanceId),
            model: target.model,
          },
        ]
      : [];
  });
}

/**
 * The account that gets the work a chat hands on without naming one, or null for the chat's own.
 * One at its limit is still better than an account of another role: the task waits there and moves
 * on among accounts of its role.
 */
export function accountForHandedOnWork(
  accounts: AccountsNow,
  thread: MovingChat,
  selection: ModelSelection,
  asked: {
    readonly driver?: ProviderDriverKind | undefined;
    readonly model?: string | undefined;
  } = {},
): ModelSelection | null {
  const { settings, providers } = accounts;
  const role = accountRules(settings, selection.instanceId).workGoesTo;
  const own = providers.find((entry) => entry.instanceId === selection.instanceId)?.driver;
  const driver = asked.driver ?? own;
  if (role === null || driver === undefined) return null;
  const order = [
    ...accountSwitchOrderFor(settings, driver),
    ...providers.map(({ instanceId }) => instanceId),
  ];
  const options = [...new Set(order)].flatMap((instanceId) => {
    const provider = usableAccount(accounts, thread, instanceId);
    if (provider === null || !sharesRole(settings, { role, driver }, provider)) return [];
    const model = asked.model ?? (driver === own ? undefined : provider.models[0]?.slug);
    const target =
      model === undefined
        ? selectionOnAccount(accounts, selection, provider)
        : offers(provider, model)
          ? { ...(driver === own ? selection : { model }), instanceId }
          : null;
    return target === null
      ? []
      : [
          {
            target,
            free: accountLimit(accounts, provider, model ?? target.model) === null,
            paidByPlan: paidByPlan(provider),
          },
        ];
  });
  // The first one is the person's setup, however it is paid. A limit must not lead to another
  // account that costs more than its plan, or to a second one where the person wants none.
  const others = !settings.accountSwitchOtherProviderOnly;
  return (
    (
      options.find(
        ({ free, paidByPlan }, index) => free && (index === 0 || (others && paidByPlan)),
      ) ?? options[0]
    )?.target ?? null
  );
}

/**
 * Whether a run that ended before its start, because its account was used up, starts later by
 * itself. It does until a person says no; the workers that go on with it act on the same fields.
 */
export function heldLaunchGoesOn(
  thread: OrchestrationV2AppThread,
  run: Pick<OrchestrationV2Run, "id">,
  failure: OrchestrationV2ProviderFailure | null,
): boolean {
  if (
    failure?.code !== HELD_LAUNCH_CODE ||
    thread.deletedAt !== null ||
    thread.archivedAt !== null ||
    thread.settledOverride === "settled"
  )
    return false;
  const { stoppedRunId, wait } = thread.accountRouting ?? {};
  const recovery = thread.limitRecovery?.runId === run.id ? thread.limitRecovery : undefined;
  if (stoppedRunId === run.id) return false;
  return (
    (wait?.runId === run.id && wait.resume) || (recovery?.autoResume ?? wait?.runId !== run.id)
  );
}

/**
 * The account a chat stopped on, as the switch rules see it. Its removal deletes its role, so a
 * chat that waits keeps both facts: without them it would be free to go to any account.
 */
function limitedAccount(
  { settings, providers }: Pick<AccountsNow, "settings" | "providers">,
  instanceId: ProviderInstanceId,
  wait: OrchestrationV2AccountWait | undefined,
): { readonly role: AccountRole | undefined; readonly driver: ProviderDriverKind | undefined } {
  const driver =
    providers.find((entry) => entry.instanceId === instanceId)?.driver ??
    settings.providerInstances[instanceId]?.driver;
  const removed =
    settings.providerInstances[instanceId] === undefined &&
    (driver === undefined || defaultInstanceIdForDriver(driver) !== instanceId);
  return removed && wait?.role !== undefined
    ? { role: wait.role, driver: wait.driver }
    : { role: accountRole(settings, instanceId), driver };
}

/** What a chat stopped by an account's limit does next. */
export function decideAccountSwitch(
  accounts: AccountsNow,
  { thread, run, failure, limitAttempt = 0 }: AccountSwitchCandidate,
  refused: ReadonlySet<ProviderInstanceId> = new Set(),
): AccountSwitchDecision {
  const { settings, providers, nowMs } = accounts;
  const from = run.providerInstanceId;
  const routing = thread.accountRouting ?? {};
  const wait = routing.wait?.runId === run.id ? routing.wait : undefined;
  const limitedAtMs = DateTime.toEpochMillis(run.completedAt ?? run.requestedAt);
  const plan = limitResumePlan({ resetAt: failure.resetAt, limitedAtMs, attempt: limitAttempt });
  // A task that never started owes its first try, whatever the setting says about later ones.
  const goesOn =
    plan !== null &&
    (settings.autoResumeLimitedThreads ||
      (failure.code === HELD_LAUNCH_CODE && isDelegatedAppThread(thread)));
  const resume = wait === undefined || wait.automatic === true ? goesOn : wait.resume;
  const resuming = wait !== undefined && resume;
  const recovery = thread.limitRecovery?.runId === run.id ? thread.limitRecovery : undefined;
  const choice = routing.choice?.runId === run.id ? routing.choice.instanceId : undefined;
  // A switch that a restart cut short left the chat on the next account with the same last run.
  const cutShort =
    routing.latest?.ofRunId === run.id && routing.latest.toInstanceId === thread.providerInstanceId;
  if (
    failure.accountLimit === undefined ||
    routing.stay === true ||
    !accountSwitchEnabled(settings) ||
    (thread.providerInstanceId !== from && !cutShort) ||
    (thread.handoff !== undefined && thread.handoff.state !== "failed") ||
    (routing.stoppedRunId === run.id && !resuming) ||
    // A person turned the automatic resume off. A chat that waits already asks before it goes on.
    (recovery !== undefined &&
      !recovery.autoResume &&
      recovery.automatic !== true &&
      recovery.snooze !== true &&
      wait === undefined) ||
    (choice === undefined &&
      recovery?.snooze !== true &&
      thread.snoozedUntil != null &&
      DateTime.toEpochMillis(thread.snoozedUntil) > nowMs)
  )
    return none;

  const { role, driver } = limitedAccount(accounts, from, wait);
  if (driver === undefined) return none;
  const left = accountsLeft(accounts, routing, run.accountSwitch?.usedInstanceIds);
  const onAccount = (provider: ServerProvider, byHand = false) =>
    provider.instanceId === from
      ? run.modelSelection
      : selectionOnAccount(accounts, run.modelSelection, provider, {
          removedDriver: driver,
          byHand,
        });
  const order = accountSwitchOrderFor(settings, driver).filter((id) =>
    providers.some(
      (entry) =>
        entry.instanceId === id &&
        canTakeOver(settings, { role, driver, left }, entry) &&
        // One of another provider that can never take this chat leaves nothing to wait for.
        (entry.driver === driver ||
          (paidByPlan(entry) &&
            entry.auth.status === "authenticated" &&
            onAccount(entry) !== null)),
    ),
  );
  const goTo = (provider: ServerProvider, selection: ModelSelection) => {
    const mode = modeOnAccount(provider, thread.runtimeMode);
    const model = modelOf([provider], provider.driver, selection.model);
    return {
      type: "go" as const,
      modelSelection: selection,
      fromLabel: accountLabel(providers, from),
      toLabel: accountLabel(providers, provider.instanceId),
      ...(selection.model === run.modelSelection.model && provider.driver === driver
        ? {}
        : { toModel: model?.name ?? selection.model }),
      ...(mode === null || mode === thread.runtimeMode ? {} : { runtimeMode: mode }),
    };
  };
  const chosen =
    choice === undefined || refused.has(choice) ? null : usableAccount(accounts, thread, choice);
  const chosenSelection = chosen === null ? null : onAccount(chosen, true);
  if (chosen !== null && chosenSelection !== null)
    return { ...goTo(chosen, chosenSelection), usedInstanceIds: [from] };
  // Without a role this chat stays an ordinary one at its limit. With one, it says what it waits for.
  if (role === undefined && !order.some((id) => id !== from)) return none;

  // Going on after a wait is the owner's choice, so every account counts again.
  const used = new Set(resuming ? [] : [...(run.accountSwitch?.usedInstanceIds ?? []), from]);
  const options = [...new Set([...order, from])].flatMap((id) => {
    const provider = refused.has(id) ? null : usableAccount(accounts, thread, id);
    // Money beyond a plan is a person's choice, also for an account they put in the order.
    const selection =
      provider === null || (id !== from && !paidByPlan(provider)) ? null : onAccount(provider);
    if (provider === null || selection === null) return [];
    const limit = accountLimit(accounts, provider, selection.model, { trustUsage: resuming });
    // Past its reported reset, or without a usable one, the account is tried less and less often.
    const retryAtMs =
      id === from && plan !== null && (limitAttempt > 0 || !plan.known) ? plan.atMs : 0;
    return [
      {
        id,
        provider,
        selection,
        limit:
          retryAtMs > Math.max(nowMs, limit?.untilMs ?? 0)
            ? { untilMs: retryAtMs, heldUntilMs: retryAtMs }
            : limit,
      },
    ];
  });
  const resetAtMs = failure.resetAt == null ? null : Date.parse(failure.resetAt);
  // The limit ended before anything acted on it, so there is no reason left to change accounts.
  const limitOver =
    resetAtMs !== null &&
    resetAtMs > limitedAtMs &&
    resetAtMs <= nowMs &&
    options.some((option) => option.id === from && option.limit === null);
  const next =
    (wait !== undefined || limitOver) && !resuming
      ? undefined
      : options.find((option) => option.limit === null && !used.has(option.id));
  if (next !== undefined) {
    return {
      ...goTo(next.provider, next.selection),
      usedInstanceIds: [...new Set([...used, from])],
    };
  }

  const opens = (option: (typeof options)[number]) =>
    option.limit === null ? limitedAtMs : (option.limit.untilMs ?? Number.POSITIVE_INFINITY);
  const roleOfWait = role === undefined ? {} : { role, driver };
  const first = options.toSorted((left, right) => opens(left) - opens(right))[0];
  if (first === undefined) {
    // The account it waited for is gone too, so the time it named no longer holds.
    return role === undefined || wait === undefined
      ? none
      : {
          type: "wait",
          wait: { ...wait, ...roleOfWait, resume, availableAt: null },
          recheckAtMs: null,
        };
  }
  const availableAtMs = opens(first);
  const availableAt = Number.isFinite(availableAtMs)
    ? DateTime.formatIso(DateTime.makeUnsafe(availableAtMs))
    : null;
  return {
    type: "wait",
    wait: {
      runId: run.id,
      instanceId: first.id,
      label: accountLabel(providers, first.id),
      availableAt,
      resume,
      ...(wait === undefined || wait.automatic === true ? { automatic: true } : {}),
      ...roleOfWait,
    },
    recheckAtMs: options.reduce<number | null>((earliest, { limit }) => {
      const at = limit?.heldUntilMs ?? nowMs;
      return earliest === null || at < earliest ? at : earliest;
    }, null),
  };
}

/** Past this share of a window an account has no room for a turn worth moving a chat for. */
const NEARLY_USED_PERCENT = 90;

/** The selection a new turn goes back to, when the owner chose that and the first account is free. */
export function accountToReturnTo(
  accounts: AccountsNow,
  thread: AccountSwitchCandidate["thread"],
): ModelSelection | null {
  const { home, latest, stay, goBack } = thread.accountRouting ?? {};
  if (
    !accountSwitchEnabled(accounts.settings) ||
    !(goBack ?? accounts.settings.accountSwitchReturn) ||
    stay === true ||
    home === undefined ||
    // A person picked another account since.
    latest?.toInstanceId !== thread.providerInstanceId ||
    home.modelSelection.instanceId === thread.providerInstanceId ||
    (home.resetAt !== null && Date.parse(home.resetAt) > accounts.nowMs)
  )
    return null;
  const provider = usableAccount(accounts, thread, home.modelSelection.instanceId);
  return provider !== null &&
    paidByPlan(provider) &&
    // Both accounts can be close to their limit, and then the chat would move every few turns.
    !provider.usageLimits?.windows.some(
      (window) =>
        window.usedPercent >= NEARLY_USED_PERCENT &&
        (window.resetsAt === undefined || Date.parse(window.resetsAt) > accounts.nowMs),
    ) &&
    canTakeOver(
      accounts.settings,
      limitedAccount(accounts, thread.providerInstanceId, undefined),
      provider,
    ) &&
    offers(provider, home.modelSelection.model) &&
    accountLimit(accounts, provider, home.modelSelection.model) === null
    ? home.modelSelection
    : null;
}
