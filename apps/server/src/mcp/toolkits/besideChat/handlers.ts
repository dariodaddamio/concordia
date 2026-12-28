import { OrchestratorMcpFailure } from "@concordia/contracts";
import * as Effect from "effect/Effect";

import * as BesideChat from "../../../besideChat/BesideChat.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { loadCaller } from "../../threadAccess.ts";
import { BesideChatToolkit } from "./tools.ts";

export const layer = McpToolAccess.toLayer(BesideChatToolkit, {
  show_beside_chat: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "show_beside_chat");
      const { limits } = yield* loadCaller();
      const besideChat = yield* BesideChat.BesideChat;
      const show = yield* besideChat
        .show({
          ...input,
          threadId: thread.threadId,
          // As for html_render: the server reads the file, so a supervised thread may not name one.
          localFiles: limits.runtimeMode === "full-access",
        })
        .pipe(
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({
                code:
                  error._tag === "BesideChatStoreError"
                    ? "orchestration_error"
                    : error.reason === "denied"
                      ? "capability_denied"
                      : "invalid_request",
                message: error.message,
              }),
          ),
        );
      return {
        besideChat: show,
        message: `Shown beside the chat as "${show.id}". Pass that id again to replace it.`,
      };
    }),
  ),
});
