import type {
  ModelSelection,
  OrchestrationV2AppThread,
  OrchestrationV2Run,
  OrchestratorMcpAccountWait,
  ProviderDriverKind,
} from "@concordia/contracts";
import { accountRules } from "@concordia/shared/accountRoles";
import { latestRootProviderFailure } from "@concordia/shared/orchestrationV2ThreadError";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import {
  accountForCloudAgent,
  accountForHandedOnWork,
  accountLabel,
  type AccountsNow,
  decideAccountSwitch,
  freeAccounts,
  heldLaunchFailure,
  heldLaunchGoesOn,
} from "./accountSwitch.ts";
import * as DelegateLaunches from "./DelegateLaunches.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import { UNKNOWN_RESET_HOLD_MS } from "./usageLimitRecovery.ts";

/** Which account the work of an agent runs on, and whether that work waits for one. */
export class AccountWaits extends Context.Service<
  AccountWaits,
  {
    /** Undefined for a turn that waits for no account. */
    readonly read: (
      thread: OrchestrationV2AppThread,
      run: OrchestrationV2Run,
    ) => Effect.Effect<OrchestratorMcpAccountWait | undefined>;
    /** Where work a chat hands on goes when nobody named an account; null for the chat's own. */
    readonly forHandedOnWork: (
      thread: Pick<
        OrchestrationV2AppThread,
        "projectId" | "interactionMode" | "runtimeMode" | "modelSelection"
      >,
      asked?: {
        readonly driver?: ProviderDriverKind | undefined;
        readonly model?: string | undefined;
      },
    ) => Effect.Effect<ModelSelection | null>;
    /** The account a chat's cloud agent starts on, or a text that says why there is none. */
    readonly forCloudAgent: (
      thread: Pick<
        OrchestrationV2AppThread,
        "projectId" | "interactionMode" | "runtimeMode" | "modelSelection"
      >,
      asked?: Parameters<typeof accountForCloudAgent>[3],
    ) => Effect.Effect<ReturnType<typeof accountForCloudAgent>>;
  }
>()("concordia/orchestration-v2/AccountWaits") {}

const make = Effect.gen(function* () {
  const launches = yield* DelegateLaunches.DelegateLaunches;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  // Optional so the orchestration core keeps running without the provider registry in tests.
  const registry = yield* Effect.serviceOption(ProviderRegistry.ProviderRegistry);
  const settings = yield* ServerSettings.ServerSettingsService;

  const accountsNow = Effect.fn("AccountWaits.accountsNow")(function* (
    providers: ProviderRegistry.ProviderRegistry["Service"],
    now: DateTime.Utc,
  ) {
    return {
      settings: yield* settings.getSettings,
      providers: yield* providers.getProviders,
      limits: yield* projections.getActiveAccountLimits({
        now,
        unknownSince: DateTime.subtract(now, { milliseconds: UNKNOWN_RESET_HOLD_MS }),
      }),
      nowMs: DateTime.toEpochMillis(now),
    } satisfies AccountsNow;
  });

  const accountsUnread = "The accounts could not be read. Try again.";

  return AccountWaits.of({
    forCloudAgent: Effect.fn("AccountWaits.forCloudAgent")(
      function* (thread, asked) {
        if (Option.isNone(registry)) return accountsUnread;
        const accounts = yield* accountsNow(registry.value, yield* DateTime.now);
        return accountForCloudAgent(accounts, thread, thread.modelSelection, asked);
      },
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not choose an account for a cloud agent", { cause }).pipe(
          Effect.as(accountsUnread),
        ),
      ),
    ),
    forHandedOnWork: Effect.fn("AccountWaits.forHandedOnWork")(
      function* (thread, asked) {
        if (Option.isNone(registry)) return null;
        const { modelSelection } = thread;
        if (
          accountRules(yield* settings.getSettings, modelSelection.instanceId).workGoesTo === null
        )
          return null;
        const accounts = yield* accountsNow(registry.value, yield* DateTime.now);
        return accountForHandedOnWork(accounts, thread, modelSelection, asked);
      },
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not choose an account for handed-on work", { cause }).pipe(
          Effect.as(null),
        ),
      ),
    ),
    read: Effect.fn("AccountWaits.read")(
      function* (thread, run) {
        const { providerInstanceId, modelSelection } = run;
        const unstarted = run.status === "starting" || run.status === "preparing";
        if (Option.isNone(registry) || (!unstarted && run.status !== "failed")) return;
        const hold = unstarted
          ? yield* launches.holdOn(providerInstanceId, modelSelection.model)
          : undefined;
        if (unstarted && hold === undefined) return;
        const now = yield* DateTime.now;
        const accounts = yield* accountsNow(registry.value, now);
        const failure =
          hold === undefined
            ? latestRootProviderFailure(
                run,
                (yield* projections.getThreadRecords(thread.id, ["turnItems"], {
                  turnItemTypes: ["error"],
                  turnItemRunIds: [run.id],
                })).turnItems,
              )
            : heldLaunchFailure(accounts, run, hold);
        if (failure === null || !heldLaunchGoesOn(thread, run, failure)) return;
        const decision = decideAccountSwitch(accounts, {
          thread,
          run: { ...run, completedAt: run.completedAt ?? now },
          failure,
        });
        const free = freeAccounts(accounts, thread, modelSelection);
        return {
          ...(decision.type === "wait"
            ? {
                providerInstanceId: decision.wait.instanceId,
                label: decision.wait.label,
                until: decision.wait.availableAt,
              }
            : {
                providerInstanceId,
                label: accountLabel(accounts.providers, providerInstanceId),
                until: failure.resetAt ?? null,
              }),
          ...(decision.type === "go"
            ? {
                goesOnWith: {
                  providerInstanceId: decision.modelSelection.instanceId,
                  label: decision.toLabel,
                },
              }
            : {}),
          freeAccounts: free,
        };
      },
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not read the account a turn waits for", { cause }).pipe(
          Effect.as(undefined),
        ),
      ),
    ),
  });
});

export const layer = Layer.effect(AccountWaits, make);
