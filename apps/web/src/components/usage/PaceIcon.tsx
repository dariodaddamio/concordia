import type { LimitPace } from "@concordia/shared/usageLimits";
import { msg, useMessages } from "gt-react";
import { GaugeIcon, TrendingDownIcon, TrendingUpIcon } from "lucide-react";

import { SharedTooltipTrigger } from "../ui/shared-tooltip";

const PACE: Record<LimitPace, { readonly label: string; readonly icon: typeof GaugeIcon }> = {
  ahead: {
    label: msg("Ahead of pace: spending faster than the window elapses"),
    icon: TrendingUpIcon,
  },
  on: { label: msg("On pace with the window"), icon: GaugeIcon },
  under: {
    label: msg("Under pace: headroom left for the rest of the window"),
    icon: TrendingDownIcon,
  },
};

export function PaceIcon({ pace }: { readonly pace: LimitPace }) {
  const Icon = PACE[pace].icon;
  const m = useMessages();
  return (
    <SharedTooltipTrigger
      render={
        <span
          role="img"
          aria-label={m(PACE[pace].label)}
          className="inline-flex text-muted-foreground"
        />
      }
      label={m(PACE[pace].label)}
    >
      <Icon className="size-3.5" aria-hidden />
    </SharedTooltipTrigger>
  );
}
