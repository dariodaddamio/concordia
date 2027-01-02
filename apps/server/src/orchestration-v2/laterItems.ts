import {
  MAX_DISMISSED_LATER_ITEMS,
  type OrchestrationV2AppThread,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2LaterItem,
  type OrchestrationV2RuntimeRequest,
  type OrchestrationV2TurnItem,
  type OrchestrationV2UserInputQuestion,
  type OrchestrationV2UserStep,
  type RunId,
  type RuntimeRequestId,
  type ThreadId,
  type ThreadPullRequestLink,
  TurnItemId,
} from "@concordia/contracts";

import { sourceControlDefinitions } from "../sourceControl/sourceControlDefinitions.ts";
import {
  threadPullRequestKeysEqual,
  threadPullRequestsOf,
} from "../sourceControl/threadPullRequests.ts";
import { questionsDetail } from "./attention.ts";

/** The card of a question that Concordia's own tools ask. */
export const decisionTurnItemId = (requestId: RuntimeRequestId) =>
  TurnItemId.make("decision:" + requestId);

type WithLaterItems = Pick<OrchestrationV2AppThread, "laterItems">;

export const openLaterItems = (thread: WithLaterItems) =>
  (thread.laterItems ?? []).filter((item) => item.dismissedAt === undefined);

export const openLaterItem = (thread: WithLaterItems, requestId: RuntimeRequestId) =>
  openLaterItems(thread).find((item) => item.requestId === requestId);

/** Whether a question can be answered, or else what became of it. `closed`: nothing says why. */
export function questionState(
  thread: WithLaterItems,
  request: Pick<OrchestrationV2RuntimeRequest, "id" | "status">,
  card: Pick<Extract<OrchestrationV2TurnItem, { type: "user_input_request" }>, "later">,
) {
  // An item for later never is `pending`; the thread's list holds it while it can be answered.
  if (request.status === "pending" || openLaterItem(thread, request.id) !== undefined) {
    return "open";
  }
  // One that a repeated question replaced is stored as resolved, although nobody answered it.
  if (card.later !== undefined && card.later !== "open") return card.later;
  return request.status === "resolved" ? "answered" : "closed";
}

/** What the list shows of an item. The whole question stays on its card. */
export function makeLaterItem(input: {
  readonly requestId: RuntimeRequestId;
  readonly runId: RunId;
  readonly questions: ReadonlyArray<OrchestrationV2UserInputQuestion>;
  readonly createdAt: string;
}): OrchestrationV2LaterItem {
  const { prompt, choice, step } = questionsDetail(input.questions);
  return {
    requestId: input.requestId,
    runId: input.runId,
    kind: step?.kind ?? "decide",
    prompt: prompt ?? "Question",
    ...(step?.command === undefined ? {} : { command: step.command }),
    ...(step?.url === undefined ? {} : { url: step.url }),
    ...(step?.merge === undefined ? {} : { merge: step.merge }),
    ...(choice === undefined ? {} : { choice }),
    createdAt: input.createdAt,
  };
}

/** Keeps every open item and the newest dismissed ones. */
export function trimDismissed(
  items: ReadonlyArray<OrchestrationV2LaterItem>,
): ReadonlyArray<OrchestrationV2LaterItem> {
  const kept = new Set(
    items
      .filter((item) => item.dismissedAt !== undefined)
      .toSorted((left, right) => right.dismissedAt!.localeCompare(left.dismissedAt!))
      .slice(0, MAX_DISMISSED_LATER_ITEMS),
  );
  return items.filter((item) => item.dismissedAt === undefined || kept.has(item));
}

function isPullRequestAt(link: ThreadPullRequestLink, url: string | undefined): boolean {
  if (url === undefined) return false;
  const key = sourceControlDefinitions.parseChangeRequestUrl(url)?.link;
  return link.url === url || (key !== undefined && threadPullRequestKeysEqual(link, key));
}

/** Whether the step is a merge that Concordia saw happen in this thread's pull requests. */
export const isMergedStep = (
  thread: Pick<OrchestrationV2AppThread, "pullRequests" | "linkedPullRequest" | "createdAt">,
  step: Pick<OrchestrationV2UserStep, "merge" | "url"> | undefined,
): boolean =>
  step?.merge === true &&
  threadPullRequestsOf(thread).some(
    (link) => link.snapshot?.state === "merged" && isPullRequestAt(link, step.url),
  );

/** Whether the user still has to merge it, so its state matters also in a settled chat. */
export const awaitsMerge = (thread: WithLaterItems, link: ThreadPullRequestLink): boolean =>
  openLaterItems(thread).some((item) => item.merge === true && isPullRequestAt(link, item.url));

/** The thread as the events of one command leave it, before any of them is stored. */
export function threadAfterEvents(
  events: ReadonlyArray<OrchestrationV2DomainEvent>,
  threadId: ThreadId,
): OrchestrationV2AppThread | undefined {
  for (const event of events.toReversed()) {
    if (event.threadId !== threadId) continue;
    const { payload } = event;
    if ("lineage" in payload && "modelSelection" in payload && payload.id === threadId) {
      return payload;
    }
  }
  return undefined;
}
