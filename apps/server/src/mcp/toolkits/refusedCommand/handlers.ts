import { OrchestratorMcpFailure } from "@concordia/contracts";
import * as Effect from "effect/Effect";

import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as RefusedCommands from "../../RefusedCommands.ts";
import { RefusedCommandToolkit } from "./tools.ts";

const notAccepted = {
  declined:
    "The user declined. Do not run this command, do not ask for it again and do not reach the same result another way. Go on without it, or say what stays undone.",
  unconfirmed: "Concordia has no answer from the user for this command. Call again to ask.",
  // Never read: the question is this call's answer.
  asked: "Waiting for the user.",
};

export const layer = McpToolAccess.toLayer(RefusedCommandToolkit, {
  request_refused_command: McpToolAccess.actsAsCaller((input, activeRunId) =>
    Effect.gen(function* () {
      const refusedCommands = yield* RefusedCommands.RefusedCommands;
      const { thread } = yield* McpInvocationContext.McpInvocationContext.pipe(
        Effect.flatMap((scope) =>
          McpInvocationContext.requireThreadScope(scope, "request_refused_command"),
        ),
      );
      const answer = yield* refusedCommands.ask(thread, activeRunId, input).pipe(
        Effect.catchTags({
          RefusedCommandNotAskableError: (error) =>
            Effect.fail(
              new OrchestratorMcpFailure({ code: "capability_denied", message: error.message }),
            ),
        }),
      );
      if (answer !== "accepted") {
        return yield* new OrchestratorMcpFailure({
          code: "capability_denied",
          message: notAccepted[answer],
        });
      }
      return {
        answer,
        next: "Run exactly this command in this folder now. It works once and only in this turn.",
      };
    }),
  ),
});
