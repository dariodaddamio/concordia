import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useAtomValue } from "@effect/atom-react";
import {
  type EnvironmentId,
  NO_STAND_IN,
  PROVIDER_DISPLAY_NAMES,
  type ProviderDriverKind,
  type ProviderInstanceId,
  type ServerProvider,
} from "@concordia/contracts";
import {
  ACCOUNT_SWITCH_DRIVERS,
  AT_LIMIT_SETTINGS,
  atLimitChoice,
} from "@concordia/shared/accountSwitch";
import { T, useGT, useMessages } from "gt-react";
import { ArrowDownIcon, ArrowUpIcon, GripVerticalIcon, PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { useNowAfterDeadlines } from "~/hooks/useDeadline";
import {
  useClientSettings,
  useEnvironmentSettings,
  useUpdateEnvironmentSettings,
} from "~/hooks/useSettings";
import { ACCOUNT_ROLE_COPY } from "~/accountRoleCopy";
import { cn } from "~/lib/utils";
import { serverEnvironment } from "~/state/server";
import { formatUpcomingTimestamp } from "~/timestampFormat";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import {
  accountsOutsideOrder,
  accountSwitchLists,
  addToOrder,
  moveInOrder,
  removeFromOrder,
  setStandIn,
  type StandInRow,
  standInRows,
  type SwitchAccount,
} from "./accountSwitch.logic";
import { AtLimitChoices } from "./AtLimitQuestion";
import { FoldedSettingsSection } from "./FoldedSettingsSection";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { WhyWeAsk } from "./WhyWeAsk";

const driverName = (driver: ProviderDriverKind) => PROVIDER_DISPLAY_NAMES[driver] ?? driver;

/** What chats on one environment do when an account reaches its limit. */
export function AccountSwitchSection({
  environmentId,
  providers,
  readOnly,
}: {
  readonly environmentId: EnvironmentId;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly readOnly: boolean;
}) {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const settings = useEnvironmentSettings(environmentId);
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const supported = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities.accountSwitch === true,
  );
  const now = useNowAfterDeadlines(
    providers.flatMap((provider) =>
      (provider.usageLimits?.windows ?? []).flatMap((window) =>
        window.resetsAt === undefined ? [] : [Date.parse(window.resetsAt)],
      ),
    ),
  );
  if (!supported) return null;

  const lists = accountSwitchLists(settings, providers, now);
  const outside = accountsOutsideOrder(settings, providers, now);
  const choice = atLimitChoice(settings);
  const on = choice !== "wait";
  const names = lists.flatMap(({ accounts }) => accounts.map((account) => account.name));
  return (
    <FoldedSettingsSection
      {...searchableSetting("account-switch")}
      headerPlacement="row"
      summary={
        !on
          ? gt`A chat waits until its account's limit resets.`
          : choice === "other-provider"
            ? gt`Chats go on only with an account of another provider.`
            : names.length > 1
              ? gt`Chats go on with the next account: ${{ accounts: names.join(", ") }}.`
              : gt`Chats go on with the next account. There is no second account yet.`
      }
    >
      <SettingsRow
        title={gt`When an account reaches its limit`}
        settingKeys={["accountSwitchAtLimit", "accountSwitchOtherProviderOnly"]}
        description={gt`An account where work can cost more than its plan is used only when you choose it.`}
      >
        <div className="mt-2 mb-1.5 flex flex-col gap-3">
          <AtLimitChoices
            environmentId={environmentId}
            aria-label={gt`When an account reaches its limit`}
            value={choice}
            disabled={readOnly}
            onValueChange={(next) => updateSettings(AT_LIMIT_SETTINGS[next])}
          />
          <WhyWeAsk question="limit" />
        </div>
      </SettingsRow>
      {lists.map(({ driver, accounts }) => (
        <SettingsRow
          key={driver}
          title={gt`Order for ${{ provider: driverName(driver) }} chats`}
          description={
            choice === "other-provider"
              ? gt`The first account of another provider that is signed in and not at its limit goes on. Accounts with a role wait.`
              : accounts.some((account) => account.role !== null)
                ? gt`The first account that is signed in and not at its limit goes on. An account with a role is only replaced by one of the same role and provider.`
                : gt`The first account that is signed in and not at its limit goes on.`
          }
          settingKeys={["accountSwitchOrder"]}
        >
          <AccountOrder
            driver={driver}
            accounts={accounts}
            disabled={readOnly}
            onMove={(instanceId, steps) =>
              updateSettings({
                accountSwitchOrder: moveInOrder(settings, driver, instanceId, steps),
              })
            }
            onRemove={(instanceId) =>
              updateSettings({ accountSwitchOrder: removeFromOrder(settings, instanceId) })
            }
          />
        </SettingsRow>
      ))}
      {outside.length > 0 && !readOnly ? (
        <SettingsRow
          title={gt`Not in the order`}
          description={gt`Chats never go on with these accounts.`}
          control={
            <div className="flex flex-wrap items-center gap-1.5">
              {outside.map((account) => (
                <Button
                  key={account.instanceId}
                  size="sm"
                  variant="outline"
                  aria-label={gt`Add ${{ name: account.name }} to the order`}
                  onClick={() =>
                    updateSettings({ accountSwitchOrder: addToOrder(settings, account) })
                  }
                >
                  <PlusIcon />
                  {account.name}
                </Button>
              ))}
            </div>
          }
        />
      ) : null}
      <StandInModels
        groups={standInRows(settings, providers)}
        providers={providers}
        models={settings.accountSwitchModels}
        disabled={readOnly}
        onChange={(driver, model, standIn) =>
          updateSettings({ accountSwitchModels: setStandIn(settings, driver, model, standIn) })
        }
      />
      <SettingsRow
        title={gt`Go back to the first account after its reset`}
        settingKeys={["accountSwitchReturn"]}
        description={gt`The next message you send then starts on the account the chat left.`}
        control={
          <Switch
            checked={settings.accountSwitchReturn}
            disabled={readOnly || !on}
            aria-label={gt`Go back to the first account after its reset`}
            onCheckedChange={(checked) => updateSettings({ accountSwitchReturn: Boolean(checked) })}
          />
        }
      />
    </FoldedSettingsSection>
  );
}

export function AccountOrder({
  driver,
  accounts,
  disabled,
  onMove,
  onRemove,
}: {
  readonly driver: ProviderDriverKind;
  readonly accounts: ReadonlyArray<SwitchAccount>;
  readonly disabled: boolean;
  readonly onMove: (instanceId: ProviderInstanceId, steps: number) => void;
  readonly onRemove: (instanceId: ProviderInstanceId) => void;
}) {
  const gt = useGT();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const ids = accounts.map((account) => account.instanceId);
  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    const from = ids.findIndex((id) => id === active.id);
    const to = ids.findIndex((id) => id === over?.id);
    const moved = ids[from];
    if (moved !== undefined && to !== -1 && from !== to) onMove(moved, to - from);
  };
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[restrictToVerticalAxis, restrictToParentElement]}
      onDragEnd={handleDragEnd}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy} disabled={disabled}>
        <ol
          aria-label={gt`Order for ${{ provider: driverName(driver) }} chats`}
          className="mt-2 mb-1.5 divide-y divide-border/60 rounded-lg border border-border/60"
        >
          {accounts.map((account, index) => (
            <AccountOrderRow
              key={account.instanceId}
              account={account}
              position={index + 1}
              count={accounts.length}
              disabled={disabled}
              onMove={(steps) => onMove(account.instanceId, steps)}
              onRemove={() => onRemove(account.instanceId)}
            />
          ))}
        </ol>
      </SortableContext>
    </DndContext>
  );
}

function AccountOrderRow({
  account,
  position,
  count,
  disabled,
  onMove,
  onRemove,
}: {
  readonly account: SwitchAccount;
  readonly position: number;
  readonly count: number;
  readonly disabled: boolean;
  readonly onMove: (steps: number) => void;
  readonly onRemove: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = useClientSettings((current) => current.timestampFormat);
  const { name, state, resetsAt, role, onlyByHand } = account;
  const { listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id: account.instanceId });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        "flex items-center gap-2 py-1.5 ps-2 pe-1.5",
        isDragging && "relative z-10 rounded-lg bg-background shadow-md",
      )}
    >
      <span
        ref={setActivatorNodeRef}
        {...listeners}
        aria-hidden
        className={cn(
          "flex size-6 shrink-0 touch-none items-center justify-center rounded text-muted-foreground/70",
          disabled ? "invisible" : "cursor-grab hover:text-foreground active:cursor-grabbing",
        )}
      >
        <GripVerticalIcon className="size-3.5" />
      </span>
      <span className="w-4 shrink-0 text-xs text-muted-foreground tabular-nums">{position}</span>
      <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
        <span className="text-sm leading-5 wrap-anywhere">{name}</span>
        {role === null ? null : (
          <span className="text-xs text-muted-foreground">{m(ACCOUNT_ROLE_COPY[role].name)}</span>
        )}
        <span className="text-xs text-muted-foreground">
          {state === "ready" ? (
            driverName(account.driver)
          ) : state === "removed" ? (
            <T>Removed</T>
          ) : state === "off" ? (
            <T>Turned off</T>
          ) : state === "signed-out" ? (
            <T>Not signed in</T>
          ) : resetsAt === null ? (
            <T>At its limit</T>
          ) : (
            gt`At its limit until ${{ time: formatUpcomingTimestamp(resetsAt, timestampFormat, undefined, undefined, m) }}`
          )}
        </span>
        {onlyByHand && (state === "ready" || state === "limited") ? (
          <span className="text-xs text-muted-foreground">
            <T>Can cost extra, only when you choose it</T>
          </span>
        ) : null}
      </span>
      {disabled ? null : (
        <span className="flex shrink-0 items-center gap-0.5">
          <Button
            size="icon-xs"
            variant="ghost-muted"
            // A disabled button would drop keyboard focus as its account reaches the end.
            aria-disabled={position === 1}
            aria-label={gt`Move ${{ name }} up`}
            onClick={position === 1 ? undefined : () => onMove(-1)}
          >
            <ArrowUpIcon />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-disabled={position === count}
            aria-label={gt`Move ${{ name }} down`}
            onClick={position === count ? undefined : () => onMove(1)}
          >
            <ArrowDownIcon />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`Take ${{ name }} out of the order`}
            onClick={onRemove}
          >
            <XIcon />
          </Button>
        </span>
      )}
    </li>
  );
}

/** Not a model id, so it cannot meet one. */
const DEFAULT_CHOICE = "t3:default";

function StandInChoice({
  row,
  disabled,
  onChange,
}: {
  readonly row: StandInRow;
  readonly disabled: boolean;
  readonly onChange: (driver: ProviderDriverKind, model: string, standIn: string | null) => void;
}) {
  const gt = useGT();
  const items = [
    ...(row.defaultName === null
      ? []
      : [{ value: DEFAULT_CHOICE, label: gt`${{ model: row.defaultName }} (default)` }]),
    ...row.options,
    { value: NO_STAND_IN, label: gt({ context: "no stand-in model" })`None` },
  ];
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5 ps-3 pe-1.5">
      <span className="min-w-32 flex-1 text-sm wrap-anywhere">{row.fromName}</span>
      <Select
        items={items}
        value={row.chosen ?? (row.defaultName === null ? NO_STAND_IN : DEFAULT_CHOICE)}
        disabled={disabled}
        onValueChange={(value) => {
          if (value !== null)
            onChange(row.driver, row.from, value === DEFAULT_CHOICE ? null : value);
        }}
      >
        <SelectTrigger
          size="sm"
          className="w-56"
          aria-label={gt`Stand-in for ${{ model: row.fromName }}`}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectPopup>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </li>
  );
}

function StandInModels({
  groups,
  providers,
  models,
  disabled,
  onChange,
}: {
  readonly groups: ReturnType<typeof standInRows>;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly models: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly disabled: boolean;
  readonly onChange: (driver: ProviderDriverKind, model: string, standIn: string | null) => void;
}) {
  const gt = useGT();
  const [model, setModel] = useState<string | null>(null);
  const choices = ACCOUNT_SWITCH_DRIVERS.flatMap((driver) => {
    const offered = new Map(
      providers
        .filter((provider) => provider.driver === driver && provider.enabled)
        .flatMap((provider) => provider.models.map((entry) => [entry.slug, entry.name] as const)),
    );
    return [...offered].map(([slug, name]) => ({
      driver,
      slug,
      value: `${driver}:${slug}`,
      label: `${name} (${driverName(driver)})`,
    }));
  });
  const nameOf = (slug: string, driver?: ProviderDriverKind) =>
    choices.find(
      (choice) => choice.slug === slug && (driver === undefined || choice.driver === driver),
    )?.label ?? slug;
  const inGroups = new Set(
    groups.flatMap(({ rows }) => rows.map((row) => `${row.driver}:${row.from}`)),
  );
  // Between accounts of one provider, or for a model that no signed-in account offers now.
  const saved = ACCOUNT_SWITCH_DRIVERS.flatMap((driver) =>
    Object.entries(models[driver] ?? {})
      .filter(([from]) => !inGroups.has(`${driver}:${from}`))
      .map(([from, to]) => ({ driver, from, to })),
  );
  const source = choices.find((choice) => choice.value === model);
  return (
    <SettingsRow
      title={gt`Stand-in models`}
      settingKeys={["accountSwitchModels"]}
      description={gt`The model a chat goes on with when the next account does not offer its own. By default it is the one of the same strength. With "None", chats on that model do not go to the other provider by themselves.`}
    >
      {groups.map(({ from, rows }) => (
        <div key={from} className="mt-2 mb-1.5">
          <p className="mb-1 text-xs text-muted-foreground">
            {gt`For chats on ${{ provider: driverName(from) }}`}
          </p>
          <ul className="divide-y divide-border/60 rounded-lg border border-border/60">
            {rows.map((row) => (
              <StandInChoice
                key={`${row.driver}:${row.from}`}
                row={row}
                disabled={disabled}
                onChange={onChange}
              />
            ))}
          </ul>
        </div>
      ))}
      {saved.length > 0 ? (
        <ul className="mt-2 mb-1.5 divide-y divide-border/60 rounded-lg border border-border/60">
          {saved.map(({ driver, from, to }) => {
            const names = {
              from: nameOf(from),
              to:
                to === NO_STAND_IN
                  ? gt({ context: "no stand-in model" })`None`
                  : nameOf(to, driver),
            };
            return (
              <li key={`${driver}:${from}`} className="flex items-center gap-2 py-1.5 ps-3 pe-1.5">
                <span className="min-w-0 flex-1 text-sm wrap-anywhere">
                  {gt`${{ to: names.to }} for ${{ from: names.from }}`}
                </span>
                {disabled ? null : (
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={gt`Remove the stand-in for ${{ from: names.from }}`}
                    onClick={() => onChange(driver, from, null)}
                  >
                    <XIcon />
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
      {disabled || choices.length === 0 ? null : (
        <div className="mt-2 mb-1.5 flex flex-wrap items-center gap-2">
          {groups.length === 0 ? null : (
            <p className="w-full text-xs text-muted-foreground">
              <T>For another model, or between accounts of one provider</T>
            </p>
          )}
          <Select items={choices} value={model} onValueChange={setModel}>
            <SelectTrigger size="sm" className="w-56" aria-label={gt`Model of the chat`}>
              <SelectValue placeholder={gt`Model of the chat`} />
            </SelectTrigger>
            <SelectPopup>
              {choices.map((choice) => (
                <SelectItem key={choice.value} value={choice.value}>
                  {choice.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          <Select
            items={choices}
            value={null}
            disabled={source === undefined}
            onValueChange={(value) => {
              const standIn = choices.find((choice) => choice.value === value);
              if (source === undefined || standIn === undefined) return;
              onChange(standIn.driver, source.slug, standIn.slug);
              setModel(null);
            }}
          >
            <SelectTrigger size="sm" className="w-56" aria-label={gt`Stand-in model`}>
              <SelectValue placeholder={gt`Stand-in model`} />
            </SelectTrigger>
            <SelectPopup>
              {choices
                .filter((choice) => choice.value !== model)
                .map((choice) => (
                  <SelectItem key={choice.value} value={choice.value}>
                    {choice.label}
                  </SelectItem>
                ))}
            </SelectPopup>
          </Select>
        </div>
      )}
    </SettingsRow>
  );
}
