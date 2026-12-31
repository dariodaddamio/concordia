import type { AttentionItem, LaterEntry } from "@concordia/client-runtime/state/attention";
import { REFUSED_COMMAND_QUESTION } from "@concordia/client-runtime/state/thread-requests";
import type { TimestampFormat } from "@concordia/contracts/settings";
import { msg, part, plural } from "gt-react";
import {
  CircleAlertIcon,
  EyeIcon,
  FlagIcon,
  type LucideIcon,
  MessageCircleQuestionIcon,
  PauseIcon,
  PointerIcon,
  RotateCcwIcon,
  ShieldQuestionIcon,
  UserRoundIcon,
} from "lucide-react";

import type { MessageResolver } from "../../i18n/messages";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { getThreadErrorBannerMessage } from "../chat/ThreadErrorBanner";
import { restartLossLine } from "../chat/RestartLossBanner";
import { accountWaitLine, noAccountOfRoleLine } from "../chat/UsageLimitRecoveryBanner";

export const ATTENTION_KINDS: Record<
  AttentionItem["kind"],
  { readonly Icon: LucideIcon; readonly tone: string; readonly label: string }
> = {
  approval: { Icon: ShieldQuestionIcon, tone: "text-warning", label: msg("Approval") },
  question: { Icon: MessageCircleQuestionIcon, tone: "text-info", label: msg("Question") },
  action: { Icon: PointerIcon, tone: "text-info", label: msg("Needs you") },
  guest: { Icon: UserRoundIcon, tone: "text-guest-foreground", label: msg("Guest request") },
  flag: { Icon: FlagIcon, tone: "text-info", label: msg("Flagged by the agent") },
  limit: { Icon: PauseIcon, tone: "text-warning", label: msg("Usage limit") },
  restart: { Icon: RotateCcwIcon, tone: "text-warning", label: msg("Cut off by a restart") },
  failed: { Icon: CircleAlertIcon, tone: "text-error", label: msg("Failed") },
};

/** What the user is to do with an item: choose, act or look. */
export const STEP_ICONS: Record<LaterEntry["item"]["kind"], LucideIcon> = {
  decide: MessageCircleQuestionIcon,
  do: PointerIcon,
  check: EyeIcon,
};

/** What is needed, in one line. */
export function attentionLine(
  item: AttentionItem,
  timestampFormat: TimestampFormat,
  nowMs: number,
  resolve: MessageResolver,
  /** The name of the account a chat at its limit waits for. */
  account: string | null,
  otherProviderOnly: boolean,
): string {
  switch (item.kind) {
    case "approval":
      if (item.refusedCommand !== null) return resolve(REFUSED_COMMAND_QUESTION);
      return item.prompt === null
        ? resolve(msg("Approval needed"))
        : resolve(msg`Approve: ${{ request: item.prompt }}`);
    case "question":
      return item.prompt ?? resolve(msg("Input needed"));
    case "action":
      return item.prompt ?? resolve(msg("Waits for something only you can do"));
    case "flag":
      return item.prompt;
    case "guest":
      return resolve(
        msg`${plural(
          { count: item.count },
          {
            one: part`${{ count: item.count }} guest message to review`,
            other: part`${{ count: item.count }} guest messages to review`,
          },
        )}`,
      );
    case "limit": {
      if (item.role !== null && (item.until === null || Date.parse(item.until) > nowMs)) {
        const line = attentionLine(
          { ...item, role: null },
          timestampFormat,
          nowMs,
          resolve,
          account,
          otherProviderOnly,
        );
        return `${noAccountOfRoleLine(item.role, resolve, otherProviderOnly)} ${line}`;
      }
      if (item.gaveUp) return resolve(msg("Still at the usage limit after several tries"));
      if (item.until === null || !(Date.parse(item.until) > nowMs)) {
        return resolve(msg("Paused at the usage limit"));
      }
      const time = formatUpcomingTimestamp(item.until, timestampFormat, nowMs, undefined, resolve);
      if (account !== null)
        return accountWaitLine(account, time, item.autoResume, resolve, item.retry);
      return item.autoResume
        ? resolve(msg`Paused at the usage limit, resumes ${{ time }}`)
        : resolve(msg`Paused at the usage limit, resets ${{ time }}`);
    }
    case "restart":
      return restartLossLine(item.loss, resolve);
    case "failed":
      return item.prompt === null
        ? resolve(msg("The last turn failed"))
        : getThreadErrorBannerMessage(item.prompt);
  }
}
