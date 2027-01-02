import { AuthOrchestrationOperateScope } from "@concordia/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { CircleAlertIcon, RotateCwIcon } from "lucide-react";
import { useState } from "react";

import { CAP_CENTERED } from "../../lib/capCentered";
import { cn } from "../../lib/utils";
import { useRelativeTimeState } from "../../hooks/useRelativeTimeState";
import { useEnvironment } from "../../state/environments";
import type { FailedScheduledRun } from "../../state/failedScheduledRuns";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { RowAction } from "./RowAction";

/** Scheduled runs that failed before a chat existed, so only the task can show them. */
export function FailedScheduledRuns({
  runs,
  showMachine,
  onOpened,
}: {
  readonly runs: ReadonlyArray<FailedScheduledRun>;
  readonly showMachine: boolean;
  readonly onOpened: () => void;
}) {
  if (runs.length === 0) return null;
  return (
    <ul className="flex flex-col gap-0.5 border-t border-border/60 p-1 first:border-t-0">
      {runs.map((run) => (
        <FailedRunRow key={run.key} run={run} showMachine={showMachine} onOpened={onOpened} />
      ))}
    </ul>
  );
}

function FailedRunRow({
  run: { environmentId, task },
  showMachine,
  onOpened,
}: {
  readonly run: FailedScheduledRun;
  readonly showMachine: boolean;
  readonly onOpened: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const machine = useEnvironment(environmentId);
  const failedAt = useRelativeTimeState(task.lastRunAt);
  const allowed = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const runNow = useOrchestrationCommand(serverEnvironment.runScheduledTaskNow);
  const [running, setRunning] = useState(false);
  const line = task.lastRunError ?? gt`Scheduled task failed`;
  return (
    <li className="flex items-start rounded-md hover:bg-accent">
      <button
        type="button"
        data-attention-open
        onClick={() => {
          onOpened();
          void navigate({
            to: "/settings/scheduled-tasks",
            search: { environmentId, taskId: task.id },
          });
        }}
        className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5 rounded-md px-2.5 py-2 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <CircleAlertIcon
          role="img"
          aria-label={gt`Scheduled task failed`}
          className="mt-0.5 size-4 shrink-0 text-error"
        />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <SharedTooltipTrigger
            render={
              <span dir="auto" className={cn("truncate text-foreground text-sm", CAP_CENTERED)} />
            }
            label={line}
            side="bottom"
          >
            {line}
          </SharedTooltipTrigger>
          <span className="flex min-w-0 gap-1 text-muted-foreground text-xs">
            <span dir="auto" className="truncate">
              {task.title}
            </span>
            {showMachine && machine ? (
              <span className="max-w-1/3 shrink-0 truncate">{`· ${machine.label}`}</span>
            ) : null}
            {failedAt.status !== "relative" ? null : (
              <span className="shrink-0 tabular-nums">{`· ${failedAt.value}`}</span>
            )}
          </span>
        </span>
      </button>
      <RowAction
        label={gt`Run again`}
        icon={<RotateCwIcon />}
        disabled={!allowed || running}
        onClick={() => {
          setRunning(true);
          void runNow({ environmentId, input: { id: task.id } }).then(() => setRunning(false));
        }}
      />
    </li>
  );
}
