import { PROVIDER_DISPLAY_NAMES } from "@concordia/contracts";
import {
  CHATGPT_USAGE_URL,
  elapsedShare,
  paceOf,
  remainingPercent,
  usageLimitDisplayPercent,
} from "@concordia/shared/usageLimits";
import { formatDuration } from "@concordia/shared/usageLimitsCopy";
import { Link } from "@tanstack/react-router";
import { msg, T, useGT, useMessages } from "gt-react";
import { ExternalLinkIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useFormattingLocale } from "../../i18n/I18nProvider";
import { useClientSettings, usePrimarySettings } from "../../hooks/useSettings";
import { ensureLocalApi } from "../../localApi";
import { cn } from "../../lib/utils";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { RedactedSensitiveText } from "../settings/RedactedSensitiveText";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  accountNow,
  hasReset,
  sessionBlock,
  type UsageAccount,
  type UsageSlot,
  usageSlots,
  usageTone,
} from "./usageAccounts.logic";
import {
  checkedAgo,
  USAGE_TONE_TEXT,
  usageCreditsText,
  usageWindowLabel,
} from "./usageAccountCopy";
import { PaceIcon } from "./PaceIcon";
import { useCheckUsageAccount, useUsageCheckStatus } from "./useUsageChecks";

const SLOT_LABEL = {
  session: msg`${{ hours: 5 }}-hour`,
  weekly: msg("Weekly"),
  monthly: msg("Monthly"),
};

function UsageBar({ slot, account, now, checking, current }: BarProps) {
  const gt = useGT();
  const m = useMessages();
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const { window, kind } = slot;
  const label = window
    ? usageWindowLabel(account.driver, window, m)
    : kind === "other"
      ? ""
      : m(SLOT_LABEL[kind]);
  const { state } = account;

  if (!window || hasReset(window, now)) {
    return (
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-3">
          <span className="font-medium text-foreground">{label}</span>
          <span className="text-end text-muted-foreground">
            {window
              ? checking
                ? gt`Reset, checking`
                : gt`Reset, not checked yet`
              : gt`Couldn't check`}
          </span>
        </div>
        <div aria-hidden className="h-1.5 rounded-full border border-dashed border-border" />
      </div>
    );
  }

  const remaining = remainingPercent(window);
  const displayed = usageLimitDisplayPercent(remaining, showUsed);
  const tone = current ? usageTone(window.usedPercent) : null;
  const pace = current ? paceOf(window, now) : null;
  const elapsed = pace ? elapsedShare(window, now) : null;
  const block = sessionBlock(account, state.kind === "ready" ? state.windows : [], window, now);
  const value = showUsed ? gt`${{ used: displayed }}% used` : gt`${{ remaining }}% left`;
  const resets = window.resetsAt
    ? gt`Resets ${{
        time: formatUpcomingTimestamp(window.resetsAt, timestampFormat, now, undefined, m),
      }}, in ${{ duration: formatDuration(Date.parse(window.resetsAt) - now, m) }}`
    : null;
  const even = elapsed === null ? null : Math.round((showUsed ? elapsed : 1 - elapsed) * 100);
  return (
    <SharedTooltipTrigger
      render={<div className="flex min-w-0 flex-col gap-1.5" />}
      disabled={even === null}
      label={
        even === null
          ? null
          : showUsed
            ? gt`Even use would be at ${{ even }}% now`
            : gt`Even use would leave ${{ even }}% now`
      }
    >
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate font-medium text-foreground">{label}</span>
        <span
          className={cn(
            "shrink-0 text-sm leading-none font-semibold tabular-nums",
            tone ? USAGE_TONE_TEXT[tone] : current ? "text-foreground" : "text-muted-foreground",
          )}
        >
          {value}
        </span>
      </div>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={displayed}
        aria-valuetext={resets ? `${value}. ${resets}` : value}
        className="relative"
      >
        <div className="h-1.5 overflow-hidden rounded-full bg-foreground/10 forced-colors:outline">
          <div
            className={cn(
              "h-full rounded-full forced-colors:bg-[Highlight]",
              tone === "error"
                ? "bg-error"
                : tone === "warning"
                  ? "bg-warning"
                  : current
                    ? "bg-foreground/55"
                    : "bg-foreground/25",
            )}
            style={{ width: displayed > 0 ? `max(${displayed}%, 6px)` : 0 }}
          />
        </div>
        {elapsed === null ? null : (
          <span
            aria-hidden
            className="absolute -inset-y-0.5 w-0.5 -translate-x-1/2 rounded-full bg-foreground"
            style={{
              left: `clamp(1px, ${100 * (showUsed ? elapsed : 1 - elapsed)}%, calc(100% - 1px))`,
            }}
          />
        )}
      </div>
      {resets || pace ? (
        <span className="flex items-center justify-between gap-2 text-2xs text-muted-foreground tabular-nums">
          {resets}
          {pace ? <PaceIcon pace={pace} /> : null}
        </span>
      ) : null}
      {block ? (
        <span className="text-2xs font-medium text-foreground">
          {block.usableAt === null
            ? gt`Blocked: the weekly limit is used up`
            : gt`Blocked by the weekly limit for ${{ duration: formatDuration(block.usableAt - now, m) }}`}
        </span>
      ) : null}
    </SharedTooltipTrigger>
  );
}

interface BarProps {
  readonly slot: UsageSlot;
  readonly account: UsageAccount;
  /** On the clock of the account's machine. */
  readonly now: number;
  readonly checking: boolean;
  /** False for a reading that is old or that the last check could not renew. */
  readonly current: boolean;
}

function AccountName({ account }: { readonly account: UsageAccount }) {
  const gt = useGT();
  const { name, nameDetail, email, plan, environmentLabel } = account;
  const driver = PROVIDER_DISPLAY_NAMES[account.driver] ?? account.driver;
  const nameIsEmail = name.includes("@");
  const shortPlan = plan?.replace(/ Subscription$/, "");
  const details = [nameDetail, shortPlan === name ? null : shortPlan, environmentLabel]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="flex min-w-0 flex-1 basis-52 items-start gap-2">
      <ProviderInstanceIcon
        driverKind={account.driver}
        displayName={nameIsEmail ? driver : name}
        accentColor={account.accentColor}
        indicatorBackground="var(--popover)"
        className="size-5"
        iconClassName="size-4"
      />
      <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
        <h3 className="max-w-full truncate text-sm font-semibold text-foreground">
          {nameIsEmail ? driver : name}
        </h3>
        {details ? <span className="wrap-anywhere text-muted-foreground">{details}</span> : null}
        <RedactedSensitiveText
          identity={[account.key, account.workspaceId]}
          value={nameIsEmail ? name : email}
          ariaLabel={gt`Toggle account email visibility`}
          revealTooltip={gt`Click to reveal email`}
          hideTooltip={gt`Click to hide email`}
          className="max-w-full truncate"
        />
      </div>
    </div>
  );
}

/** One account's limits. `columns` puts its windows side by side where there is room. */
export function UsageAccountRow({
  account,
  now: clientNow,
  columns = false,
  refreshing = false,
  onAllowAccess,
  children,
}: {
  readonly account: UsageAccount;
  readonly now: number;
  readonly columns?: boolean;
  /** A refresh of every account is running, so no row calls its reading recent yet. */
  readonly refreshing?: boolean;
  readonly onAllowAccess: (account: UsageAccount) => void;
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const check = useCheckUsageAccount();
  const { state } = account;
  const now = accountNow(account, clientNow);
  const reading = useUsageCheckStatus()(account, clientNow);
  const { failed, old } = reading;
  const checking =
    reading.checking || (refreshing && (state.kind === "ready" || state.kind === "failed"));
  const pastReset = state.kind === "ready" && state.windows.some((window) => hasReset(window, now));
  const needsCheck =
    (state.kind === "ready" || state.kind === "failed") && (failed || old || pastReset);
  const externalUsage = account.limits?.externalUsage;
  const usageCredits = account.limits?.usageCredits;
  const status = checking
    ? gt`Checking…`
    : state.kind === "failed"
      ? gt`Couldn't check`
      : state.kind === "unsupported"
        ? externalUsage?.url === CHATGPT_USAGE_URL
          ? gt`Concordia cannot show limits for ChatGPT connections. View your usage in ChatGPT, or use a Codex CLI subscription login to see limits here.`
          : (state.reason ?? gt`This account does not report usage limits.`)
        : state.kind === "signedOut"
          ? gt`Not signed in`
          : state.kind === "ready"
            ? [failed ? gt`Couldn't check` : null, checkedAgo(state.checkedAt, now, m)]
                .filter(Boolean)
                .join(" · ")
            : state.kind === "hub"
              ? gt`Runs through ${{ hub: state.label }}, which does not say which of its accounts a chat uses.`
              : state.kind === "unavailable"
                ? gt`This chat's account is not available. It was removed, turned off or cannot run here.`
                : null;
  // A provider's reason can be long, so it gets its own line.
  const statusBesideName =
    state.kind === "ready" ||
    state.kind === "checking" ||
    state.kind === "failed" ||
    state.kind === "signedOut";
  const statusLine = (
    <div className="flex min-h-5 flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground">
      <span
        role="status"
        className={cn(needsCheck && !checking && "font-medium text-warning-foreground")}
      >
        {status}
      </span>
      {needsCheck && !checking && account.checkInstanceId !== null ? (
        <Button size="xs" variant="outline" onClick={() => void check(account)}>
          {gt`Check again`}
        </Button>
      ) : null}
      {externalUsage ? (
        <Button
          size="xs"
          variant="outline"
          onClick={() => void ensureLocalApi().shell.openExternal(externalUsage.url)}
        >
          {gt`Manage usage`}
          <ExternalLinkIcon aria-hidden />
        </Button>
      ) : null}
      {state.kind === "unavailable" ? <AccountSettingsLink /> : null}
    </div>
  );
  return (
    <section aria-busy={checking} className="flex min-w-0 flex-col gap-3 text-xs">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <AccountName account={account} />
        {statusBesideName ? statusLine : null}
      </div>
      {state.kind === "ready" ? (
        <div className={cn("grid gap-x-6 gap-y-3", columns && "md:grid-cols-3")}>
          {usageSlots(account, state.windows)
            // An empty slot is only worth a line when the check for it failed.
            .filter((slot) => slot.window !== null || state.partial)
            .map((slot) => (
              <UsageBar
                key={slot.key}
                slot={slot}
                account={account}
                now={now}
                checking={checking}
                current={!failed && !old}
              />
            ))}
          {usageCredits ? (
            <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
              <span className="font-medium text-foreground">{gt`Usage credits`}</span>
              <span
                className={cn(
                  "text-end tabular-nums",
                  failed || old ? "text-muted-foreground" : "font-semibold text-foreground",
                )}
              >
                {usageCreditsText(usageCredits, m, locale)}
              </span>
            </div>
          ) : null}
        </div>
      ) : state.kind === "needsAccess" ? (
        <Button
          size="xs"
          variant="outline"
          className="self-start"
          onClick={() => onAllowAccess(account)}
        >
          {gt`Allow usage access`}
        </Button>
      ) : statusBesideName ? null : (
        statusLine
      )}
      {children}
    </section>
  );
}

function AccountSettingsLink() {
  return (
    <Link to="/settings/accounts" className="text-xs text-primary underline underline-offset-4">
      <T>Set up an account in Settings</T>
    </Link>
  );
}

export function NoUsageAccounts() {
  return (
    <div className="flex flex-col items-start gap-1 text-sm">
      <p className="text-foreground">
        <T>No account reports usage</T>
      </p>
      <AccountSettingsLink />
    </div>
  );
}
