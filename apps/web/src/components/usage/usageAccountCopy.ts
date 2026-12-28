import type {
  ProviderDriverKind,
  ServerProviderCreditAmount,
  ServerProviderUsageCredits,
  ServerProviderUsageWindow,
} from "@concordia/contracts";
import { msg } from "gt-react";

import type { MessageResolver } from "../../i18n/messages";
import type { UsageTone } from "./usageAccounts.logic";

export const USAGE_TONE_TEXT: Record<NonNullable<UsageTone>, string> = {
  error: "text-error-foreground",
  warning: "text-warning-foreground",
};

/** The length of a rolling window reads better than "Session", which also names a chat's run. */
export function usageWindowLabel(
  driver: ProviderDriverKind,
  window: Pick<ServerProviderUsageWindow, "id" | "kind" | "label" | "windowDurationMins">,
  m: MessageResolver,
): string {
  if (driver !== "codex" && driver !== "claudeAgent") return window.label;
  if (window.kind === "session") {
    const hours = Math.round((window.windowDurationMins ?? 300) / 60);
    return m(msg`${{ hours }}-hour`);
  }
  if (window.kind === "weekly") {
    return window.label === "Weekly" ? m(msg("Weekly")) : m(msg`${{ model: window.label }} weekly`);
  }
  if (window.kind === "monthly" && window.id !== "individual") return m(msg("Monthly"));
  return window.label;
}

/** Money keeps every decimal the provider sent; credits drop the zeros Codex pads them with. */
function creditAmount({ value, currency }: ServerProviderCreditAmount, locale?: string): string {
  if (currency === undefined) {
    return Number.isFinite(Number(value))
      ? new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(
          value as Intl.StringNumericLiteral,
        )
      : value;
  }
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      minimumFractionDigits: value.split(".")[1]?.length ?? 0,
      maximumFractionDigits: value.split(".")[1]?.length ?? 0,
    }).format(value as Intl.StringNumericLiteral);
  } catch {
    return `${value} ${currency}`;
  }
}

export function usageCreditsText(
  { balance, spend, limitReached }: ServerProviderUsageCredits,
  m: MessageResolver,
  locale?: string,
): string {
  const parts: string[] = [];
  if (balance === "unlimited") {
    parts.push(m(msg({ context: "an account's paid credits have no limit" })`Unlimited`));
  } else if (balance) {
    parts.push(m(msg`${{ balance: creditAmount(balance, locale) }} left`));
  }
  if (spend) {
    const used = creditAmount(spend.used, locale);
    parts.push(
      m(
        spend.limit
          ? msg`${{ used }} of ${{ limit: creditAmount(spend.limit, locale) }} used`
          : msg`${{ used }} used`,
      ),
    );
  }
  if (limitReached) {
    parts.push(m(msg({ context: "an account's paid credits are used up" })`Limit reached`));
  }
  return parts.join(" · ");
}

/** How old a reading is. The server keeps the last good one when a check fails. */
export function checkedAgo(checkedAt: string, now: number, m: MessageResolver): string {
  const minutes = Math.floor((now - Date.parse(checkedAt)) / 60_000);
  if (minutes < 1) return m(msg("Checked just now"));
  if (minutes < 60) return m(msg`Checked ${{ minutes }} min ago`);
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return m(msg`Checked ${{ hours }} h ago`);
  return m(msg`Checked ${{ days: Math.floor(hours / 24) }} d ago`);
}
