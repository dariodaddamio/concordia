import {
  type LimitPresentations,
  remainingPercent,
  usageLimitDisplayPercent,
} from "@concordia/shared/usageLimits";
import { collectLimitNotices, formatResetsIn } from "@concordia/shared/usageLimitsCopy";
import { useGT, useMessages } from "gt-react";
import { AlertTriangleIcon } from "lucide-react";
import { useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useClientSettings } from "../../hooks/useSettings";
import { Alert, AlertTitle } from "../ui/alert";
import { ClaudeLimitResetHint } from "./ClaudeLimitResetHint";
import { UsageAccessDialog, type UsageAccessPrompt } from "./UsageAccessDialog";
import { NoUsageAccounts, UsageAccountRow } from "./UsageAccountRow";
import {
  accessPromptsFor,
  accountNow,
  collectQuotaSources,
  collectUsageAccounts,
} from "./usageAccounts.logic";
import { ResetCredits } from "./UsageLimits";
import { useCheckAfterReset } from "./useUsageChecks";

/** Readings come from the rows, so only a hub's own problems are left to say here. */
function hubNoticeSources(presentations: LimitPresentations): LimitPresentations {
  return new Map(
    [...presentations].map(([id, { entry, serverConfig }]) => [
      id,
      {
        entry,
        serverConfig: serverConfig && {
          providers: [],
          usageLimitSources: serverConfig.usageLimitSources?.map((source) => ({
            ...source,
            accounts: source.accounts.map((account) => ({
              ...account,
              usageLimits: { ...account.usageLimits, unavailable: undefined },
            })),
          })),
        },
      },
    ]),
  );
}

/** The Usage page's Limits: one row per account. */
export function UsageAccountsList({
  presentations,
  now: refreshedAt,
}: {
  readonly presentations: LimitPresentations;
  readonly now: number;
}) {
  // A page left open must not keep calling its readings recent.
  const now = Math.max(refreshedAt, Date.parse(`${useNowMinute()}:00Z`));
  const gt = useGT();
  const m = useMessages();
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const [prompts, setPrompts] = useState<readonly UsageAccessPrompt[] | null>(null);
  const accounts = collectUsageAccounts(presentations);
  const quotaSources = collectQuotaSources(presentations, now);
  const notices = collectLimitNotices(hubNoticeSources(presentations), m);
  useCheckAfterReset(accounts, now);
  return (
    <div className="flex flex-col gap-3">
      {accounts.length === 0 && quotaSources.length === 0 ? <NoUsageAccounts /> : null}
      {accounts.map((account) => (
        <div key={account.key} className="rounded-lg border border-border/60 p-4">
          <UsageAccountRow
            account={account}
            now={now}
            columns
            onAllowAccess={(target) => setPrompts(accessPromptsFor(target))}
          >
            {account.redeem && account.limits?.resetCredits ? (
              <ResetCredits
                environmentId={account.environmentId}
                driver={account.driver}
                windows={account.limits.windows}
                input={account.redeem}
                credits={account.limits.resetCredits}
                now={accountNow(account, now)}
              />
            ) : account.driver === "claudeAgent" && account.limits?.windows.length ? (
              <ClaudeLimitResetHint />
            ) : null}
          </UsageAccountRow>
        </div>
      ))}
      {quotaSources.map((source) => (
        <section key={source.key} className="space-y-3 rounded-lg border border-border/60 p-4">
          <h2 className="text-sm font-medium">{source.label}</h2>
          {source.quotaAccounts?.map((account) => (
            <div key={account.id} className="space-y-1">
              <h3 className="text-sm font-medium">{account.label}</h3>
              {account.windows.map((window) => {
                const remaining = remainingPercent(window);
                const reset = formatResetsIn(window, source.now, m);
                return (
                  <div
                    key={window.id}
                    className="flex justify-between gap-3 text-sm text-muted-foreground"
                  >
                    <span>{window.label}</span>
                    <span>
                      {showUsed
                        ? gt`${{ used: usageLimitDisplayPercent(remaining, true) }}% used`
                        : gt`${{ remaining }}% left`}
                      {reset ? ` · ${reset}` : ""}
                    </span>
                  </div>
                );
              })}
            </div>
          ))}
        </section>
      ))}
      {notices.length > 0 ? (
        <Alert variant="warning" controlAlignment="first-line">
          <AlertTriangleIcon />
          {notices.map((notice) => (
            <AlertTitle key={notice} className="break-words">
              {notice}
            </AlertTitle>
          ))}
        </Alert>
      ) : null}
      {prompts ? (
        <UsageAccessDialog prompts={prompts} onOpenChange={() => setPrompts(null)} />
      ) : null}
    </div>
  );
}
