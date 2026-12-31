import {
  type AccountRole,
  defaultInstanceIdForDriver,
  isRuntimeModeAbove,
  type ModelSelection,
  NO_STAND_IN,
  type OrchestrationV2AccountRouting,
  ProviderDriverKind,
  ProviderInstanceId,
  resolveProjectProviderInstanceEnabled,
  RuntimeMode,
  type ServerProvider,
  type ServerSettings,
} from "@concordia/contracts";

import { accountRole } from "./accountRoles.ts";
import { defaultStandIn, modelOf, withNearestEffort } from "./modelStandIns.ts";

/** The failure of a run that never started, because its account was known to be used up. */
export const HELD_LAUNCH_CODE = "account_limit_before_start";

type OrderSettings = Pick<
  ServerSettings,
  "accountSwitchOrder" | "providerInstances" | "projectSettingsOverrides"
>;

const isDriver = (settings: OrderSettings, id: ProviderInstanceId, driver: ProviderDriverKind) =>
  settings.providerInstances[id]?.driver === driver ||
  (!Object.hasOwn(settings.providerInstances, id) && id === defaultInstanceIdForDriver(driver));

/** The providers whose accounts say how they are paid, so chats may go on with them unasked. */
export const ACCOUNT_SWITCH_DRIVERS = [
  ProviderDriverKind.make("claudeAgent"),
  ProviderDriverKind.make("codex"),
];

/**
 * The order of a driver's own chats: the person's, or every account of the driver while nobody has
 * changed it. An empty list is a choice.
 */
export function accountOrder(
  settings: OrderSettings,
  driver: ProviderDriverKind,
): ReadonlyArray<ProviderInstanceId> {
  const saved = settings.accountSwitchOrder[driver];
  if (saved !== undefined) return saved;
  if (!ACCOUNT_SWITCH_DRIVERS.includes(driver)) return [];
  return [
    defaultInstanceIdForDriver(driver),
    ...Object.keys(settings.providerInstances).map((id) => ProviderInstanceId.make(id)),
  ].filter(
    (id, index, ids) =>
      ids.indexOf(id) === index &&
      isDriver(settings, id, driver) &&
      settings.providerInstances[id]?.accountSetup !== "open" &&
      resolveProjectProviderInstanceEnabled(settings, null, id),
  );
}

/** Every list, with the ones nobody has changed. */
export const accountOrders = (settings: OrderSettings): ServerSettings["accountSwitchOrder"] => ({
  ...Object.fromEntries(
    ACCOUNT_SWITCH_DRIVERS.map((driver) => [driver, accountOrder(settings, driver)]),
  ),
  ...settings.accountSwitchOrder,
});

/**
 * The accounts that can take over from an account of `driver`, first one first. The driver's own
 * list decides. Accounts it leaves out follow: those of the same driver, then the others.
 */
export function accountSwitchOrderFor(
  settings: OrderSettings,
  driver: ProviderDriverKind,
): ReadonlyArray<ProviderInstanceId> {
  const all = Object.values(accountOrders(settings)).flat();
  return [
    ...new Set([
      ...accountOrder(settings, driver),
      ...all.filter((id) => isDriver(settings, id, driver)),
      ...all,
    ]),
  ];
}

/**
 * Whether work on an account can cost no more than its plan. A chat goes to an account by itself
 * only then; what a provider leaves open counts as paid by use.
 */
export const paidByPlan = (provider: Pick<ServerProvider, "auth" | "usageLimits">): boolean =>
  provider.auth.billing === "subscription" && provider.usageLimits?.extraUsage === false;

/**
 * The mode a chat runs in on an account: its own, or Supervised where the account does not offer
 * that, or else the broadest one below its own. Null when it offers none of them, because anything
 * else would allow more than the person did.
 */
export function modeOnAccount(
  { supportedRuntimeModes: modes }: Pick<ServerProvider, "supportedRuntimeModes">,
  mode: RuntimeMode,
): RuntimeMode | null {
  if (modes === undefined || modes.length === 0 || modes.includes(mode)) return mode;
  if (modes.includes("approval-required")) return "approval-required";
  return (
    RuntimeMode.literals.findLast(
      (offered) => modes.includes(offered) && !isRuntimeModeAbove(offered, mode),
    ) ?? null
  );
}

type AtLimitSettings = Pick<
  ServerSettings,
  "accountSwitchAtLimit" | "accountSwitchOtherProviderOnly"
>;

/** What a chat does at a limit, in the order a person is offered it. */
export const AT_LIMIT_CHOICES = ["next-account", "other-provider", "wait"] as const;
export type AtLimitChoice = (typeof AT_LIMIT_CHOICES)[number];

/** How each choice is stored. A version without the third one reads it as "wait". */
export const AT_LIMIT_SETTINGS: Readonly<Record<AtLimitChoice, AtLimitSettings>> = {
  "next-account": { accountSwitchAtLimit: true, accountSwitchOtherProviderOnly: false },
  "other-provider": { accountSwitchAtLimit: false, accountSwitchOtherProviderOnly: true },
  wait: { accountSwitchAtLimit: false, accountSwitchOtherProviderOnly: false },
};

/** Whether a person ever chose what happens at a limit. */
export const atLimitDecided = (settings: AtLimitSettings): boolean =>
  settings.accountSwitchOtherProviderOnly || settings.accountSwitchAtLimit !== null;

interface AccountOf {
  readonly instanceId: ProviderInstanceId;
  readonly driver: ProviderDriverKind | undefined;
}

/** The role rules alone: work never changes role, and with a role it stays inside its provider. */
export function sharesRole(
  settings: Pick<ServerSettings, "accountRoles">,
  from: { readonly role: AccountRole | undefined; readonly driver: ProviderDriverKind | undefined },
  to: { readonly instanceId: ProviderInstanceId; readonly driver: ProviderDriverKind },
): boolean {
  return (
    accountRole(settings, to.instanceId) === from.role &&
    (from.role === undefined || from.driver === to.driver)
  );
}

/** Whether a chat may go on under an account by itself: the role rules and the choice at a limit. */
export function canTakeOver(
  settings: Pick<ServerSettings, "accountRoles" | "accountSwitchOtherProviderOnly">,
  from: {
    readonly role: AccountRole | undefined;
    readonly driver: ProviderDriverKind | undefined;
    /**
     * The accounts the chat left before this one. Without them a chat could reach a second account
     * of its first provider by way of another provider.
     */
    readonly left?: ReadonlyArray<AccountOf>;
  },
  to: { readonly instanceId: ProviderInstanceId; readonly driver: ProviderDriverKind },
): boolean {
  if (!sharesRole(settings, from, to)) return false;
  if (!settings.accountSwitchOtherProviderOnly) return true;
  return (
    from.driver !== undefined &&
    from.driver !== to.driver &&
    (from.left ?? []).every(
      ({ instanceId, driver }) =>
        instanceId === to.instanceId || (driver !== undefined && driver !== to.driver),
    )
  );
}

/** The accounts a chat left at a limit, for `canTakeOver`. */
export function accountsLeft(
  {
    settings,
    providers,
  }: {
    readonly settings: Pick<ServerSettings, "providerInstances">;
    readonly providers: ReadonlyArray<Pick<ServerProvider, "instanceId" | "driver">>;
  },
  routing: OrchestrationV2AccountRouting | null | undefined,
  usedInstanceIds: ReadonlyArray<ProviderInstanceId> = [],
): ReadonlyArray<AccountOf> {
  const home = routing?.home?.modelSelection.instanceId;
  return [...new Set([...(home === undefined ? [] : [home]), ...usedInstanceIds])].map(
    (instanceId) => ({
      instanceId,
      driver:
        providers.find((entry) => entry.instanceId === instanceId)?.driver ??
        settings.providerInstances[instanceId]?.driver,
    }),
  );
}

export const offers = (provider: Pick<ServerProvider, "models">, model: string) =>
  provider.models.some((entry) => entry.slug === model || entry.aliases?.includes(model) === true);

/**
 * The model a chat runs on another account: its own, the person's stand-in, or between providers
 * the default one. Null when there is none, or when the person wants none and `byHand` is unset.
 */
function modelOnAccount(
  settings: Pick<ServerSettings, "accountSwitchModels">,
  model: string,
  driver: ProviderDriverKind | undefined,
  target: Pick<ServerProvider, "driver" | "models">,
  { byHand = false }: { readonly byHand?: boolean } = {},
): string | null {
  if (driver === target.driver && offers(target, model)) return model;
  const standIn = settings.accountSwitchModels[target.driver]?.[model];
  if (standIn !== undefined && !(byHand && standIn === NO_STAND_IN))
    return standIn !== NO_STAND_IN && offers(target, standIn) ? standIn : null;
  if (driver === undefined || driver === target.driver) return null;
  const known = defaultStandIn(model, target)?.slug;
  if (known !== undefined || !byHand) return known ?? null;
  // A person who picks the account sees the model, so its provider's own default will do.
  return (target.models.find((entry) => entry.isDefault) ?? target.models[0])?.slug ?? null;
}

/** The chat's selection on another account, at the effort nearest to its own, or null. */
export function selectionOnAccount(
  {
    settings,
    providers,
  }: {
    readonly settings: Pick<ServerSettings, "accountSwitchModels" | "providerInstances">;
    readonly providers: ReadonlyArray<ServerProvider>;
  },
  selection: ModelSelection,
  target: ServerProvider,
  options: {
    /** The provider of the selection's account, when only the caller still knows it. */
    readonly removedDriver?: ProviderDriverKind | undefined;
    readonly byHand?: boolean;
  } = {},
): ModelSelection | null {
  const { instanceId } = target;
  const driver =
    providers.find((entry) => entry.instanceId === selection.instanceId)?.driver ??
    settings.providerInstances[selection.instanceId]?.driver ??
    options.removedDriver;
  const model = modelOnAccount(settings, selection.model, driver, target, options);
  if (model === null) return null;
  if (model === selection.model && driver === target.driver) return { ...selection, instanceId };
  return withNearestEffort(
    selection,
    modelOf(providers, driver, selection.model),
    { instanceId, model },
    modelOf([target], target.driver, model),
  );
}

/** On once at least two accounts that are turned on are in the orders. */
function accountSwitchDefault(settings: OrderSettings): boolean {
  const accounts = new Set(Object.values(accountOrders(settings)).flat());
  return (
    [...accounts].filter((id) => resolveProjectProviderInstanceEnabled(settings, null, id))
      .length >= 2
  );
}

export function atLimitChoice(settings: OrderSettings & AtLimitSettings): AtLimitChoice {
  if (settings.accountSwitchOtherProviderOnly) return "other-provider";
  return (settings.accountSwitchAtLimit ?? accountSwitchDefault(settings))
    ? "next-account"
    : "wait";
}

/** Whether chats go on with some other account by themselves. */
export const accountSwitchEnabled = (settings: OrderSettings & AtLimitSettings): boolean =>
  atLimitChoice(settings) !== "wait";
