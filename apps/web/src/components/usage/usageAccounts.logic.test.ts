import { recordServerClock } from "@concordia/client-runtime/clock";
import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageLimits,
  type ServerProviderUsageWindow,
  UsageLimitSourceId,
  type UsageLimitSourceSnapshot,
} from "@concordia/contracts";
import { DEFAULT_UNIFIED_SETTINGS } from "@concordia/contracts/settings";
import { describe, expect, it } from "vite-plus/test";

import {
  collectQuotaSources,
  collectUsageAccounts,
  resolveChatUsageAccount,
  sessionBlock,
  usageCheckStatus,
  usageMeterReading,
  usageSlots,
} from "./usageAccounts.logic";
import { resolveUsageMeterTarget } from "./usageMeterTarget.logic";

const now = Date.parse("2026-12-22T12:00:00.000Z");
const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
const environmentId = EnvironmentId.make("primary");

const window = (
  id: string,
  kind: ServerProviderUsageWindow["kind"],
  usedPercent: number,
  resetsInMinutes = 90,
  label: string = kind,
): ServerProviderUsageWindow => ({
  id,
  kind,
  label,
  usedPercent,
  resetsAt: at(resetsInMinutes),
});

const limits = (...windows: ServerProviderUsageWindow[]): ServerProviderUsageLimits => ({
  checkedAt: at(-1),
  windows,
});

function provider(
  driver: string,
  instanceId: string,
  usageLimits: ServerProviderUsageLimits | undefined,
  rest: Partial<ServerProvider> = {},
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated", email: "same@example.test" },
    checkedAt: at(-1),
    models: [],
    slashCommands: [],
    skills: [],
    ...(usageLimits ? { usageLimits } : {}),
    ...rest,
  };
}

const presentationsWith = (
  usageLimitSources: readonly UsageLimitSourceSnapshot[],
  ...providers: ServerProvider[]
) =>
  new Map([
    [
      environmentId,
      {
        entry: { target: { label: "This computer" } },
        serverConfig: { providers, usageLimitSources },
      },
    ],
  ]);
const collectWith = (...input: Parameters<typeof presentationsWith>) =>
  collectUsageAccounts(presentationsWith(...input));
const collect = (...providers: ServerProvider[]) => collectWith([], ...providers);

const chatAccountWith = (
  sources: readonly UsageLimitSourceSnapshot[],
  instanceId: string,
  ...providers: ServerProvider[]
) =>
  resolveChatUsageAccount({
    environmentId,
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make("codex"),
    providers,
    sources,
  });
const chatAccount = (instanceId: string, ...providers: ServerProvider[]) =>
  chatAccountWith([], instanceId, ...providers);

function meter(entry: ServerProvider, model: string | null) {
  const reading = usageMeterReading(chatAccount(entry.instanceId, entry), model, now);
  return reading.kind === "window" ? reading.window.id : reading.kind;
}

describe("the meter's fullest window", () => {
  const claude = provider(
    "claudeAgent",
    "claudeAgent",
    limits(
      window("five_hour", "session", 30),
      window("seven_day", "weekly", 55),
      window("seven_day_opus", "weekly", 92, 90, "Opus"),
      window("monthly_spend", "monthly", 99),
    ),
  );
  const antigravity = provider(
    "antigravity",
    "antigravity",
    limits(window("gemini-5h", "session", 20), window("3p-5h", "session", 70)),
    {
      models: [
        {
          slug: "gemini-3-pro",
          name: "Gemini 3 Pro",
          aliases: ["default"],
          isCustom: false,
          capabilities: null,
        },
      ],
    },
  );
  const opencode = provider(
    "opencode",
    "opencode",
    limits(window("go_weekly", "weekly", 95), window("balance", "monthly", 15)),
  );
  const codex = provider(
    "codex",
    "codex",
    limits(
      window("primary", "session", 62),
      window("secondary", "weekly", 41),
      window("individual", "monthly", 100),
    ),
  );

  it.each([
    ["a model with its own weekly limit", claude, "claude-opus-5", "seven_day_opus"],
    ["a model without one", claude, "claude-sonnet-5", "seven_day"],
    ["an unknown model", claude, null, "seven_day"],
    ["a model of the agent's first pool", antigravity, "gemini-3-pro", "gemini-5h"],
    ["a model of the agent's other pool", antigravity, "claude-opus-5", "3p-5h"],
    ["extra credits behind plan windows", codex, "gpt-5.6-sol", "primary"],
    ["a model saved under an alias", antigravity, "default", "gemini-5h"],
    ["a plan that covers another model family", opencode, "anthropic/claude-opus-5", "balance"],
  ])("fits %s", (_name, entry, model, expected) => {
    expect(meter(entry, model)).toBe(expected);
  });

  it("skips a window that has reset, and says so when none is left", () => {
    const reset = window("primary", "session", 97, -1);
    expect(
      meter(provider("codex", "codex", limits(reset, window("secondary", "weekly", 12))), null),
    ).toBe("secondary");
    expect(meter(provider("codex", "codex", limits(reset)), null)).toBe("reset");
  });
});

it("keeps two accounts with the same name and e-mail apart by instance", () => {
  const work = provider("codex", "codex", limits(window("primary", "session", 62)), {
    displayName: "Work",
  });
  const side = provider("codex", "codex_side", limits(window("primary", "session", 12)), {
    displayName: "Work",
  });
  expect(
    collect(work, side).map(({ name, nameDetail, state }) => [
      name,
      nameDetail,
      state.kind === "ready" ? state.windows[0]?.usedPercent : state.kind,
    ]),
  ).toEqual([
    ["Work", "#1", 62],
    ["Work", "#2", 12],
  ]);
  const reading = usageMeterReading(chatAccount("codex_side", work, side), null, now);
  expect(reading).toMatchObject({ kind: "window", window: { usedPercent: 12 } });
});

const hub = (
  ...accounts: ReadonlyArray<{
    readonly id: string;
    readonly email?: string;
    readonly used: number;
  }>
): UsageLimitSourceSnapshot => ({
  id: UsageLimitSourceId.make("hub"),
  kind: "cliproxy",
  label: "Team hub",
  origin: "https://hub.test",
  checkedAt: at(-1),
  accounts: accounts.map(({ used, ...account }) => ({
    ...account,
    driver: ProviderDriverKind.make("codex"),
    usageLimits: limits(window("primary", "session", used)),
  })),
});

it("never takes a hub's logins for the chat's own, and lists them instead", () => {
  const source = hub(
    { id: "a.json", email: "a@example.test", used: 90 },
    { id: "b.json", email: "b@example.test", used: 10 },
  );
  const routed = provider(
    "codex",
    "codex",
    { ...limits(), unavailable: { reason: "unsupported" } },
    { auth: { status: "authenticated", endpoint: "https://hub.test" } },
  );
  const account = chatAccountWith([source], "codex", routed);
  expect(account?.state).toEqual({ kind: "hub", label: "Team hub", sourceIds: ["hub"] });
  expect(usageMeterReading(account, null, now)).toEqual({ kind: "hub" });
  expect(
    collectWith([source], routed).map(({ sourceId, checkInstanceId, state }) => [
      sourceId,
      checkInstanceId,
      state.kind,
    ]),
  ).toEqual([
    [null, "codex", "hub"],
    ["hub", null, "ready"],
    ["hub", null, "ready"],
  ]);
});

it("shows no text an e-mail can be read from", () => {
  const named = (displayName: string, instanceId: string) =>
    provider("codex", instanceId, limits(window("primary", "session", 5)), { displayName });
  const shown = collectWith(
    [
      hub(
        { id: "codex-lee@private.test.json", used: 1 },
        { id: "codex-kim@private.test.json", used: 2 },
      ),
    ],
    named("lee@private.test", "codex_lee_private_test"),
    named("lee@private.test", "codex_lee_private_test_2"),
    // Added under an e-mail, then renamed and signed in with another login.
    named("Work", "codex_lee_private_test_3"),
    named("Work", "codex"),
  );
  expect(shown.map(({ name, nameDetail, email }) => [name, nameDetail, email])).toEqual([
    ["lee@private.test", "#1", "same@example.test"],
    ["lee@private.test", "#2", "same@example.test"],
    ["Work", "#1", "same@example.test"],
    ["Work", "#2", "same@example.test"],
    ["Codex", "#1", undefined],
    ["Codex", "#2", undefined],
  ]);
});

describe("the login and model the meter is about", () => {
  const selection = (instanceId: string, model: string) => ({
    instanceId: ProviderInstanceId.make(instanceId),
    model,
  });
  const claude = provider("claudeAgent", "claudeAgent", undefined, {
    models: [
      { slug: "claude-opus-5", name: "Opus", isCustom: false, capabilities: null },
      { slug: "claude-sonnet-5", name: "Sonnet", isCustom: false, capabilities: null },
    ],
  });
  const target = (input: Partial<Parameters<typeof resolveUsageMeterTarget>[0]>) =>
    resolveUsageMeterTarget({
      threadStarted: true,
      sessionInstanceId: null,
      threadModelSelection: null,
      projectModelSelection: null,
      draft: null,
      composer: {
        selectedInstanceId: claude.instanceId,
        requestedInstanceId: claude.instanceId,
        unavailableInstanceId: undefined,
        driver: claude.driver,
      },
      providers: [claude],
      settings: DEFAULT_UNIFIED_SETTINGS,
      ...input,
    });

  it("stays on the session's instance when the composer had to fall back", () => {
    expect(
      target({
        sessionInstanceId: ProviderInstanceId.make("claude_work"),
        threadModelSelection: selection("claude_work", "claude-opus-5"),
      }),
    ).toEqual(selection("claude_work", "claude-opus-5"));
  });

  it("counts a model picked for the session's next message", () => {
    const draft = {
      activeProvider: claude.instanceId,
      modelSelectionByProvider: { [claude.instanceId]: selection("claudeAgent", "claude-opus-5") },
      modelSelectionExplicit: true,
    };
    const threadModelSelection = selection("claudeAgent", "claude-sonnet-5");
    expect(target({ threadModelSelection, draft }).model).toBe("claude-opus-5");
    // A pick on another account is the next session's, not this one's.
    expect(
      target({ threadModelSelection: selection("claude_work", "claude-sonnet-5"), draft }),
    ).toEqual(selection("claude_work", "claude-sonnet-5"));
  });

  it("takes the project's default model for a draft that picked none", () => {
    expect(
      target({
        threadStarted: false,
        projectModelSelection: selection("claudeAgent", "claude-opus-5"),
      }),
    ).toEqual(selection("claudeAgent", "claude-opus-5"));
  });
});

describe("account states", () => {
  const unavailable = (reason: "unsupported" | "probeFailed", message?: string) => ({
    ...limits(),
    unavailable: { reason, ...(message ? { message } : {}) },
  });
  const placeholder = {
    installed: false,
    status: "warning",
    auth: { status: "unknown" },
  } as const;

  it.each([
    ["before the first check", undefined, placeholder, { kind: "checking" }, "checking"],
    ["restored from the last run", undefined, {}, { kind: "checking" }, "checking"],
    ["when the first check fails", unavailable("probeFailed"), {}, { kind: "failed" }, "failed"],
    [
      "when the agent does not start",
      undefined,
      { status: "error", auth: { status: "unknown" } },
      { kind: "failed" },
      "failed",
    ],
    [
      "without limits",
      unavailable("unsupported", "API keys have no limits."),
      {},
      { kind: "unsupported", reason: "API keys have no limits." },
      "unsupported",
    ],
    [
      "without usage access",
      { ...limits(), needsUsageAccess: true as const },
      {},
      { kind: "needsAccess" },
      "needsAccess",
    ],
  ] as const)("%s", (_name, usageLimits, rest, state, reading) => {
    const entry = provider("codex", "codex", usageLimits, rest);
    expect(collect(entry)[0]?.state).toEqual(state);
    expect(meter(entry, null)).toBe(reading);
  });

  it("says so when the chat's account is gone or off, without borrowing another", () => {
    const other = provider("codex", "codex_side", limits(window("primary", "session", 12)));
    const off = provider("codex", "codex", limits(window("primary", "session", 50)), {
      enabled: false,
    });
    expect(usageMeterReading(chatAccount("codex", other), null, now)).toEqual({
      kind: "unavailable",
    });
    expect(usageMeterReading(chatAccount("codex", off, other), null, now)).toEqual({
      kind: "unavailable",
    });
  });

  it("leaves out accounts that are signed out, off or never report", () => {
    expect(
      collect(
        provider("codex", "codex", unavailable("probeFailed"), {
          auth: { status: "unauthenticated" },
        }),
        provider("claudeAgent", "claudeAgent", undefined, { enabled: false }),
        provider("kiro", "kiro", undefined),
      ),
    ).toEqual([]);
  });

  it("keeps a place for a window the account did not report", () => {
    const [account] = collect(provider("codex", "codex", limits(window("secondary", "weekly", 5))));
    expect(account?.state.kind === "ready" && usageSlots(account, account.state.windows)).toEqual([
      { key: "session", kind: "session", window: null },
      { key: "weekly", kind: "weekly", window: expect.objectContaining({ usedPercent: 5 }) },
      { key: "monthly", kind: "monthly", window: null },
    ]);
  });

  it("holds an empty 5-hour limit back while the weekly one is used up", () => {
    const session = window("primary", "session", 20, 90);
    const codex = { driver: ProviderDriverKind.make("codex") };
    const block = (weekly: ServerProviderUsageWindow) =>
      sessionBlock(codex, [session, weekly], session, now);
    expect(block(window("secondary", "weekly", 100, 600))).toEqual({
      usableAt: now + 600 * 60_000,
    });
    expect(block(window("secondary", "weekly", 99, 600))).toBeNull();
    expect(block(window("secondary", "weekly", 100, -1))).toBeNull();
  });

  it("tells an old, a failed and a running check apart, on the clock of the account's machine", () => {
    const account = (
      minutes: number,
      resetsIn = 90,
      rest: Partial<ServerProviderUsageLimits> = {},
    ) =>
      collect(
        provider("codex", "codex", {
          ...limits(window("primary", "session", 5, resetsIn)),
          checkedAt: at(minutes),
          ...rest,
        }),
      )[0]!;
    const status = (entry: ReturnType<typeof account>, checks = {}, clientNow = now) =>
      usageCheckStatus(
        entry,
        { run: undefined, unansweredReading: undefined, ...checks },
        clientNow,
      );
    const recent = account(-3);
    const run = (automatic: boolean) => ({ run: { reading: at(-3), automatic } });
    expect(status(recent)).toEqual({ checking: false, failed: false, old: false });
    expect(status(account(-24)).old).toBe(false);
    expect(status(account(-25)).old).toBe(true);
    // Nobody asked for the check that failed.
    expect(status(account(-10, 90, { failedCheckAt: at(-1) }))).toEqual({
      checking: false,
      failed: true,
      old: false,
    });
    // A check that got no answer leaves the reading unchanged.
    expect(status(recent, { unansweredReading: at(-3) }).failed).toBe(true);
    expect(status(recent, { unansweredReading: at(-9) }).failed).toBe(false);
    expect(status(recent, run(false)).checking).toBe(true);
    expect(status(recent, run(true)).checking).toBe(false);
    expect(status(account(-3, -1), run(true)).checking).toBe(true);
    expect(status(account(-3, -1)).checking).toBe(false);

    recordServerClock(environmentId, {
      serverTimeMs: now + 30 * 60_000,
      requestedAtMs: now,
      receivedAtMs: now,
    });
    expect(status(recent).old).toBe(true);
    const quota = {
      ...hub(),
      kind: "http" as const,
      quotaAccounts: [{ id: "a", label: "Plan", windows: [window("monthly", "monthly", 35, 50)] }],
    };
    expect(collectQuotaSources(presentationsWith([quota]), now)[0]?.now).toBe(now + 30 * 60_000);
    recordServerClock(environmentId, {
      serverTimeMs: undefined,
      requestedAtMs: now,
      receivedAtMs: now,
    });
  });
});
