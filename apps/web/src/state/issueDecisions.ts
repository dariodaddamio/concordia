import { createEnvironmentRpcQueryAtomFamily } from "@concordia/client-runtime/state/runtime";
import {
  WS_METHODS,
  type EnvironmentId,
  type IssueDecision,
  type IssueDecisionList,
} from "@concordia/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentPresentations } from "./presentation";

/** How often GitHub is asked while nobody opens the list. Opening it asks at once. */
const READ_EVERY_MS = 10 * 60_000;

/** What each server's projects ask for. A server is absent while no project on it is turned on. */
const turnedOnAtom = Atom.make((get): ReadonlyMap<EnvironmentId, string> => {
  const byServer = new Map<EnvironmentId, string>();
  for (const [environmentId, { environment, settings }] of get(
    environmentPresentations.serverConfigsAtom,
  )) {
    if (environment.capabilities.issueDecisions !== true) continue;
    const asked = [
      settings.issueDecisions,
      ...Object.values(settings.projectSettingsOverrides).map((entry) => entry.issueDecisions),
    ];
    if (!asked.some((entry) => entry?.enabled === true)) continue;
    byServer.set(environmentId, JSON.stringify(asked));
  }
  return byServer;
});

/** Read again when a project is turned on or off or gets another label. */
const refreshSignal = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => get(turnedOnAtom).get(environmentId) ?? ""),
);

const listQuery = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:issues:decisions",
  tag: WS_METHODS.issuesDecisions,
  staleTimeMs: 30_000,
  refreshIntervalMs: READ_EVERY_MS,
  refreshTrigger: ({ environmentId }) => refreshSignal(environmentId),
});

export interface WaitingIssue extends IssueDecision {
  readonly environmentId: EnvironmentId;
}

export interface WaitingIssues {
  readonly decisions: ReadonlyArray<WaitingIssue>;
  readonly problems: ReadonlyArray<
    IssueDecisionList["problems"][number] & { readonly environmentId: EnvironmentId }
  >;
}

/** Longest wait first. The bell keeps it read; the open list reads again when it is stale. */
export const issueDecisionsAtom = Atom.family((place: "bell" | "list") =>
  Atom.make((get): WaitingIssues => {
    const decisions: WaitingIssue[] = [];
    const problems: WaitingIssues["problems"][number][] = [];
    for (const environmentId of get(turnedOnAtom).keys()) {
      const answer = AsyncResult.getOrElse(
        get(listQuery({ environmentId, input: {} }, place)),
        () => null,
      );
      for (const decision of answer?.decisions ?? [])
        decisions.push({ ...decision, environmentId });
      for (const problem of answer?.problems ?? []) problems.push({ ...problem, environmentId });
    }
    // Two machines with the same repository list the same issue.
    const byUrl = new Map(decisions.toReversed().map((decision) => [decision.url, decision]));
    return {
      decisions: [...byUrl.values()].sort((a, b) => Date.parse(a.since) - Date.parse(b.since)),
      problems,
    };
  }).pipe(Atom.withLabel(`web-issue-decisions:${place}`)),
);

/** After a write, also a failed one: the issue may have been answered somewhere else. */
export function refreshIssueDecisions() {
  for (const environmentId of appAtomRegistry.get(turnedOnAtom).keys()) {
    appAtomRegistry.refresh(listQuery({ environmentId, input: {} }, "bell"));
  }
}
