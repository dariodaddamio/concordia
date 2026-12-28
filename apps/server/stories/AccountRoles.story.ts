import { assert, describe, it } from "@effect/vitest";
import {
  type AccountRole,
  type OrchestrationV2ThreadProjection,
  ProviderDriverKind,
  ProviderInstanceId,
  type ThreadId,
} from "@concordia/contracts";

import { Provider, Story, type StoryOptions, Thread } from "../testkit/story/Story.ts";

const HOUR = 60 * 60_000;
const id = (key: string) => ProviderInstanceId.make(key);
const roles = (entries: Record<string, AccountRole>) =>
  Object.fromEntries(Object.entries(entries).map(([key, role]) => [id(key), role]));
const claude = ProviderDriverKind.make("claudeAgent");
const codex = ProviderDriverKind.make("codex");
const drivers = {
  captain: claude,
  worker_1: claude,
  worker_2: claude,
  codex_worker: codex,
  codex_worker_2: codex,
};
const on = (instance: string, model = "opus") => ({ instanceId: id(instance), model });

/** One Lead and two Workers on Claude, two Workers on Codex, and a stand-in between the two. */
const makeStory = (name: string, settings: StoryOptions["settings"] = {}) =>
  Story.make({
    name: `account-roles-${name}`,
    defaultModel: on("worker_1"),
    continueThreadsAfterServerUpdate: true,
    providers: {
      captain: { driver: "claudeAgent" },
      worker_1: { driver: "claudeAgent" },
      worker_2: { driver: "claudeAgent" },
      codex_worker: { driver: "codex" },
      codex_worker_2: { driver: "codex" },
    },
    accountModels: {
      captain: ["opus"],
      worker_1: ["opus"],
      worker_2: ["opus"],
      codex_worker: ["gpt"],
      codex_worker_2: ["gpt"],
    },
    settings: {
      // The Lead and the Codex Workers come first, so only the rules keep a chat off them.
      accountSwitchOrder: {
        [claude]: ["captain", "codex_worker", "worker_1", "worker_2"].map(id),
        [codex]: ["codex_worker", "codex_worker_2"].map(id),
      },
      accountSwitchModels: { [codex]: { opus: "gpt" } },
      accountRoles: roles({
        captain: "lead",
        worker_1: "worker",
        worker_2: "worker",
        codex_worker: "worker",
        codex_worker_2: "worker",
      }),
      ...settings,
    },
  });
type RolesStory = ReturnType<typeof makeStory>;
type Account = RolesStory["providers"]["captain"];

const hitsLimit = (thread: ThreadId, resetInMs = 2 * HOUR) =>
  Story.emit(
    Provider.turnFailed(thread, {
      message: "Usage limit reached.",
      class: "usage_limit",
      accountLimit: { signal: "rate_limit.rejected", scope: "account" },
      resetInMs,
    }),
  );
const starts = (thread: ThreadId, next: Account) => [
  Story.call(next.startTurn, { threadId: thread, text: /Continue where you left off\./ }),
  Story.succeed(next.startTurn),
  Story.emit(Provider.turnRunning(thread)),
];
const goesOnWith = (thread: ThreadId, next: Account, from: Account) => [
  Story.call(from.unloadThread, { threadId: thread }),
  Story.succeed(from.unloadThread),
  ...starts(thread, next),
];
const waits = (
  thread: ThreadId,
  expected: { readonly for: string; readonly role?: AccountRole; readonly until?: null },
) =>
  Story.projection(thread, ({ thread: chat, runs }: OrchestrationV2ThreadProjection) => {
    const wait = chat.accountRouting?.wait;
    assert.equal(wait?.runId, runs.at(-1)?.id);
    assert.equal(wait?.instanceId, expected.for);
    assert.equal(wait?.role, expected.role ?? "worker");
    if (expected.until === null) assert.isNull(wait?.availableAt);
  });
/** What Settings leaves behind when an account is deleted. */
const removed = (...keys: ReadonlyArray<keyof typeof drivers>) => {
  const left = <A>(entries: Record<string, A>) =>
    Object.fromEntries(
      Object.entries(entries).flatMap(([key, value]) =>
        (keys as ReadonlyArray<string>).includes(key) ? [] : [[id(key), value]],
      ),
    );
  return [
    Story.settings({
      providerInstances: left(
        Object.fromEntries(Object.entries(drivers).map(([key, driver]) => [key, { driver }])),
      ),
      accountRoles: left<AccountRole>({
        captain: "lead",
        worker_1: "worker",
        worker_2: "worker",
        codex_worker: "worker",
        codex_worker_2: "worker",
      }),
    }),
    ...keys.map((key) => Story.account(key, null)),
  ];
};

describe("Spec: Account roles at a usage limit", () => {
  it.effect("moves a Worker's chat to the other Worker of its provider, past every other", () => {
    const story = makeStory("worker");
    const t1 = Thread.ref("roles-worker");
    return story(
      Story.runningTurn(t1, "active"),
      hitsLimit(t1),
      Story.sweepLimits(),
      ...goesOnWith(t1, story.providers.worker_2, story.providers.worker_1),
    );
  });

  it.effect("waits beside a free Worker when the person wants only another provider", () => {
    const story = makeStory("other-provider", {
      accountSwitchAtLimit: false,
      accountSwitchOtherProviderOnly: true,
    });
    const t1 = Thread.ref("roles-other-provider");
    return story(
      Story.runningTurn(t1, "active"),
      hitsLimit(t1),
      Story.sweepLimits(),
      Story.sweepLimits(),
      Story.runs(t1, ["failed"]),
      waits(t1, { for: "worker_1" }),
      Story.advance("121 minutes"),
      Story.sweepLimits(),
      ...starts(t1, story.providers.worker_1),
    );
  });

  it.effect("moves a Codex Worker's chat to the other Codex Worker", () => {
    const story = makeStory("codex");
    const t1 = Thread.ref("roles-codex");
    return story(
      Story.when(Thread.create(t1, { modelSelection: on("codex_worker", "gpt") })),
      Story.when(Thread.send(t1, "first")),
      ...Story.turnStarts(t1, "first", { provider: story.providers.codex_worker }),
      hitsLimit(t1),
      Story.sweepLimits(),
      ...goesOnWith(t1, story.providers.codex_worker_2, story.providers.codex_worker),
    );
  });

  it.effect("waits when only a Lead is free, and goes on there once a person says so", () => {
    const story = makeStory("by-hand", { accountSwitchReturn: true });
    const t1 = Thread.ref("roles-by-hand");
    return story(
      Story.account("worker_2", { enabled: false }),
      Story.runningTurn(t1, "active"),
      hitsLimit(t1, HOUR),
      Story.sweepLimits(),
      Story.sweepLimits(),
      Story.runs(t1, ["failed"]),
      waits(t1, { for: "worker_1" }),
      // The choice is kept, not acted on in memory.
      Story.when(Thread.goOnWith(t1, id("captain"))),
      Story.reconcile("startup"),
      Story.advance("5 seconds"),
      Story.sweepLimits(),
      ...starts(t1, story.providers.captain),
      Story.emit(Provider.turnCompleted(t1)),
      // Going back would change the role again, this time without a person.
      Story.advance("2 hours"),
      Story.when(Thread.send(t1, "late", { modelSelection: on("captain") })),
      ...Story.turnStarts(t1, /late/, { provider: story.providers.captain }),
    );
  });

  it.effect("keeps a Lead's chat waiting beside free Workers, until its own reset", () => {
    const story = makeStory("lead");
    const t1 = Thread.ref("roles-lead");
    return story(
      Story.when(Thread.create(t1, { modelSelection: on("captain") })),
      Story.when(Thread.send(t1, "first")),
      ...Story.turnStarts(t1, "first", { provider: story.providers.captain }),
      hitsLimit(t1),
      Story.sweepLimits(),
      Story.sweepLimits(),
      Story.runs(t1, ["failed"]),
      waits(t1, { for: "captain", role: "lead" }),
      Story.advance("121 minutes"),
      Story.sweepLimits(),
      ...starts(t1, story.providers.captain),
    );
  });

  it.effect("keeps accounts without a role to themselves", () => {
    const story = makeStory("no-role", { accountRoles: roles({ captain: "lead" }) });
    const t1 = Thread.ref("roles-none");
    return story(
      Story.runningTurn(t1, "active"),
      hitsLimit(t1),
      Story.sweepLimits(),
      // Without roles the order decides as before, across providers.
      ...goesOnWith(t1, story.providers.codex_worker, story.providers.worker_1),
    );
  });

  it.effect("moves neither chat to a Lead when both Workers reach their limit", () => {
    const story = makeStory("two-limits");
    const t1 = Thread.ref("roles-two-a");
    const t2 = Thread.ref("roles-two-b");
    return story(
      Story.runningTurn(t1, "one"),
      Story.when(Thread.create(t2, { modelSelection: on("worker_2") })),
      Story.when(Thread.send(t2, "two")),
      ...Story.turnStarts(t2, "two", { provider: story.providers.worker_2 }),
      hitsLimit(t1, 3 * HOUR),
      hitsLimit(t2, HOUR),
      Story.sweepLimits(),
      Story.sweepLimits(),
      Story.runs(t1, ["failed"]),
      Story.runs(t2, ["failed"]),
      waits(t1, { for: "worker_2" }),
      waits(t2, { for: "worker_2" }),
      Story.when(Thread.resumeWait(t1, true)),
      Story.reconcile("startup"),
      Story.advance("61 minutes"),
      Story.sweepLimits(),
      ...starts(t1, story.providers.worker_2),
    );
  });

  it.effect("follows a role that changes while a chat waits", () => {
    const story = makeStory("changed", { autoResumeLimitedThreads: false });
    const t1 = Thread.ref("roles-changed");
    return story(
      Story.account("worker_2", { enabled: false }),
      Story.runningTurn(t1, "active"),
      hitsLimit(t1),
      Story.sweepLimits(),
      waits(t1, { for: "worker_1" }),
      Story.advance("1 second"),
      Story.settings({
        accountRoles: roles({ captain: "worker", worker_1: "worker", worker_2: "worker" }),
      }),
      Story.sweepLimits(),
      waits(t1, { for: "captain" }),
      Story.when(Thread.resumeWait(t1, true)),
      Story.sweepLimits(),
      ...goesOnWith(t1, story.providers.captain, story.providers.worker_1),
    );
  });

  it.effect.each([
    { by: "the setting", automatic: true },
    { by: "a person", automatic: undefined },
  ])("goes on among Workers after its own account was removed, by $by", ({ automatic }) => {
    const story = makeStory("removed", { autoResumeLimitedThreads: automatic === true });
    const t1 = Thread.ref("roles-removed");
    return story(
      Story.account("worker_2", { enabled: false }),
      Story.runningTurn(t1, "active"),
      hitsLimit(t1),
      Story.sweepLimits(),
      ...(automatic ? [] : [Story.when(Thread.resumeWait(t1, true))]),
      Story.advance("1 second"),
      ...removed("worker_1"),
      Story.sweepLimits(),
      Story.reconcile("startup"),
      Story.advance("5 seconds"),
      Story.sweepLimits(),
      Story.runs(t1, ["failed"]),
      waits(t1, { for: "worker_1", until: null }),
      Story.projection(t1, ({ thread }) => {
        const wait = thread.accountRouting?.wait;
        assert.deepEqual([wait?.automatic, wait?.driver, wait?.resume], [automatic, claude, true]);
      }),
      Story.account("worker_2", { enabled: true }),
      Story.sweepLimits(),
      ...starts(t1, story.providers.worker_2),
    );
  });

  it.effect("starts no agent for typing while a chat waits, then the one a person chose", () => {
    const account = {
      driver: "claudeAgent",
      startsBeforeMessage: true,
      scriptOpenSession: true,
      capabilities: { sessions: { supportsMultipleProviderThreadsPerSession: false } },
    } as const;
    const story = Story.make({
      name: "account-roles-typed",
      defaultModel: on("worker_1"),
      providers: { captain: account, worker_1: account },
      settings: {
        accountSwitchOrder: { [claude]: ["captain", "worker_1"].map(id) },
        accountRoles: roles({ captain: "lead", worker_1: "worker" }),
      },
    });
    const { captain, worker_1 } = story.providers;
    const t1 = Thread.ref("roles-typed");
    const opens = (provider: typeof captain) => [
      Story.call(provider.openSession, { threadId: t1 }),
      Story.succeed(provider.openSession),
    ];
    return story(
      Story.when(Thread.create(t1)),
      Story.when(Thread.send(t1, "first")),
      ...opens(worker_1),
      ...Story.turnStarts(t1, "first", { provider: worker_1 }),
      hitsLimit(t1),
      Story.sweepLimits(),
      waits(t1, { for: "worker_1" }),
      Story.advance("3 minutes"),
      // An agent on either account would be an unanswered call here.
      Story.types(t1),
      Story.types(t1, { modelSelection: on("captain") }),
      Story.when(Thread.goOnWith(t1, id("captain"))),
      Story.types(t1),
      Story.sweepLimits(),
      ...opens(captain),
      ...starts(t1, captain),
      Story.emit(Provider.turnCompleted(t1)),
      Story.advance("3 minutes"),
      Story.types(t1),
      ...opens(captain),
      Story.runs(t1, ["failed", "completed"]),
      Story.when(Thread.send(t1, "next")),
      ...Story.turnStarts(t1, /next/, { provider: captain }),
    );
  });
});
