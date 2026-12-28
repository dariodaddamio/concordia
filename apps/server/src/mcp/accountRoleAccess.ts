import {
  type EnvironmentId,
  OrchestratorMcpFailure,
  type ProviderInstanceId,
  type ServerSettings,
  type ThreadId,
} from "@concordia/contracts";
import { ACCOUNT_ROLE_NAMES, accountRole, accountRules } from "@concordia/shared/accountRoles";
import * as Effect from "effect/Effect";

import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ServerSettingsService from "../serverSettings.ts";
import * as McpInvocationContext from "./McpInvocationContext.ts";
import { unavailable } from "./threadAccess.ts";

/** Why the chats of an account may not hand work on; null when they may. */
export function handOnRefusal(
  settings: ServerSettings,
  instanceId: ProviderInstanceId,
): string | null {
  const role = accountRole(settings, instanceId);
  if (role === undefined || accountRules(settings, instanceId).handsWorkOn) return null;
  return `This chat runs on a ${ACCOUNT_ROLE_NAMES[role]} account, which cannot hand work to other agents. Do the work in this chat, or say in your result what is left. Only the user can change the role, in Settings > Accounts & limits.`;
}

/** A chat the call would put to work, other than a new one. */
export interface HandOnTarget {
  readonly threadId: ThreadId;
  readonly environmentId?: EnvironmentId | undefined;
}

/**
 * Refuses a call that hands work to another agent when the caller's account may not. The account
 * is the one its session was started for, which the agent cannot name. A chat may always write to
 * itself and to a chat that gave it work, so it can still report back.
 */
export const assertHandsWorkOn = Effect.fn("accountRoleAccess.assertHandsWorkOn")(function* (
  target?: HandOnTarget,
) {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  if (scope.thread === undefined) return;
  const settings = yield* ServerSettingsService.ServerSettingsService;
  const refusal = handOnRefusal(
    yield* settings.getSettings.pipe(Effect.mapError(unavailable)),
    scope.thread.providerInstanceId,
  );
  if (refusal === null) return;
  if (target !== undefined) {
    const { threadId } = target;
    const environmentId = target.environmentId ?? scope.environmentId;
    const here = environmentId === scope.environmentId;
    if (here && threadId === scope.thread.threadId) return;
    const threads = yield* ThreadManagement.ThreadManagementService;
    const { thread, messages } = yield* threads
      .getThreadRecords(scope.thread.threadId, ["messages"], { messageRoles: ["user"] })
      .pipe(Effect.mapError(unavailable));
    const from = thread.delegatedFrom;
    if (
      (here && thread.lineage.parentThreadId === threadId) ||
      (from?.threadId === threadId && from.environmentId === environmentId) ||
      messages.some(({ senderThreadId, linkedSender }) =>
        linkedSender === undefined
          ? here && senderThreadId === threadId
          : linkedSender.threadId === threadId && linkedSender.environmentId === environmentId,
      )
    )
      return;
  }
  return yield* new OrchestratorMcpFailure({ code: "capability_denied", message: refusal });
});
