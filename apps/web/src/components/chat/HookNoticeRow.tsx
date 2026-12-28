import type { OrchestrationV2HookNotice } from "@concordia/contracts";
import { formatDuration } from "@concordia/shared/orchestrationTimingCopy";
import type { TimestampFormat } from "@concordia/contracts/settings";
import { useGT, useMessages } from "gt-react";
import { WebhookIcon } from "lucide-react";

import { TimelineRowTimestamp } from "./TimelineRowParts";
import { WorkLogRow } from "./WorkLog";

/** A hook that stopped something or ran out of time, and what to do about it. */
export function HookNoticeRow({
  hook,
  createdAt,
  timestampFormat,
}: {
  readonly hook: OrchestrationV2HookNotice;
  readonly createdAt: string;
  readonly timestampFormat: TimestampFormat;
}) {
  const gt = useGT();
  const m = useMessages();
  const { name, outcome, reason } = hook;
  return (
    <WorkLogRow
      data-v2-item-type="hook_notice"
      wrapLabel
      icon={
        <span className="flex size-4 items-center justify-center text-warning">
          <WebhookIcon aria-hidden className="block size-4 shrink-0 stroke-2" />
        </span>
      }
      label={
        <span className="whitespace-pre-line wrap-anywhere">
          {outcome === "timed_out"
            ? gt`The hook ${{ name }} was not finished after ${{ time: formatDuration(hook.durationMs, m) }} and was stopped.`
            : reason === undefined
              ? gt`The hook ${{ name }} blocked this step.`
              : gt`The hook ${{ name }} blocked this step: ${{ reason }}`}{" "}
          <span className="opacity-70">
            {outcome === "timed_out"
              ? gt`Find out why it is slow, or give it more time where it is set up. Settings → Accounts & limits lists your hooks.`
              : gt`If this should be allowed, change the hook. Settings → Accounts & limits lists your hooks.`}
          </span>
        </span>
      }
      trailing={
        <TimelineRowTimestamp
          createdAt={createdAt}
          timestampFormat={timestampFormat}
          alwaysVisible
        />
      }
    />
  );
}
