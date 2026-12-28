import {
  isDeliveredProviderTurn,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadProjection,
} from "@concordia/contracts";

type ContinuationProjection = Pick<
  OrchestrationV2ThreadProjection,
  "runs" | "attempts" | "providerTurns"
>;

export function unsentManualContinuationSource(
  run: Pick<OrchestrationV2Run, "manualContinuationOfRunId"> | undefined,
  projection: ContinuationProjection,
) {
  return unsentContinuationSource("manualContinuationOfRunId", run, projection);
}

/**
 * The run whose message no account has read yet, for a turn that goes on after a usage limit.
 * A turn that a restart cut may have done some of its work, so it has no such run.
 */
export function unsentLimitContinuationSource(
  run: Pick<OrchestrationV2Run, "usageLimitContinuationOfRunId"> | undefined,
  projection: ContinuationProjection,
) {
  const source = unsentContinuationSource("usageLimitContinuationOfRunId", run, projection);
  return source?.restartContinuationOfRunId === undefined ? source : undefined;
}

function unsentContinuationSource<
  Link extends "manualContinuationOfRunId" | "usageLimitContinuationOfRunId",
>(link: Link, run: Pick<OrchestrationV2Run, Link> | undefined, projection: ContinuationProjection) {
  let sourceId: OrchestrationV2Run["id"] | undefined = run?.[link];
  if (sourceId === undefined) return undefined;
  const runs = new Map(projection.runs.map((source) => [source.id, source]));
  const acceptedAttempts = new Set(
    projection.providerTurns.filter(isDeliveredProviderTurn).map((turn) => turn.runAttemptId),
  );
  const latestAttempt = (
    runId: OrchestrationV2Run["id"],
    matches: (attempt: (typeof projection.attempts)[number]) => boolean,
  ) =>
    Math.max(
      0,
      ...projection.attempts
        .filter((attempt) => attempt.runId === runId && matches(attempt))
        .map((attempt) => attempt.attemptOrdinal),
    );
  const visited = new Set<OrchestrationV2Run["id"]>();
  while (sourceId !== undefined && !visited.has(sourceId)) {
    visited.add(sourceId);
    const source = runs.get(sourceId);
    if (source === undefined) return undefined;
    const accepted = latestAttempt(sourceId, (attempt) => acceptedAttempts.has(attempt.id));
    // An accepted attempt delivered everything before it; only a later steering restart's message is unsent.
    const restarted = latestAttempt(sourceId, (attempt) => attempt.reason === "steering_restart");
    if (restarted > accepted) return source;
    if (accepted > 0) return undefined;
    if (source[link] === undefined) return source;
    sourceId = source[link];
  }
  return undefined;
}
