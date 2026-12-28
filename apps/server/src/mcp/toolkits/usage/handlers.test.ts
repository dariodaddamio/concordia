import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageLimits,
  UsageLimitSourceId,
  type UsageLimitSourceSnapshot,
} from "@concordia/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as McpToolkitSupport from "../../../../testkit/McpToolkitSupport.ts";
import * as ProviderRegistry from "../../../provider/ProviderRegistry.ts";
import * as UsageLimitSources from "../../../usage/UsageLimitSources.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as UsageHandlers from "./handlers.ts";
import { UsageToolkit } from "./tools.ts";

const environmentId = EnvironmentId.make("environment:usage");
const now = "2026-12-25T06:27:00.000Z";

const claude = (
  instanceId: string,
  email: string,
  usageLimits: Partial<ServerProviderUsageLimits>,
): ServerProvider => ({
  instanceId: ProviderInstanceId.make(instanceId),
  driver: ProviderDriverKind.make("claudeAgent"),
  displayName: instanceId,
  enabled: true,
  installed: true,
  version: null,
  status: "ready",
  auth: { status: "authenticated", label: "Claude Max", email },
  checkedAt: now,
  models: [],
  slashCommands: [],
  skills: [],
  usageLimits: { checkedAt: now, windows: [], ...usageLimits },
});

const hub: UsageLimitSourceSnapshot = {
  id: UsageLimitSourceId.make("hub"),
  kind: "cliproxy",
  label: "Team hub",
  checkedAt: now,
  accounts: [
    {
      id: "ada@example.com.json",
      driver: ProviderDriverKind.make("codex"),
      email: "ada@example.com",
      plan: "Pro",
      usageLimits: { checkedAt: now, windows: [] },
    },
  ],
};

const read = (
  input: { readonly refresh?: boolean },
  providers: ReadonlyArray<ServerProvider>,
  refreshed: Ref.Ref<ReadonlyArray<string>>,
) => {
  const layerBase = McpToolkitSupport.makeMcpTestBaseLayer({
    prefix: "concordia-mcp-usage-",
    name: "mcp-usage",
    environmentDescriptor: {
      environmentId,
      label: "Test",
      platform: { os: "linux", arch: "x64" },
      serverVersion: "0.0.0",
      capabilities: { repositoryIdentity: false },
    },
  });
  const layerRegistry = Layer.effect(
    ProviderRegistry.ProviderRegistry,
    Effect.map(ProviderRegistry.ProviderRegistry, (registry) => ({
      ...registry,
      getProviders: Effect.succeed(providers),
      refreshUsageLimits: (instanceId?: ProviderInstanceId) =>
        Ref.update(refreshed, (ids) => [...ids, instanceId ?? "all"]),
    })),
  ).pipe(Layer.provide(ProviderRegistry.layerEmpty));
  const layerSources = Layer.effect(
    UsageLimitSources.UsageLimitSources,
    Effect.map(UsageLimitSources.UsageLimitSources, (sources) => ({
      ...sources,
      current: Effect.succeed([hub]),
    })),
  ).pipe(Layer.provide(UsageLimitSources.layerEmpty));
  const call = Effect.gen(function* () {
    const toolkit = yield* UsageToolkit;
    const results = yield* toolkit
      .handle("usage_limits_read", input)
      .pipe(Stream.unwrap, Stream.runCollect);
    return results.at(-1)?.result;
  }).pipe(
    Effect.provide(
      McpToolAccess.HandlersLayer.layer(UsageHandlers.layer).pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            layerRegistry,
            layerSources,
            Layer.succeed(McpInvocationContext.McpInvocationContext, {
              environmentId,
              requestNamespace: "provider:usage",
              thread: undefined,
              client: undefined,
              capabilities: new Set(["orchestration" as const]),
              issuedAt: 0,
            }),
          ).pipe(Layer.provideMerge(layerBase)),
        ),
      ),
    ),
  );
  // Before the layers start their timers, which would otherwise catch up on every tick since 1970.
  return TestClock.setTime(Date.parse(now)).pipe(Effect.andThen(call));
};

it.effect("shows what blocks an account and which resets are about to expire", () =>
  Effect.gen(function* () {
    const refreshed = yield* Ref.make<ReadonlyArray<string>>([]);
    const captain = claude("captain", "owner@example.com", {
      windows: [
        {
          id: "five_hour",
          kind: "session",
          label: "Session",
          usedPercent: 12,
          resetsAt: "2026-12-25T08:00:00.000Z",
        },
        {
          id: "seven_day",
          kind: "weekly",
          label: "Weekly",
          usedPercent: 100,
          resetsAt: "2026-12-27T08:00:00.000Z",
        },
        { id: "seven_day_fable", kind: "weekly", label: "Fable", usedPercent: 4 },
      ],
      resetCredits: {
        availableCount: 2,
        options: [
          {
            creditId: "full",
            label: "Full reset",
            description: "Refills all limits",
            availableCount: 1,
            expiresAt: "2026-12-25T07:59:00.000Z",
          },
          {
            creditId: "old",
            label: "Old reset",
            description: "Too late",
            availableCount: 1,
            expiresAt: "2026-12-25T06:00:00.000Z",
          },
        ],
      },
    });
    const twin = claude("twin", "Owner@example.com", {
      windows: [{ id: "seven_day_fable", kind: "weekly", label: "Fable", usedPercent: 100 }],
    });

    const result = yield* read({}, [captain, twin], refreshed);

    expect(result).toEqual({
      now,
      accounts: [
        {
          providerInstanceId: "captain",
          name: "captain",
          driverKind: "claudeAgent",
          plan: "Claude Max",
          sameLoginAs: ["twin"],
          status: "ready",
          checkedAt: now,
          meters: [
            {
              name: "5-hour",
              kind: "session",
              usedPercent: 12,
              resetsAt: "2026-12-25T08:00:00.000Z",
            },
            {
              name: "Weekly",
              kind: "weekly",
              usedPercent: 100,
              resetsAt: "2026-12-27T08:00:00.000Z",
            },
            { name: "Fable weekly", kind: "weekly", usedPercent: 4 },
          ],
          blocked: { by: "Weekly", until: "2026-12-27T08:00:00.000Z" },
          resets: [{ name: "Full reset", left: 1, expiresAt: "2026-12-25T07:59:00.000Z" }],
        },
        {
          providerInstanceId: "twin",
          name: "twin",
          driverKind: "claudeAgent",
          plan: "Claude Max",
          sameLoginAs: ["captain"],
          status: "ready",
          checkedAt: now,
          // One model's limit does not stop the account.
          meters: [{ name: "Fable weekly", kind: "weekly", usedPercent: 100 }],
        },
        {
          source: "Team hub",
          name: "Codex #1",
          driverKind: "codex",
          plan: "Pro",
          status: "ready",
          checkedAt: now,
          meters: [],
        },
      ],
    });
    expect(yield* Ref.get(refreshed)).toEqual([]);
  }),
);

it.effect("asks providers again only for readings older than a minute", () =>
  Effect.gen(function* () {
    const refreshed = yield* Ref.make<ReadonlyArray<string>>([]);
    yield* read(
      { refresh: true },
      [
        claude("recent", "a@example.com", { checkedAt: "2026-12-25T06:26:30.000Z" }),
        claude("old", "b@example.com", { checkedAt: "2026-12-25T06:00:00.000Z" }),
      ],
      refreshed,
    );
    expect(yield* Ref.get(refreshed)).toEqual(["old"]);
  }),
);
