import {
  type AccountRole,
  defaultInstanceIdForDriver,
  NO_STAND_IN,
  PROVIDER_DISPLAY_NAMES,
  ProviderDriverKind,
  ProviderInstanceId,
  resolveProjectProviderInstanceEnabled,
  type ServerProvider,
  type ServerSettings,
} from "@concordia/contracts";
import { accountRole } from "@concordia/shared/accountRoles";
import {
  ACCOUNT_SWITCH_DRIVERS,
  accountOrders,
  accountSwitchOrderFor,
  paidByPlan,
} from "@concordia/shared/accountSwitch";
import { defaultStandIn, modelOf, modelStrength } from "@concordia/shared/modelStandIns";
import { exhaustedUsageWindow } from "@concordia/shared/usageLimits";

type AccountSettings = Pick<
  ServerSettings,
  | "accountRoles"
  | "accountSwitchOrder"
  | "accountSwitchModels"
  | "providerInstances"
  | "projectSettingsOverrides"
>;

export interface SwitchAccount {
  readonly instanceId: ProviderInstanceId;
  readonly driver: ProviderDriverKind;
  readonly name: string;
  readonly state: "ready" | "removed" | "off" | "signed-out" | "limited";
  readonly resetsAt: string | null;
  readonly role: AccountRole | null;
  /** Work on it can cost more than its plan, so only a person sends a chat there. */
  readonly onlyByHand: boolean;
}

function describeAccount(
  settings: AccountSettings,
  providers: ReadonlyArray<ServerProvider>,
  instanceId: ProviderInstanceId,
  now: number,
): SwitchAccount {
  const provider = providers.find((candidate) => candidate.instanceId === instanceId);
  const instance = settings.providerInstances[instanceId];
  const driver = provider?.driver ?? instance?.driver ?? ProviderDriverKind.make(instanceId);
  const limit = exhaustedUsageWindow(provider, now, null);
  return {
    instanceId,
    driver,
    name:
      instance?.displayName ??
      provider?.displayName ??
      PROVIDER_DISPLAY_NAMES[driver] ??
      instanceId,
    state:
      provider === undefined && instance === undefined
        ? "removed"
        : !resolveProjectProviderInstanceEnabled(settings, null, instanceId)
          ? "off"
          : provider?.auth.status !== "authenticated"
            ? "signed-out"
            : limit !== undefined
              ? "limited"
              : "ready",
    resetsAt: limit?.resetsAt ?? null,
    role: accountRole(settings, instanceId) ?? null,
    onlyByHand: provider !== undefined && !paidByPlan(provider),
  };
}

/** One list per provider that has an account in the order, each as the server would walk it. */
export function accountSwitchLists(
  settings: AccountSettings,
  providers: ReadonlyArray<ServerProvider>,
  now: number,
): ReadonlyArray<{
  readonly driver: ProviderDriverKind;
  readonly accounts: ReadonlyArray<SwitchAccount>;
}> {
  // A provider that nobody uses has a default account too, which would only be in the way here.
  const unused = ACCOUNT_SWITCH_DRIVERS.filter(
    (driver) =>
      settings.accountSwitchOrder[driver] === undefined &&
      !providers.some(
        (provider) => provider.driver === driver && provider.auth.status === "authenticated",
      ),
  );
  return ACCOUNT_SWITCH_DRIVERS.flatMap((driver) => {
    const accounts = accountSwitchOrderFor(settings, driver)
      .map((id) => describeAccount(settings, providers, id, now))
      .filter((account) => !unused.includes(account.driver));
    return accounts.some((account) => account.driver === driver) ? [{ driver, accounts }] : [];
  });
}

/** Claude and Codex accounts that are set up but in no list. */
export function accountsOutsideOrder(
  settings: AccountSettings,
  providers: ReadonlyArray<ServerProvider>,
  now: number,
): ReadonlyArray<SwitchAccount> {
  const listed = new Set(Object.values(accountOrders(settings)).flat());
  const ids = [
    ...ACCOUNT_SWITCH_DRIVERS.map(defaultInstanceIdForDriver),
    ...Object.keys(settings.providerInstances).map((id) => ProviderInstanceId.make(id)),
  ];
  return [...new Set(ids)]
    .filter((id) => !listed.has(id) && settings.providerInstances[id]?.accountSetup !== "open")
    .map((id) => describeAccount(settings, providers, id, now))
    .filter(
      ({ driver, state }) =>
        ACCOUNT_SWITCH_DRIVERS.includes(driver) && state !== "off" && state !== "removed",
    );
}

export function moveInOrder(
  settings: AccountSettings,
  driver: ProviderDriverKind,
  instanceId: ProviderInstanceId,
  steps: number,
): ServerSettings["accountSwitchOrder"] {
  const order = [...accountSwitchOrderFor(settings, driver)];
  const from = order.indexOf(instanceId);
  const to = Math.min(order.length - 1, Math.max(0, from + steps));
  if (from === -1 || from === to) return settings.accountSwitchOrder;
  order.splice(to, 0, ...order.splice(from, 1));
  return { ...settings.accountSwitchOrder, [driver]: order };
}

export function addToOrder(
  settings: AccountSettings,
  { driver, instanceId }: Pick<SwitchAccount, "driver" | "instanceId">,
): ServerSettings["accountSwitchOrder"] {
  return {
    ...settings.accountSwitchOrder,
    [driver]: [...(accountOrders(settings)[driver] ?? []), instanceId],
  };
}

/** Leaves every list, so no chat goes on with the account. */
export function removeFromOrder(
  settings: AccountSettings,
  instanceId: ProviderInstanceId,
): ServerSettings["accountSwitchOrder"] {
  return Object.fromEntries(
    Object.entries(accountOrders(settings)).map(([driver, order]) => [
      driver,
      order.filter((id) => id !== instanceId),
    ]),
  );
}

export function withAccountRole(
  { accountRoles }: Pick<ServerSettings, "accountRoles">,
  instanceId: ProviderInstanceId,
  role: AccountRole | "none",
): ServerSettings["accountRoles"] {
  const { [instanceId]: _previous, ...others } = accountRoles;
  return role === "none" ? others : { ...others, [instanceId]: role };
}

export function setStandIn(
  settings: AccountSettings,
  driver: ProviderDriverKind,
  model: string,
  standIn: string | null,
): ServerSettings["accountSwitchModels"] {
  const { [model]: _previous, ...others } = settings.accountSwitchModels[driver] ?? {};
  return {
    ...settings.accountSwitchModels,
    [driver]: standIn === null ? others : { ...others, [model]: standIn },
  };
}

export interface StandInRow {
  /** The provider of the account that takes over. */
  readonly driver: ProviderDriverKind;
  readonly from: string;
  readonly fromName: string;
  /** What the person chose: a model, `NO_STAND_IN`, or null for the default. */
  readonly chosen: string | null;
  readonly defaultName: string | null;
  readonly options: ReadonlyArray<{ readonly value: string; readonly label: string }>;
}

/** What stands in for each current model of one provider when chats go on with the other. */
export function standInRows(
  settings: AccountSettings,
  providers: ReadonlyArray<ServerProvider>,
): ReadonlyArray<{ readonly from: ProviderDriverKind; readonly rows: ReadonlyArray<StandInRow> }> {
  const ready = providers.filter(
    (provider) => provider.enabled && provider.auth.status === "authenticated",
  );
  return ACCOUNT_SWITCH_DRIVERS.flatMap((from) => {
    const rows = ACCOUNT_SWITCH_DRIVERS.filter((driver) => driver !== from).flatMap((driver) => {
      const order = accountSwitchOrderFor(settings, driver);
      const target = order
        .map((id) => ready.find((provider) => provider.instanceId === id))
        .find((provider) => provider?.driver === driver);
      if (target === undefined) return [];
      const saved = settings.accountSwitchModels[driver] ?? {};
      const models = new Map(
        ready
          .filter((provider) => provider.driver === from)
          .flatMap((provider) => provider.models)
          .filter((model) => saved[model.slug] !== undefined || !(model.isLegacy || model.isCustom))
          .map((model) => [model.slug, model.name]),
      );
      const strongestFirst = [...models].toSorted(
        ([left], [right]) => (modelStrength(left) ?? Infinity) - (modelStrength(right) ?? Infinity),
      );
      return strongestFirst.map(([slug, fromName]) => {
        const chosen = saved[slug] ?? null;
        const options = target.models.map((model) => ({ value: model.slug, label: model.name }));
        const known =
          chosen === null || chosen === NO_STAND_IN || modelOf([target], driver, chosen);
        return {
          driver,
          from: slug,
          fromName,
          chosen,
          defaultName: defaultStandIn(slug, target)?.name ?? null,
          options: known ? options : [...options, { value: chosen, label: chosen }],
        };
      });
    });
    return rows.length === 0 ? [] : [{ from, rows }];
  });
}
