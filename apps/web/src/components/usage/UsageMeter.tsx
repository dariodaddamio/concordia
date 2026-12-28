import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@concordia/client-runtime/environment";
import type {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  ScopedThreadRef,
  UsageLimitSourceSnapshots,
} from "@concordia/contracts";
import { remainingPercent, usageLimitDisplayPercent } from "@concordia/shared/usageLimits";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { AlertTriangleIcon, HistoryIcon } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { RefreshIcon } from "../ui/refresh-icon";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { UsageAccessDialog, type UsageAccessPrompt } from "./UsageAccessDialog";
import { NoUsageAccounts, UsageAccountRow } from "./UsageAccountRow";
import { checkedAgo, USAGE_TONE_TEXT, usageWindowLabel } from "./usageAccountCopy";
import {
  accessPromptsFor,
  accountNow,
  collectUsageAccounts,
  resolveChatUsageAccount,
  type UsageAccount,
  usageMeterReading,
  type UsageTone,
  usageTone,
} from "./usageAccounts.logic";
import { UsageDetails } from "./UsageDetails";
import { registerUsageMeter, setUsagePopupOpen, useUsagePopupStore } from "./usagePopupStore";
import {
  useCheckAfterReset,
  useCheckEnvironmentUsage,
  useUsageCheckStatus,
} from "./useUsageChecks";

const RING_RADIUS = 6;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

function UsageRing({
  percent,
  tone,
}: {
  readonly percent: number | null;
  readonly tone: UsageTone;
}) {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="size-4 -rotate-90">
      <circle
        cx="8"
        cy="8"
        r={RING_RADIUS}
        fill="none"
        strokeWidth="2.5"
        className="stroke-foreground/15"
        strokeDasharray={percent === null ? "2.5 2.2" : undefined}
      />
      {percent !== null && percent > 0 ? (
        <circle
          cx="8"
          cy="8"
          r={RING_RADIUS}
          fill="none"
          strokeWidth="2.5"
          className={
            tone === "error"
              ? "stroke-error"
              : tone === "warning"
                ? "stroke-warning"
                : "stroke-foreground/70"
          }
          strokeDasharray={`${(percent / 100) * RING_LENGTH} ${RING_LENGTH}`}
        />
      ) : null}
    </svg>
  );
}

export interface UsageMeterProps {
  readonly threadRef: ScopedThreadRef;
  readonly providerInstanceId: ProviderInstanceId | null;
  /** Names the account when its instance is gone. */
  readonly driver: ProviderDriverKind;
  readonly model: string | null;
  readonly sources: UsageLimitSourceSnapshots;
}

/** How full this chat's account is. Opens the pop-up with every account's limits. */
export function UsageMeter({
  threadRef,
  providerInstanceId,
  driver,
  model,
  sources,
}: UsageMeterProps) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId } = threadRef;
  const key = scopedThreadKey(threadRef);
  const open = useUsagePopupStore((state) => state.openKey === key);
  const [accessPrompts, setAccessPrompts] = useState<readonly UsageAccessPrompt[] | null>(null);
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const account = resolveChatUsageAccount({
    environmentId,
    instanceId: providerInstanceId,
    driver,
    providers,
    sources,
  });
  useCheckAfterReset(account ? [account] : [], now);
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- tells the pop-up store which chats have a header on screen
  useEffect(() => registerUsageMeter(key), [key]);

  const reading = usageMeterReading(account, model, now);
  const window = reading.kind === "window" ? reading.window : null;
  const percent = window ? usageLimitDisplayPercent(remainingPercent(window), showUsed) : null;
  const statusOf = useUsageCheckStatus();
  const status = account ? statusOf(account, now) : null;
  // An old number must not look like a new one, so it loses its color and the ring.
  const outdated = window === null ? null : status?.failed ? "failed" : status?.old ? "old" : null;
  const tone = window && !outdated ? usageTone(window.usedPercent) : null;
  const age =
    account?.state.kind === "ready"
      ? checkedAgo(account.state.checkedAt, accountNow(account, now), m)
      : null;
  // On a phone the icon is all that tells these states from a check that is still running.
  const settled = status !== null && !status.checking;
  const icon =
    outdated ??
    (settled && reading.kind === "failed"
      ? "failed"
      : settled && reading.kind === "reset"
        ? "old"
        : null);
  const label = (() => {
    if (window && account) return usageWindowLabel(account.driver, window, m);
    switch (reading.kind) {
      case "checking":
        return gt`Checking`;
      case "failed":
        return status?.checking ? gt`Checking` : gt`Couldn't check`;
      case "reset":
        return status?.checking ? gt`Reset, checking` : gt`Reset, not checked yet`;
      case "needsAccess":
        return gt`Allow usage access`;
      case "unsupported":
        return gt`No limits reported`;
      case "signedOut":
        return gt`Not signed in`;
      case "hub":
        return gt`Runs through a hub`;
      case "unavailable":
        return gt`Account not available`;
      default:
        return gt`Usage`;
    }
  })();
  const shownLabel = outdated === "failed" ? gt`Couldn't check` : outdated === "old" ? age : label;
  const value = percent === null ? null : showUsed ? `${percent}%` : gt`${{ percent }}% left`;
  const summary =
    percent === null
      ? label
      : showUsed
        ? gt`${{ label }}: ${{ used: percent }}% used`
        : gt`${{ label }}: ${{ remaining: percent }}% left`;

  return (
    <>
      <Popover open={open} onOpenChange={(next) => setUsagePopupOpen(key, next)}>
        <PopoverTrigger
          render={
            <Button
              size="sm"
              variant="ghost"
              aria-label={[
                gt`Usage limits`,
                summary,
                outdated === "failed" ? gt`Couldn't check` : null,
                outdated ? age : null,
              ]
                .filter(Boolean)
                .join(". ")}
              data-usage-meter
            />
          }
        >
          {icon === "failed" ? (
            <AlertTriangleIcon aria-hidden className="size-4 text-warning-foreground" />
          ) : icon === "old" ? (
            <HistoryIcon aria-hidden className="size-4 text-muted-foreground" />
          ) : (
            <UsageRing percent={percent} tone={tone} />
          )}
          <span
            className={cn(
              "max-w-36 truncate text-xs text-muted-foreground max-sm:sr-only",
              tone && USAGE_TONE_TEXT[tone],
            )}
          >
            {shownLabel}
          </span>
          {value ? (
            <span
              className={cn(
                "text-xs font-semibold tabular-nums",
                tone ? USAGE_TONE_TEXT[tone] : outdated && "font-normal text-muted-foreground",
              )}
            >
              {value}
            </span>
          ) : null}
        </PopoverTrigger>
        <PopoverPopup
          side="bottom"
          align="end"
          width="lg"
          padding="none"
          aria-label={gt`Usage limits`}
          touchBackdrop
        >
          <UsagePopup
            environmentId={environmentId}
            current={account}
            now={now}
            onClose={() => setUsagePopupOpen(key, false)}
            onAskAccess={(prompts) => {
              // Dialogs stack under pop-ups, so the pop-up closes first.
              setUsagePopupOpen(key, false);
              setAccessPrompts(prompts);
            }}
          />
        </PopoverPopup>
      </Popover>
      {accessPrompts ? (
        <UsageAccessDialog prompts={accessPrompts} onOpenChange={() => setAccessPrompts(null)} />
      ) : null}
    </>
  );
}

function UsagePopup({
  environmentId,
  current,
  now,
  onClose,
  onAskAccess,
}: {
  readonly environmentId: EnvironmentId;
  readonly current: UsageAccount | null;
  readonly now: number;
  readonly onClose: () => void;
  readonly onAskAccess: (prompts: readonly UsageAccessPrompt[]) => void;
}) {
  const gt = useGT();
  const [tab, setTab] = useState<"limits" | "details">("limits");
  const [showAll, setShowAll] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const accounts = collectUsageAccounts(presentations);
  // The list knows whether another account carries the same name.
  const listed = accounts.find((account) => account.key === current?.key);
  const first = current && { ...current, nameDetail: listed?.nameDetail ?? null };
  const hubIds = current?.state.kind === "hub" ? current.state.sourceIds : [];
  const inHub = (account: UsageAccount) =>
    account.environmentId === environmentId &&
    account.sourceId !== null &&
    hubIds.includes(account.sourceId);
  const hubAccounts = accounts.filter(inHub);
  const others = accounts.filter((account) => account.key !== current?.key && !inHub(account));
  useCheckAfterReset(showAll ? others : [], now);
  const checkEnvironment = useCheckEnvironmentUsage();
  const refresh = (automatic: boolean) =>
    Promise.all(
      Array.from(presentations, ([id, presentation]) =>
        presentation.connection.phase === "connected" && presentation.serverConfig !== null
          ? checkEnvironment(id, accounts, automatic)
          : undefined,
      ),
    );
  const refreshOnOpen = useEffectEvent(() => void refresh(true));
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- asks the server for new readings when the pop-up opens, spaced like the Usage page
  useEffect(() => refreshOnOpen(), []);

  const allowAccess = (account: UsageAccount) => onAskAccess(accessPromptsFor(account));
  return (
    // Shorter than the space available, so the pop-up keeps clear of the window's edge.
    <div className="flex max-h-[calc(var(--available-height)-(--spacing(4)))] flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 px-4 pt-4 pb-3">
        <ToggleGroup
          aria-label={gt`Usage view`}
          variant="segmented"
          value={[tab]}
          onValueChange={(next) => {
            if (next[0] === "limits" || next[0] === "details") setTab(next[0]);
          }}
        >
          <Toggle value="limits">{gt`Limits`}</Toggle>
          <Toggle value="details">{gt`Details`}</Toggle>
        </ToggleGroup>
        {tab === "limits" && accounts.length > 0 ? (
          <Button
            size="icon-sm"
            variant="ghost-muted"
            aria-label={gt`Refresh limits`}
            aria-busy={refreshing}
            disabled={refreshing}
            onClick={() => {
              setRefreshing(true);
              void refresh(false).finally(() => setRefreshing(false));
            }}
          >
            <RefreshIcon refreshing={refreshing} />
          </Button>
        ) : null}
      </div>
      <div className="flex min-h-0 flex-col gap-4 overflow-y-auto overscroll-contain px-4 pt-1 pb-4">
        {tab === "details" ? (
          <UsageDetails environmentId={environmentId} onAskAccess={onAskAccess} />
        ) : (
          <>
            {first && (accounts.length > 0 || first.state.kind === "unavailable") ? (
              <UsageAccountRow
                account={first}
                now={now}
                refreshing={refreshing}
                onAllowAccess={allowAccess}
              />
            ) : null}
            {accounts.length === 0 && first?.state.kind !== "unavailable" ? (
              <NoUsageAccounts />
            ) : null}
            {[...hubAccounts, ...(showAll ? others : [])].map((account) => (
              <div key={account.key} className="border-t border-border/60 pt-4">
                <UsageAccountRow
                  account={account}
                  now={now}
                  refreshing={refreshing}
                  onAllowAccess={allowAccess}
                />
              </div>
            ))}
          </>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border/60 px-4 py-3">
        {tab === "limits" && others.length > 0 ? (
          <Button
            size="sm"
            variant="outline"
            aria-expanded={showAll}
            onClick={() => setShowAll((shown) => !shown)}
          >
            {showAll ? gt`Show only this chat's account` : gt`Show all usage limits`}
          </Button>
        ) : null}
        <Link
          to="/usage"
          onClick={onClose}
          className="ms-auto text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          <T>Open usage page</T>
        </Link>
      </div>
    </div>
  );
}
