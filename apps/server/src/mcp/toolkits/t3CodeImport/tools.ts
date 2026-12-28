import { OrchestratorMcpFailure, T3CodeImportSummary } from "@concordia/contracts";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as T3CodeImport from "../../../t3CodeImport/T3CodeImport.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const T3CodeImportTool = Tool.make("t3_code_import", {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    T3CodeImport.T3CodeImport,
  ],
  description:
    "Copy projects, chats and settings from the T3 Code app on this computer into Concordia, only when the user asks. T3 Code stays as it is; what Concordia has already is kept. `dryRun` returns the counts without copying. Full-access/default callers only.",
  parameters: Schema.Struct({ dryRun: Schema.optionalKey(Schema.Boolean) }),
  success: Schema.Struct({
    status: Schema.Literals(["none", "found", "finished"]),
    summary: Schema.optionalKey(T3CodeImportSummary),
  }),
}).annotate(Tool.Destructive, false);

export const T3CodeImportToolkit = Toolkit.make(T3CodeImportTool);
