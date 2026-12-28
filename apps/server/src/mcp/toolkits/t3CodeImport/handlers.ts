import { OrchestratorMcpFailure } from "@concordia/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import * as T3CodeImport from "../../../t3CodeImport/T3CodeImport.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { unavailable } from "../../threadAccess.ts";
import { T3CodeImportToolkit } from "./tools.ts";

export const layer = McpToolAccess.toLayer(T3CodeImportToolkit, {
  t3_code_import: McpToolAccess.writesEnvironment(({ dryRun }) =>
    Effect.gen(function* () {
      const service = yield* T3CodeImport.T3CodeImport;
      // An agent has no app window whose own settings it could change.
      const input = { clientSettings: false };
      if (dryRun === true) return yield* service.preview(input);
      const last = yield* Stream.runLast(service.run(input));
      return Option.isSome(last) && last.value.type === "finished"
        ? { status: "finished" as const, summary: last.value.summary }
        : yield* unavailable();
    }).pipe(
      Effect.catchTags({
        T3CodeImportError: (error) =>
          Effect.fail(
            new OrchestratorMcpFailure({ code: "orchestration_error", message: error.message }),
          ),
      }),
    ),
  ),
});
