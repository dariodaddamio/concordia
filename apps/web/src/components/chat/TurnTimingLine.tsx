import type { OrchestrationV2TurnTiming, RunId } from "@concordia/contracts";
import { formatDuration } from "@concordia/shared/orchestrationTimingCopy";
import * as DateTime from "effect/DateTime";
import { useGT, useMessages } from "gt-react";
import { use } from "react";

import { useQuietThreadProjection } from "../../state/entities";
import { TimelineRowCtx } from "./timelineRowContext";

/** Hooks quicker than this in total are not worth a line. */
const SLOW_HOOK_MS = 1_000;

/** Sums the turns of one run; a steer can give it several. Woken runs fold into it too. */
function runTiming(
  projection: {
    readonly attempts: ReadonlyArray<{ readonly id: string; readonly runId: string }>;
    readonly providerTurns: ReadonlyArray<{
      readonly runAttemptId: string | null;
      readonly timing?: OrchestrationV2TurnTiming | undefined;
    }>;
  } | null,
  runIds: ReadonlyArray<RunId>,
): OrchestrationV2TurnTiming | null {
  if (projection === null) return null;
  const attempts = new Set(
    projection.attempts.flatMap((attempt) =>
      runIds.some((runId) => runId === attempt.runId) ? [attempt.id] : [],
    ),
  );
  return projection.providerTurns.reduce<OrchestrationV2TurnTiming | null>((sum, turn) => {
    const { timing } = turn;
    if (timing === undefined || turn.runAttemptId === null || !attempts.has(turn.runAttemptId)) {
      return sum;
    }
    if (sum === null) return timing;
    const hooks = new Map(sum.hooks.map((hook) => [hook.name, hook]));
    for (const hook of timing.hooks) {
      const same = hooks.get(hook.name);
      hooks.set(hook.name, {
        name: hook.name,
        count: hook.count + (same?.count ?? 0),
        totalMs: hook.totalMs + (same?.totalMs ?? 0),
        maxMs: Math.max(hook.maxMs, same?.maxMs ?? 0),
      });
    }
    return {
      modelMs: sum.modelMs + timing.modelMs,
      toolsMs: sum.toolsMs + timing.toolsMs,
      hooksMs: sum.hooksMs + timing.hooksMs,
      waitMs: sum.waitMs + timing.waitMs,
      hooks: [...hooks.values()].sort((left, right) => right.totalMs - left.totalMs),
    };
  }, null);
}

/**
 * How long Concordia took before the agent had the message, for each attempt that says where its
 * time went. Both moments are the server's, so no other clock enters. A woken run is left out: the
 * time above starts at its first output.
 */
function gettingReadyMs(
  projection: {
    readonly attempts: ReadonlyArray<{
      readonly id: string;
      readonly runId: string;
      readonly startedAt: DateTime.Utc | null;
    }>;
    readonly providerTurns: ReadonlyArray<{
      readonly runAttemptId: string | null;
      readonly startedAt: DateTime.Utc | null;
      readonly timing?: OrchestrationV2TurnTiming | undefined;
    }>;
  },
  runId: RunId,
): number {
  return projection.attempts.reduce((total, attempt) => {
    if (attempt.runId !== runId || attempt.startedAt === null) return total;
    const turns = projection.providerTurns.filter((turn) => turn.runAttemptId === attempt.id);
    if (!turns.some((turn) => turn.timing !== undefined)) return total;
    const first = Math.min(
      ...turns.flatMap((turn) =>
        turn.startedAt === null ? [] : [DateTime.toEpochMillis(turn.startedAt)],
      ),
    );
    const ms = first - DateTime.toEpochMillis(attempt.startedAt);
    return Number.isFinite(ms) && ms > 0 ? total + ms : total;
  }, 0);
}

/** Where the time of an opened turn went, and which hook took most of it. */
export function TurnTimingLine({
  runId,
  wokenRunIds = [],
}: {
  readonly runId: RunId;
  readonly wokenRunIds?: ReadonlyArray<RunId> | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const ctx = use(TimelineRowCtx);
  const projection = useQuietThreadProjection(ctx.threadRef)?.projection ?? null;
  const timing = runTiming(projection, [runId, ...wokenRunIds]);
  if (projection === null || timing === null) return null;
  const readyMs = gettingReadyMs(projection, runId);
  const time = (ms: number) => formatDuration(ms, m);
  const parts = [
    // Under a second it is noise.
    { ms: readyMs < 1_000 ? 0 : readyMs, text: gt`Getting ready ${{ time: time(readyMs) }}` },
    { ms: timing.modelMs, text: gt`Model ${{ time: time(timing.modelMs) }}` },
    { ms: timing.toolsMs, text: gt`Tools ${{ time: time(timing.toolsMs) }}` },
    { ms: timing.hooksMs, text: gt`Hooks ${{ time: time(timing.hooksMs) }}` },
    { ms: timing.waitMs, text: gt`Waited for you ${{ time: time(timing.waitMs) }}` },
  ].filter(({ ms }) => ms > 0);
  const slowest = timing.hooks[0];
  return (
    <p className="px-1 pt-1 text-muted-foreground text-xs tabular-nums wrap-anywhere">
      {parts.map(({ text }) => text).join(" · ")}
      {slowest === undefined || slowest.totalMs < SLOW_HOOK_MS ? null : (
        <>
          {" · "}
          {gt`Slowest hook: ${{ name: slowest.name }}, ${{ total: time(slowest.totalMs) }} (${{ count: slowest.count }}×, longest ${{ longest: time(slowest.maxMs) }})`}
        </>
      )}
    </p>
  );
}
