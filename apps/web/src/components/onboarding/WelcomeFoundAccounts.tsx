import { useAtomValue } from "@effect/atom-react";
import { AuthProvidersManageScope, type EnvironmentId } from "@concordia/contracts";
import { plural, part, T, useGT, useMessages } from "gt-react";

import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import {
  appsToSignIn,
  type FoundAccountRow,
  foundAccountRows,
  newAccountName,
} from "../settings/foundAccounts.logic";
import { useAdoptAccount } from "../settings/useAdoptAccount";
import { Button, InlineButton } from "../ui/button";
import { AgentRowFrame } from "./WelcomeAgentSetup";

/** The accounts and apps on this computer that Concordia does not work with yet. */
export function useWelcomeFoundAccounts(environmentId: EnvironmentId) {
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? [];
  const supported = config?.environment.capabilities?.providerFoundAccounts === true;
  const { data } = useEnvironmentQuery(
    supported && canManage ? serverEnvironment.foundAccounts({ environmentId, input: {} }) : null,
  );
  const rows = foundAccountRows(
    data?.accounts ?? [],
    config?.settings.providerInstances ?? {},
    providers,
  );
  const isListed = (row: FoundAccountRow) =>
    providers.some(({ instanceId }) => instanceId === row.instanceId);
  return {
    // Just added, and not in the list of agents yet: the row stays, so nothing below it moves.
    arriving: new Set(
      rows.filter((row) => row.use === "used" && !isListed(row)).map((row) => row.account.id),
    ),
    apps: appsToSignIn(data?.apps, providers),
    rows,
    unused: rows.filter(
      ({ account, use }) =>
        (use === "unused" || use === "off") &&
        account.problem === null &&
        // Without its command line tool an account cannot work, so the tool is set up first.
        providers.some(({ driver, installed }) => driver === account.driver && installed),
    ),
  };
}

const folderName = (folder: string) => folder.split(/[\\/]/u).findLast((name) => name !== "");

export function WelcomeFoundAccounts({
  environmentId,
  accounts: { rows, unused, arriving },
}: {
  readonly environmentId: EnvironmentId;
  readonly accounts: ReturnType<typeof useWelcomeFoundAccounts>;
}) {
  const gt = useGT();
  const m = useMessages();
  const { adopting, adopt } = useAdoptAccount(environmentId);
  const nameOf = (row: FoundAccountRow) =>
    row.instanceId === null ? newAccountName(row, rows) : row.name;
  const adoptAll = async () => {
    let known = rows;
    for (const row of unused) {
      const adopted = await adopt(row, known);
      if (adopted === null) return;
      // The next one must not get the name that this one took.
      known = known.map((other) =>
        other.account.id === row.account.id ? { ...other, ...adopted } : other,
      );
    }
  };
  const shown = rows.filter((row) => unused.includes(row) || arriving.has(row.account.id));
  return (
    <>
      {shown.map((row) => {
        const { account, provider } = row;
        const folder = folderName(account.folder) ?? account.folder;
        return (
          <AgentRowFrame
            key={account.id}
            icon={
              <ProviderInstanceIcon
                driverKind={account.driver}
                displayName={provider}
                iconClassName="size-[18px]"
              />
            }
            name={nameOf(row)}
            detail={
              account.lastUsedAt === null
                ? gt`Another ${{ provider }} account, in the folder ${{ folder }}`
                : gt`Another ${{ provider }} account, in the folder ${{ folder }}. Last used ${{
                    time: formatRelativeTimeLabel(account.lastUsedAt, undefined, m),
                  }}.`
            }
            trailing={
              <Button
                size="xs"
                variant="outline"
                aria-label={gt`Use the account ${{ name: nameOf(row) }}`}
                disabled={adopting !== null || arriving.has(account.id)}
                onClick={() => void adopt(row, rows)}
              >
                {adopting === account.id || arriving.has(account.id) ? (
                  <T>Adding…</T>
                ) : (
                  <T context="verb, start using an account">Use</T>
                )}
              </Button>
            }
          />
        );
      })}
      {shown.length > 1 ? (
        <div className="flex min-h-8 items-center justify-end text-sm sm:text-xs">
          <InlineButton
            tone="muted"
            disabled={adopting !== null || unused.length === 0}
            onClick={() => void adoptAll()}
          >
            {gt`${plural(
              { count: shown.length },
              {
                one: part`Use ${{ count: shown.length }} account`,
                other: part`Use all ${{ count: shown.length }} accounts`,
              },
            )}`}
          </InlineButton>
        </div>
      ) : null}
    </>
  );
}
