import {
  type ChatAttachment,
  isCompactionCommandMessage,
  MessageId,
  type OrchestrationV2ContextOverflowNotice,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
  type RunId,
} from "@concordia/contracts";
import { isContextOverflowMessage } from "@concordia/provider-core/server/handoffBudget";
import { CONTEXT_OVERFLOW_RESEND_PREFIX } from "@concordia/shared/answerProgress";
import { isSlashCommand } from "@concordia/shared/composerTrigger";
import { latestRootProviderFailure } from "@concordia/shared/orchestrationV2ThreadError";
import { classifyToolActivity } from "@concordia/shared/toolActivity";

import { WORKSPACE_PREPARATION_INPUT } from "./threadHistoryPaging.ts";

export const overflowResendMessageId = (runId: RunId) =>
  MessageId.make(`${CONTEXT_OVERFLOW_RESEND_PREFIX}${runId}`);

/** The server sent this run's message again after an overflow, which happens only once. */
export const isOverflowResend = (run: Pick<OrchestrationV2Run, "userMessageId">) =>
  run.userMessageId.startsWith(CONTEXT_OVERFLOW_RESEND_PREFIX);

export const CONTEXT_OVERFLOW_NOTICES: Record<
  OrchestrationV2ContextOverflowNotice["outcome"],
  string
> = {
  resent: "The context was full, so your message was sent again in a fresh session.",
  changes_started:
    "The context was full. The agent had already started to work on your message, so it was not sent again by itself.",
  still_too_long: "Your message did not fit a fresh session either, so it was not sent again.",
};

const TRACELESS_ITEMS = new Set<OrchestrationV2TurnItem["type"]>([
  "user_message",
  "assistant_message",
  "reasoning",
  "proposed_plan",
  "todo_list",
  "file_search",
  "web_search",
  "notification",
  "system_notice",
  "error",
  "compaction",
  "handoff",
  "checkpoint",
]);
const TRACELESS_TOOLS = new Set(["todowrite", "toolsearch"]);

/**
 * Whether doing this item twice is harmless. A command or an unknown tool may have changed
 * something, also outside the project, so only what is known to read counts.
 */
export function leavesNoTrace(item: OrchestrationV2TurnItem): boolean {
  // The app itself prepares the workspace, before the agent gets the message.
  if (item.type === "command_execution") return item.input === WORKSPACE_PREPARATION_INPUT;
  if (item.type !== "dynamic_tool") return TRACELESS_ITEMS.has(item.type);
  if (item.toolName === null) return false;
  const activity = classifyToolActivity({
    itemType: item.type,
    data: { toolName: item.toolName },
  });
  return (
    activity === "read" ||
    activity === "search" ||
    TRACELESS_TOOLS.has(item.toolName.replace(/[_\s-]/gu, "").toLowerCase())
  );
}

/**
 * What to send again for a run whose prompt no longer fit, with what was added to it while it ran,
 * or null when a fresh session is no answer: a command belongs to its session, and a provider's
 * own wake has its answer waiting there.
 */
export function overflowedMessage(
  run: OrchestrationV2Run,
  turnItems: ReadonlyArray<OrchestrationV2TurnItem>,
) {
  const failure = latestRootProviderFailure(run, turnItems);
  if (failure === null || !isContextOverflowMessage(failure.message)) return null;
  const sent = turnItems
    .flatMap((item) => (item.type === "user_message" && item.runId === run.id ? [item] : []))
    .toSorted((left, right) => left.ordinal - right.ordinal);
  const first = sent[0];
  if (
    first === undefined ||
    first.creationSource === "provider" ||
    isSlashCommand(first) ||
    isCompactionCommandMessage({ role: "user", text: first.text })
  )
    return null;
  return {
    first,
    content: {
      text: sent.map(({ text }) => text).join("\n\n"),
      attachments: sent.flatMap(({ attachments }) => attachments) as ReadonlyArray<ChatAttachment>,
      ...(first.context === undefined ? {} : { context: first.context }),
    },
  };
}
