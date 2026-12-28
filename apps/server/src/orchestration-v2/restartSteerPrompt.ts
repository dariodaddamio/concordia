import {
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2RunAttempt,
  withMessageSenderNote,
} from "@concordia/contracts";
import type { ProviderAdapterSessionRuntime } from "@concordia/provider-core/server/ProviderAdapter";
import { projectComposerContextForProvider } from "@concordia/shared/composerContextReferences";
import * as Effect from "effect/Effect";

import { isSlashCommandMessage } from "./ContextHandoffDelivery.ts";
import { withMessageReferences } from "./NotificationMailbox.ts";
import { withMessageTime, withoutMessageTime } from "./messageTime.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import { isProviderCommand } from "./runOutput.ts";

export const restartSteerPrompt = Effect.fn("ProviderTurnStartService.restartSteerPrompt")(
  function* (input: {
    readonly attempt: OrchestrationV2RunAttempt;
    readonly attempts: ReadonlyArray<OrchestrationV2RunAttempt>;
    readonly providerMessage: OrchestrationV2ConversationMessage;
    readonly manualResume: boolean;
    readonly session: ProviderAdapterSessionRuntime;
    /** Set while agents are told the time. */
    readonly times: Parameters<typeof withMessageTime>[1] | undefined;
  }) {
    const { attempt, providerMessage } = input;
    const store = yield* ProjectionStore.ProjectionStoreV2;
    // Read after the interrupt settles so late receipts from the previous turn are visible.
    const carriedSteers =
      attempt.reason === "steering_restart" &&
      input.session.supportsRestartSteerReceipts?.() === true &&
      !input.manualResume &&
      !isSlashCommandMessage(providerMessage) &&
      !isProviderCommand(providerMessage) &&
      input.attempts.some(
        (previous) =>
          previous.runId === attempt.runId &&
          previous.attemptOrdinal === attempt.attemptOrdinal - 1 &&
          previous.providerInstanceId === attempt.providerInstanceId &&
          previous.providerThreadId === attempt.providerThreadId,
      )
        ? (yield* store.getThreadRecords(providerMessage.threadId, ["turnItems"], {
            turnItemTypes: ["user_message"],
            turnItemStatuses: ["pending"],
            turnItemRunIds: [attempt.runId],
          })).turnItems
            .flatMap((item) =>
              item.type === "user_message" &&
              item.providerThreadId === attempt.providerThreadId &&
              item.messageId !== providerMessage.id &&
              !item.textOmitted &&
              !isSlashCommandMessage({ role: "user", text: item.text }) &&
              (item.inputIntent === "steer" || item.inputIntent === "promoted_queued_to_steer")
                ? [withMessageReferences(item, input.session, false)]
                : [],
            )
            .toSorted((a, b) => a.ordinal - b.ordinal)
        : [];
    const promptMessages = [...carriedSteers, providerMessage];
    const steerMessages =
      input.times === undefined || carriedSteers.length === 0
        ? []
        : (yield* store.getThreadRecords(providerMessage.threadId, ["messages"], {
            messageIds: carriedSteers.map((steer) => steer.messageId),
          })).messages;
    const withTime = (part: (typeof promptMessages)[number], text: string) => {
      if (input.times === undefined) return text;
      if (part === providerMessage) return withMessageTime(providerMessage, input.times, text);
      const steer = steerMessages.find(
        (message) => "messageId" in part && message.id === part.messageId,
      );
      return steer === undefined
        ? text
        : withMessageTime(steer, { ...input.times, deliveredAt: steer.createdAt }, text);
    };
    const promptText = promptMessages
      .map((part, index) => {
        const text = withMessageSenderNote(
          part,
          withTime(
            part,
            projectComposerContextForProvider({
              text: part.text,
              records: part.context?.records ?? [],
            }),
          ),
        );
        return part.createdBy === "user" && promptMessages[index - 1]?.createdBy === "agent"
          ? `User message:\n${text}`
          : text;
      })
      .join("\n\n");
    const promptAttachments = promptMessages.flatMap((part) => part.attachments);
    return {
      promptText,
      // Zero where other text stands before the user's words too.
      timeLineLength:
        promptMessages.length === 1 ? promptText.length - withoutMessageTime(promptText).length : 0,
      promptAttachments,
      carriedSteerMessageIds: carriedSteers.map((steer) => steer.messageId),
    };
  },
);
