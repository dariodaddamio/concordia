import {
  IsoDateTime,
  OrchestratorMcpEnvironmentTarget,
  OrchestratorMcpFailure,
  ProviderDriverKind,
  ProviderInstanceId,
  ServerProviderUsageCredits,
  ServerProviderUsageWindow,
} from "@concordia/contracts";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";

import * as ServerEnvironment from "../../../environment/ServerEnvironment.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistry from "../../../provider/ProviderRegistry.ts";
import * as UsageLimitSources from "../../../usage/UsageLimitSources.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

export const AccountLimits = Schema.Struct({
  providerInstanceId: Schema.optionalKey(ProviderInstanceId),
  /** The hub or quota source that reports this account, when no provider instance here does. */
  source: Schema.optionalKey(Schema.String),
  name: Schema.String,
  driverKind: Schema.optionalKey(ProviderDriverKind),
  plan: Schema.optionalKey(Schema.String),
  sameLoginAs: Schema.optionalKey(
    Schema.Array(ProviderInstanceId).annotate({
      description: "Other instances with this login. They spend the same limits.",
    }),
  ),
  status: Schema.Literals(["ready", "checking", "failed", "needs_access", "unsupported"]),
  checkedAt: Schema.optionalKey(IsoDateTime),
  failedCheckAt: Schema.optionalKey(
    IsoDateTime.annotate({ description: "A later check failed, so the reading is old." }),
  ),
  meters: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      kind: ServerProviderUsageWindow.fields.kind,
      usedPercent: Schema.Number,
      resetsAt: Schema.optionalKey(IsoDateTime),
      resetSinceCheck: Schema.optionalKey(
        Schema.Literal(true).annotate({
          description: "`resetsAt` has passed, so `usedPercent` is out of date.",
        }),
      ),
    }),
  ),
  blocked: Schema.optionalKey(
    Schema.Struct({ by: Schema.String, until: Schema.NullOr(IsoDateTime) }).annotate({
      description: "A used-up limit stops all work on this account.",
    }),
  ),
  resets: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        name: Schema.String,
        left: Schema.Number,
        expiresAt: Schema.optionalKey(IsoDateTime),
      }),
    ).annotate({ description: "Resets only the user can spend, on Usage > Limits." }),
  ),
  credits: Schema.optionalKey(ServerProviderUsageCredits),
  extraUsage: Schema.optionalKey(
    Schema.Boolean.annotate({ description: "Work beyond the plan goes on and costs money." }),
  ),
});
export type AccountLimits = typeof AccountLimits.Type;

const UsageLimitsReadTool = Tool.make("usage_limits_read", {
  description:
    "Read each provider account's plan limits: percent used, reset times, blocks, and unspent resets with their expiry. Check it before you spread many tasks over accounts. `refresh` asks the providers again; use it when `checkedAt` is too old for the decision.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    refresh: Schema.optionalKey(Schema.Boolean),
  }),
  success: Schema.Struct({ now: IsoDateTime, accounts: Schema.Array(AccountLimits) }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    ServerEnvironment.ServerEnvironment,
    ProviderRegistry.ProviderRegistry,
    UsageLimitSources.UsageLimitSources,
  ],
})
  .annotate(Tool.Title, "Read usage limits")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

export const UsageToolkit = Toolkit.make(UsageLimitsReadTool);
