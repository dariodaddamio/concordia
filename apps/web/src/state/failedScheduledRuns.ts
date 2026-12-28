import { arrayElementsEqual } from "@concordia/client-runtime/state/entities";
import type { EnvironmentId, ScheduledTask } from "@concordia/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { environmentPresentations } from "./presentation";
import { serverEnvironment } from "./server";

export interface FailedScheduledRun {
  /** Stays the same while this run is the task's last one. */
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly task: ScheduledTask;
}

const runsByTask = new WeakMap<ScheduledTask, FailedScheduledRun>();

/** Runs that failed before a chat existed. A failure that has a chat waits there like any turn. */
export const failedScheduledRunsAtom = Atom.make((get): ReadonlyArray<FailedScheduledRun> => {
  const runs: FailedScheduledRun[] = [];
  for (const environmentId of get(environmentPresentations.serverConfigsAtom).keys()) {
    const live = AsyncResult.getOrElse(
      get(serverEnvironment.scheduledTasksLive({ environmentId, input: {} })),
      () => null,
    );
    for (const task of live?.tasks ?? []) {
      if (!task.enabled || task.lastRunNotSent !== true) continue;
      const run = runsByTask.get(task) ?? {
        key: `${environmentId}:${task.id}:${task.lastRunAt}`,
        environmentId,
        task,
      };
      runsByTask.set(task, run);
      runs.push(run);
    }
  }
  return runs;
}).pipe(
  Atom.withEquality(arrayElementsEqual<FailedScheduledRun>),
  Atom.withLabel("web-failed-scheduled-runs"),
);
