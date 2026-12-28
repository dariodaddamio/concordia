import { useAtomValue } from "@effect/atom-react";
import {
  AuthProvidersManageScope,
  type EnvironmentId,
  type FoundAccount,
  type ProviderDriverKind,
  type ProviderInstanceConfigMap,
  type ProviderInstanceId,
  type ServerProvider,
} from "@concordia/contracts";
import { part, plural, T, useGT, useMessages, Var } from "gt-react";
import { ChevronRightIcon, MoreHorizontalIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "../../lib/utils";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { RefreshIcon } from "../ui/refresh-icon";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  FOUND_ACCOUNT_REASONS,
  MoveAccountDialog,
  RemoveAccountDialog,
  StopUsingDialog,
} from "./FoundAccountDialogs";
import { AccountEmail, AccountHistory } from "./FoundAccountIdentity";
import {
  appsToSignIn,
  type AskedSignIns,
  countFoundAccounts,
  FOUND_APP_NAMES,
  type FoundAccountRow,
  foundAccountRows,
} from "./foundAccounts.logic";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { AtLimitQuestionDialog, useAtLimitQuestionOpen } from "./AtLimitQuestion";
import { useAdoptAccount } from "./useAdoptAccount";

export interface FoundAccountsActions {
  /** Opens the Add account window; the old account is offered for removal once the new one is in. */
  readonly signInAgain: (driver: ProviderDriverKind, oldAccountId: FoundAccount["id"]) => void;
  readonly continueSetup: (driver: ProviderDriverKind, instanceId: ProviderInstanceId) => void;
  readonly showCard: (instanceId: ProviderInstanceId) => void;
}

/** Every Claude and Codex account folder on the environment's computer, whoever made it. */
export function FoundAccountsSection({
  environmentId,
  environmentLabel,
  isThisComputer,
  instances,
  providers,
  canAddAccount,
  replacedAccountId,
  onReplacedHandled,
  actions,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly isThisComputer: boolean;
  readonly instances: ProviderInstanceConfigMap;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly canAddAccount: (driver: ProviderDriverKind) => boolean;
  /** An account that a new sign-in just took over from. */
  readonly replacedAccountId: FoundAccount["id"] | null;
  readonly onReplacedHandled: () => void;
  readonly actions: FoundAccountsActions;
}) {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const supported = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities.providerFoundAccounts === true,
  );
  const shown = supported && canManage;
  const query = useEnvironmentQuery(
    shown ? serverEnvironment.foundAccounts({ environmentId, input: {} }) : null,
  );
  const refresh = useAtomCommand(serverEnvironment.refreshFoundAccounts, { reportFailure: false });
  const { adopting, adopt } = useAdoptAccount(environmentId);
  const askSignIn = useAtomCommand(serverEnvironment.checkFoundAccountSignIn, {
    reportFailure: false,
    reportDefect: false,
  });
  const [asked, setAsked] = useState<AskedSignIns>({});
  const limitQuestionOpen = useAtLimitQuestionOpen(environmentId);
  // Set by adding an account. The question opens once the account turns out to be ready.
  const [addedHere, setAddedHere] = useState(false);
  const [dialog, setDialog] = useState<{
    readonly kind: "move" | "remove" | "stop";
    readonly accountId: FoundAccount["id"];
  } | null>(null);
  if (!shown) return null;

  const rows = foundAccountRows(query.data?.accounts ?? [], instances, providers, asked);
  const { total, unused } = countFoundAccounts(rows);
  const checking = rows.some(
    ({ account, signIn }) =>
      account.problem === null && (signIn === "checking" || account.size === null),
  );
  const open =
    dialog ??
    (replacedAccountId === null ? null : { kind: "remove" as const, accountId: replacedAccountId });
  const openRow = open && rows.find((row) => row.account.id === open.accountId);
  const close = () => {
    setDialog(null);
    onReplacedHandled();
  };

  const check = async (accountId: FoundAccount["id"]) => {
    setAsked((before) => ({ ...before, [accountId]: "checking" }));
    const result = await askSignIn({ environmentId, input: { accountId } });
    setAsked((before) => ({
      ...before,
      [accountId]: result._tag === "Success" ? result.value : { status: "failed" },
    }));
  };
  const add = async (row: FoundAccountRow) => {
    const adopted = await adopt(row, rows);
    if (adopted === null) return;
    setAddedHere(true);
    // From here on the account can sign in as someone else.
    setAsked((before) => ({ ...before, [row.account.id]: { status: "unchecked" } }));
    actions.showCard(adopted.instanceId);
  };

  return (
    <>
      <SettingsSection
        {...searchableSetting("found-accounts")}
        title={
          isThisComputer
            ? gt`Found on this computer`
            : gt`Found on ${{ environment: environmentLabel }}`
        }
        description={
          query.data === null
            ? gt`Claude and Codex accounts`
            : total === 0
              ? gt`No Claude or Codex accounts`
              : unused === 0
                ? gt`${plural(
                    { total },
                    {
                      one: "1 account, used by Concordia",
                      other: part`${{ total }} accounts, all used by Concordia`,
                    },
                  )}`
                : gt`${plural(
                    { total },
                    { one: "1 account", other: part`${{ total }} accounts` },
                  )}, ${plural(
                    { unused },
                    {
                      one: "1 is not used by Concordia",
                      other: part`${{ unused }} are not used by Concordia`,
                    },
                  )}`
        }
        headerAction={
          <SharedTooltipTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost-muted"
                disabled={query.data === null || checking}
                aria-label={gt`Look for accounts again`}
                onClick={() => {
                  setAsked({});
                  void refresh({ environmentId, input: {} });
                }}
              >
                <RefreshIcon refreshing={checking} />
              </Button>
            }
            label={gt`Look for accounts again`}
          />
        }
      >
        {query.error !== null ? (
          <SettingsRow title={gt`Could not look for accounts`} description={query.error} />
        ) : query.data === null ? (
          <SettingsRow title={gt`Looking for accounts…`} />
        ) : rows.length === 0 ? (
          <SettingsRow
            title={gt`Nothing found yet`}
            description={gt`Open Claude or Codex above and choose Add account.`}
          />
        ) : (
          rows.map((row) => (
            <AccountRow
              key={row.account.id}
              row={row}
              adding={adopting === row.account.id}
              canMove={canAddAccount(row.account.driver)}
              onCheck={() => void check(row.account.id)}
              onUse={() => void add(row)}
              onContinue={() =>
                row.instanceId && actions.continueSetup(row.account.driver, row.instanceId)
              }
              onDialog={(kind) => setDialog({ kind, accountId: row.account.id })}
            />
          ))
        )}
        {[...appsToSignIn(query.data?.apps, providers)].flatMap(([driver, apps]) => {
          const provider = providers.find((candidate) => candidate.driver === driver);
          if (provider === undefined) return [];
          return apps.map((app) => (
            <SettingsRow
              key={app}
              title={
                <span className="flex items-center gap-2">
                  <ProviderInstanceIcon
                    driverKind={driver}
                    displayName={provider.displayName ?? String(driver)}
                    iconClassName="size-4"
                  />
                  {FOUND_APP_NAMES[app]}
                </span>
              }
              description={gt`${{ app: FOUND_APP_NAMES[app] }} keeps its sign-in for itself. Sign in once more to use the same account here.`}
              control={
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={gt`Sign in: ${{ app: FOUND_APP_NAMES[app] }}`}
                  onClick={() => actions.showCard(provider.instanceId)}
                >
                  <T>Sign in</T>
                </Button>
              }
            />
          ));
        })}
        {query.data === null ? null : (
          <SettingsRow
            title={gt`Is an account missing?`}
            description={gt`Open Claude or Codex above and choose Add account. If it is already signed in somewhere else on this computer, choose Add provider and enter its folder.`}
          />
        )}
      </SettingsSection>
      {addedHere && limitQuestionOpen ? (
        <AtLimitQuestionDialog environmentId={environmentId} onClose={() => setAddedHere(false)} />
      ) : null}
      {open === null || !openRow ? null : open.kind === "move" ? (
        <MoveAccountDialog
          row={openRow}
          onClose={close}
          onSignIn={() => {
            close();
            actions.signInAgain(openRow.account.driver, openRow.account.id);
          }}
        />
      ) : open.kind === "stop" && openRow.canStopUsing ? (
        <StopUsingDialog
          environmentId={environmentId}
          row={openRow}
          instanceId={openRow.account.usedBy[0]!}
          onClose={close}
          onStopped={close}
        />
      ) : open.kind === "remove" ? (
        <RemoveAccountDialog
          environmentId={environmentId}
          remoteLabel={isThisComputer ? null : environmentLabel}
          row={openRow}
          replaced={dialog === null}
          onClose={close}
        />
      ) : null}
    </>
  );
}

function AccountRow({
  row,
  adding,
  canMove,
  onCheck,
  onUse,
  onContinue,
  onDialog,
}: {
  readonly row: FoundAccountRow;
  readonly adding: boolean;
  readonly canMove: boolean;
  readonly onCheck: () => void;
  readonly onUse: () => void;
  readonly onContinue: () => void;
  readonly onDialog: (kind: "move" | "remove" | "stop") => void;
}) {
  const gt = useGT();
  const { account, use } = row;
  const reachable = account.problem === null || use !== "unused";
  const offersUse = reachable && (use === "unused" || use === "off");
  return (
    <div className="space-y-1 px-3 py-3 sm:px-4">
      <div className="flex items-start justify-between gap-1">
        <h3 className="flex min-h-8 min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium text-foreground sm:min-h-7">
          <span className="flex max-w-full min-w-0 items-center gap-2">
            <ProviderInstanceIcon
              driverKind={account.driver}
              displayName={row.provider}
              iconClassName="size-4"
            />
            <span className="min-w-0 truncate">{row.name}</span>
          </span>
          {use === "used" ? (
            <Badge variant="success">
              <T>Used by Concordia</T>
            </Badge>
          ) : use === "off" ? (
            <Badge variant="secondary">
              <T>Turned off in Concordia</T>
            </Badge>
          ) : use === "unfinished" ? (
            <Badge variant="warning">
              <T>Sign-in not finished</T>
            </Badge>
          ) : null}
        </h3>
        {reachable ? (
          <div className="-me-1.5 flex shrink-0 items-center gap-1">
            {offersUse ? (
              <Button size="sm" variant="outline" disabled={adding} onClick={onUse}>
                {use === "off" ? gt`Turn on` : gt({ context: "verb, start using an account" })`Use`}
              </Button>
            ) : use === "unfinished" ? (
              <Button size="sm" onClick={onContinue}>
                <T>Continue</T>
              </Button>
            ) : null}
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={gt`More for ${{ account: row.name }}`}
                  />
                }
              >
                <MoreHorizontalIcon className="size-4" />
              </MenuTrigger>
              <MenuPopup align="end">
                {row.canStopUsing ? (
                  <MenuItem onClick={() => onDialog("stop")}>
                    <T>Stop using</T>
                  </MenuItem>
                ) : null}
                {canMove && !account.inConcordia ? (
                  <MenuItem onClick={() => onDialog("move")}>
                    <T>Move into Concordia</T>
                  </MenuItem>
                ) : null}
                <MenuItem variant="destructive" onClick={() => onDialog("remove")}>
                  <T>Remove</T>
                </MenuItem>
              </MenuPopup>
            </Menu>
          </div>
        ) : null}
      </div>
      <AccountFacts row={row} onCheck={onCheck} />
    </div>
  );
}

/** Who is signed in, how the folder was used, and where it is for those who want to know. */
function AccountFacts({
  row,
  onCheck,
}: {
  readonly row: FoundAccountRow;
  readonly onCheck: () => void;
}) {
  const gt = useGT();
  const { account } = row;
  const [open, setOpen] = useState(false);
  if (account.problem === "linkedElsewhere" && row.use === "unused") {
    return (
      <Details account={account} open={open} onOpenChange={setOpen}>
        <p>
          <T>A link to another place. Concordia leaves it alone.</T>
        </p>
      </Details>
    );
  }
  return (
    <Details account={account} open={open} onOpenChange={setOpen}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
        <AccountEmail row={row} />
        {row.signIn === "unchecked" ? (
          <SharedTooltipTrigger
            render={
              <Button size="xs" variant="outline" onClick={onCheck}>
                <T>Check who is signed in</T>
              </Button>
            }
            label={gt`Starts ${{ provider: row.provider }} once, which can save files of its own in this folder`}
          />
        ) : null}
        {row.sameEmail ? (
          <span className="text-warning-foreground">
            {gt`Same email as another ${{ provider: row.provider }} account here`}
          </span>
        ) : null}
      </div>
      <AccountHistory row={row} />
    </Details>
  );
}

function Details({
  account,
  open,
  onOpenChange,
  children,
}: {
  readonly account: FoundAccount;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly children: React.ReactNode;
}) {
  const m = useMessages();
  return (
    <div className="space-y-0.5 text-xs leading-normal text-muted-foreground">
      {children}
      <Collapsible open={open} onOpenChange={onOpenChange}>
        <CollapsibleTrigger className="flex items-center gap-1 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
          <ChevronRightIcon
            className={cn(
              "size-3 transition-transform motion-reduce:transition-none",
              open && "rotate-90",
            )}
          />
          <T>Details</T>
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div className="space-y-1 pt-1 ps-4 [overflow-wrap:anywhere]">
            <p>
              <T>
                Folder:{" "}
                <code className="text-foreground">
                  <Var>{account.folder}</Var>
                </code>
              </T>
            </p>
            {account.linkedFrom.map((folder) => (
              <p key={folder}>
                <T>
                  Also reached through{" "}
                  <code className="text-foreground">
                    <Var>{folder}</Var>
                  </code>
                </T>
              </p>
            ))}
            {account.keepReason !== null && account.keepReason !== "concordia" ? (
              <p>{m(FOUND_ACCOUNT_REASONS[account.keepReason])}</p>
            ) : null}
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </div>
  );
}
