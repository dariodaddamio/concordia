import { OrchestratorMcpFailure } from "@concordia/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as RefusedCommands from "../../RefusedCommands.ts";

const text = (maxLength: number) =>
  Schema.String.check(Schema.isPattern(/\S/), Schema.isMaxLength(maxLength));

const RequestRefusedCommandTool = Tool.make("request_refused_command", {
  description:
    "Ask the user to let one Bash command run once that a hook refused. Only when the work needs exactly that command; waits for the answer. After `accepted`, run the same command in the same folder in this turn. Never go around a refusal.",
  parameters: Schema.Struct({
    command: text(10_000).annotate({ description: "Exactly as refused." }),
    folder: text(4_096).annotate({ description: "Absolute path it runs in." }),
    reason: text(500).annotate({ description: "Why the work needs it, for the user." }),
  }),
  success: Schema.Struct({ answer: Schema.Literal("accepted"), next: Schema.String }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    RefusedCommands.RefusedCommands,
  ],
})
  .annotate(Tool.Title, "Ask to run a refused command once")
  // It only asks. A provider's own approval of the tool would be a second card for one question.
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWithoutRefusedCommands);

export const RefusedCommandToolkit = Toolkit.make(RequestRefusedCommandTool);
