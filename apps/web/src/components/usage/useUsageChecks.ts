import { refreshUsageLimits } from "@concordia/client-runtime/state/usage";
import type { EnvironmentId } from "@concordia/contracts";
import { useEffect, useEffectEvent } from "react";
import { create } from "zustand";

import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  accountsPastReset,
  answersEveryCheck,
  readingStamp,
  type UsageAccount,
  type UsageCheckRun,
  type UsageCheckStatus,
  usageCheckStatus,
} from "./usageAccounts.logic";

const RESET_CHECK_SPACING_MS = 5 * 60_000;
const lastResetCheckAt = new Map<string, number>();

/** The server answers a check first and sends the new reading, debounced, right after. */
const READING_FOLLOWS_WITHIN_MS = 1_000;

/** Checks asked for from this app. The server keeps the old reading when a check fails. */
const useUsageChecksStore = create<{
  readonly runs: ReadonlyMap<string, UsageCheckRun>;
  readonly unanswered: ReadonlyMap<string, string>;
}>(() => ({ runs: new Map(), unanswered: new Map() }));

async function trackCheck<A>(
  accounts: readonly UsageAccount[],
  automatic: boolean,
  send: () => Promise<A>,
): Promise<A> {
  const started = new Map(
    accounts.flatMap((account) => {
      const running = useUsageChecksStore.getState().runs.get(account.key);
      return running && (automatic || !running.automatic)
        ? []
        : [[account.key, { reading: readingStamp(account), automatic }] as const];
    }),
  );
  useUsageChecksStore.setState((state) => ({ runs: new Map([...state.runs, ...started]) }));
  try {
    return await send();
  } finally {
    setTimeout(() => {
      useUsageChecksStore.setState((state) => {
        const ended = [...started].filter(([key, run]) => state.runs.get(key) === run);
        const runs = new Map(state.runs);
        for (const [key] of ended) runs.delete(key);
        return {
          runs,
          // The server may skip an automatic check, so an unchanged reading says nothing then.
          unanswered: automatic
            ? state.unanswered
            : new Map([
                ...state.unanswered,
                ...ended.map(([key, run]) => [key, run.reading] as const),
              ]),
        };
      });
    }, READING_FOLLOWS_WITHIN_MS);
  }
}

export function useUsageCheckStatus(): (
  account: UsageAccount,
  clientNow: number,
) => UsageCheckStatus {
  const { runs, unanswered } = useUsageChecksStore();
  return (account, clientNow) =>
    usageCheckStatus(
      account,
      { run: runs.get(account.key), unansweredReading: unanswered.get(account.key) },
      clientNow,
    );
}

/** Checks one account. Only a user's check may skip the wait between two readings. */
export function useCheckUsageAccount() {
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  return async (account: UsageAccount, automatic = false) => {
    const { environmentId, checkInstanceId } = account;
    if (checkInstanceId === null) return;
    await trackCheck([account], automatic, () =>
      refreshProviders({
        environmentId,
        input: { limitsOnly: true, fresh: !automatic, instanceId: checkInstanceId },
      }),
    );
  };
}

/** Checks every account and hub of an environment. */
export function useCheckEnvironmentUsage() {
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  return (environmentId: EnvironmentId, accounts: readonly UsageAccount[], automatic: boolean) =>
    trackCheck(
      accounts.filter(
        (account) => account.environmentId === environmentId && answersEveryCheck(account),
      ),
      automatic,
      () =>
        refreshUsageLimits(
          environmentId,
          () => refreshProviders({ environmentId, input: { limitsOnly: true, fresh: !automatic } }),
          automatic,
        ),
    );
}

/** Asks for a new reading once a shown window has reset. */
export function useCheckAfterReset(accounts: readonly UsageAccount[], now: number): void {
  const check = useCheckUsageAccount();
  const due = accountsPastReset(accounts, now);
  // The minute is part of the key, so an account that stays past its reset is asked again later.
  const dueKey = due.length === 0 ? "" : [now, ...due.map((account) => account.key)].join("\n");
  const checkDue = useEffectEvent(() => {
    for (const account of due) {
      if (now - (lastResetCheckAt.get(account.key) ?? 0) < RESET_CHECK_SPACING_MS) continue;
      lastResetCheckAt.set(account.key, now);
      void check(account, true);
    }
  });
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- a window's reset time passing is a clock event that asks the server for a new reading
  useEffect(() => {
    if (dueKey !== "") checkDue();
  }, [dueKey]);
}
