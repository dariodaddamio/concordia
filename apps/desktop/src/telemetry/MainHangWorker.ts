// oxlint-disable effecttsgo/global-timers -- This thread has no Effect runtime, and keeps its own time.
// oxlint-disable effecttsgo/global-date -- Records carry wall-clock times from outside any Effect runtime.
// oxlint-disable effecttsgo/node-builtin-import -- The process can be killed at any moment, so writes are synchronous.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeWorkerThreads from "node:worker_threads";

import { type MainActivity, makeMainActivity } from "./MainActivity.ts";
import type { MainHangWorkerData } from "./MainHangWatcher.ts";

const HANG_AFTER_MS = 5_000;
const UPDATE_MS = 5_000;
const FREQUENT_UPDATES_MS = 3 * 60_000;
const SLOW_UPDATE_MS = 60_000;
/** A gap this long in this thread's own timer means the computer slept. */
const SLEPT_AFTER_MS = 10_000;
const RECORD_MAX_BYTES = 256 * 1024;

function watch({ buffer, logDir, beatMs }: MainHangWorkerData) {
  const activity = makeMainActivity(buffer);
  const recordPath = NodePath.join(logDir, "main-hangs.ndjson");
  const append = (record: Record<string, unknown>) => {
    try {
      const size = NodeFS.statSync(recordPath, { throwIfNoEntry: false })?.size ?? 0;
      if (size > RECORD_MAX_BYTES) NodeFS.renameSync(recordPath, `${recordPath}.1`);
      NodeFS.appendFileSync(
        recordPath,
        `${JSON.stringify({ at: new Date().toISOString(), pid: process.pid, ...record })}\n`,
      );
    } catch {
      // A full disk or a missing log folder must not end the watch.
    }
  };
  const describe = ({ startedAt, endedAt, ...rest }: MainActivity, now: number) => ({
    ...rest,
    startedAt: new Date(startedAt).toISOString(),
    ...(endedAt === undefined
      ? { openForMs: Math.round(now - startedAt) }
      : { durationMs: Math.round((endedAt - startedAt) * 10) / 10 }),
  });
  const usage = (since: NodeJS.CpuUsage) => {
    const { user, system } = process.cpuUsage(since);
    return {
      // Near zero when the main thread waits, near the hang's length when it spins.
      processCpuMs: Math.round((user + system) / 1_000),
      processRssBytes: process.memoryUsage.rss(),
    };
  };

  let beats = activity.beats();
  let respondedAt = Date.now();
  let cpu = process.cpuUsage();
  let tickedAt = respondedAt;
  let hang: { readonly since: string; reportedMs: number } | undefined;

  setInterval(() => {
    const now = Date.now();
    const gap = now - tickedAt;
    tickedAt = now;
    // Time asleep is not time hung; neither is a clock that was set back.
    if (gap > SLEPT_AFTER_MS || gap < 0) respondedAt += gap;
    const hungForMs = now - respondedAt;
    const seen = activity.beats();
    if (seen !== beats || activity.isWaitingForUser()) {
      if (hang) append({ type: "hang-ended", hungSince: hang.since, hungForMs, ...usage(cpu) });
      hang = undefined;
      beats = seen;
      respondedAt = now;
      cpu = process.cpuUsage();
      return;
    }
    if (!hang) {
      if (hungForMs < HANG_AFTER_MS) return;
      const activities = activity.read();
      hang = { since: new Date(respondedAt).toISOString(), reportedMs: hungForMs };
      append({
        type: "hang-started",
        hungSince: hang.since,
        hungForMs,
        ...usage(cpu),
        open: activities.filter((item) => item.endedAt === undefined).map((i) => describe(i, now)),
        recent: activities
          .filter((item) => item.endedAt !== undefined)
          .toSorted((a, b) => b.endedAt! - a.endedAt!)
          .map((item) => describe(item, now)),
      });
      return;
    }
    const every = hungForMs < FREQUENT_UPDATES_MS ? UPDATE_MS : SLOW_UPDATE_MS;
    if (hungForMs - hang.reportedMs < every) return;
    hang.reportedMs = hungForMs;
    append({ type: "hang-continues", hungSince: hang.since, hungForMs, ...usage(cpu) });
  }, beatMs);
}

watch(NodeWorkerThreads.workerData as MainHangWorkerData);
