import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, HostPressureLevel } from "@concordia/contracts";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { useLiveHostResources } from "../../hooks/useLiveHostResources";
import { activityComputersAtom, openComputerActivityDialog } from "../../state/computerActivity";
import { environmentHostPressureAtom } from "../../state/presentation";
import { percentOf } from "../chat/ThreadDetailsMachineLoad.logic";
import { ComputerActivityPanel } from "../computer/ComputerActivityPanel";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarMenuButton, SidebarMenuItem, useSidebarMobile } from "../ui/sidebar";

/** Its own component, so that a hidden meter measures nothing. */
export function SidebarComputerMeter() {
  const environmentId = useAtomValue(
    activityComputersAtom,
    (computers) => computers[0]?.environmentId ?? null,
  );
  return environmentId === null ? null : <Meter environmentId={environmentId} />;
}

function Meter({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const resources = useLiveHostResources(environmentId);
  const pressure = useAtomValue(environmentHostPressureAtom, (all) => all.get(environmentId));
  const cpu =
    resources === null || resources.cpuUtilization === null
      ? null
      : percentOf(resources.cpuUtilization);
  const memory =
    resources === null || resources.totalMemoryBytes === 0
      ? null
      : percentOf(1 - resources.availableMemoryBytes / resources.totalMemoryBytes);
  const label =
    memory === null
      ? gt`What the computer is busy with`
      : cpu === null
        ? gt`Memory ${{ memory }}%`
        : gt`Processor ${{ cpu }}%, memory ${{ memory }}%`;
  const button = (
    <SidebarMenuButton
      aria-label={label}
      onClick={
        isMobile
          ? () => {
              setOpenMobile(false);
              openComputerActivityDialog(environmentId);
            }
          : undefined
      }
      size="icon"
      type="button"
    />
  );
  return (
    <SidebarMenuItem className="min-w-0 basis-9">
      <Popover open={open} onOpenChange={setOpen}>
        <SharedTooltipTrigger
          render={isMobile ? button : <PopoverTrigger render={button} />}
          label={label}
        >
          <LoadBars
            bars={[
              { percent: cpu, level: pressure?.cpu },
              { percent: memory, level: pressure?.memory },
            ]}
          />
        </SharedTooltipTrigger>
        <PopoverPopup side="top" align="start" width="lg">
          <PopoverTitle>
            <T>What the computer is busy with</T>
          </PopoverTitle>
          <div className="mt-2">
            <ComputerActivityPanel environmentId={environmentId} onLeave={() => setOpen(false)} />
          </div>
        </PopoverPopup>
      </Popover>
    </SidebarMenuItem>
  );
}

/** The room inside a bar's outline. */
const BAR_LEVEL = { top: 4, height: 16 };

const BAR_COLORS = {
  none: { className: undefined, fillOpacity: 0.45 },
  elevated: { className: "text-warning-foreground", fillOpacity: 1 },
  severe: { className: "text-error-foreground", fillOpacity: 1 },
} as const;

/**
 * The processor and the memory as two bars, drawn like the outline icons beside them. A calm level
 * is lighter than the outline, so that a full bar does not weigh more than they do. A bar that runs
 * short takes the color, so that it says which of the two it is.
 */
function LoadBars({
  bars,
}: {
  readonly bars: ReadonlyArray<{
    readonly percent: number | null;
    readonly level: HostPressureLevel | undefined;
  }>;
}) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      {bars.map(({ percent, level = "none" }, index) => {
        const x = index === 0 ? 3 : 14;
        const height = (BAR_LEVEL.height * (percent ?? 0)) / 100;
        const { className, fillOpacity } = BAR_COLORS[level];
        return (
          // oxlint-disable-next-line react/no-array-index-key -- The processor is always first.
          <g key={index} className={className} data-level={level}>
            <rect
              x={x + 1}
              y={BAR_LEVEL.top + BAR_LEVEL.height - height}
              width="5"
              height={height}
              fill="currentColor"
              fillOpacity={fillOpacity}
              stroke="none"
            />
            <rect x={x} y="3" width="7" height="18" rx="2" />
          </g>
        );
      })}
    </svg>
  );
}
