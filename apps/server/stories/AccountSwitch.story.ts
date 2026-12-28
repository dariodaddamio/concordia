import { assert, describe, it } from "@effect/vitest";
import {
  type ChatAttachment,
  ChatAttachmentId,
  NO_STAND_IN,
  type OrchestrationV2ThreadProjection,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ThreadId,
} from "@concordia/contracts";

import * as Effect from "effect/Effect";

import { Provider, Story, type StoryOptions, Thread } from "../testkit/story/Story.ts";

const HOUR = 60 * 60_000;
const id = (key: string) => ProviderInstanceId.make(key);
const claudeDriver = ProviderDriverKind.make("claudeAgent");
const codexDriver = ProviderDriverKind.make("codex");
const model = "opus";
const on = (instance: string, name = model) => ({ instanceId: id(instance), model: name });
const accountLimit = { signal: "claude.rate_limit_event.rejected", scope: "account" as const };

/** Three Claude accounts and one Codex account, each with its own login, so none shares history. */
const makeStory = (
  name: string,
  settings: StoryOptions["settings"] = {},
  order: Partial<Record<"claude" | "codex", ReadonlyArray<string>>> = {
    claude: ["home", "work", "spare"],
  },
  scriptOpenSession = false,
) =>
  Story.make({
    name: `account-switch-${name}`,
    defaultModel: on("home"),
    continueThreadsAfterServerUpdate: true,
    providers: {
      home: { driver: "claudeAgent" },
      work: { driver: "claudeAgent", scriptOpenSession },
      spare: { driver: "claudeAgent" },
      codex_work: { driver: "codex" },
    },
    accountModels: {
      home: ["opus", "sonnet"],
      work: ["opus", "sonnet"],
      spare: ["opus", "sonnet"],
      codex_work: ["gpt"],
    },
    settings: {
      accountSwitchOrder: {
        [claudeDriver]: (order.claude ?? []).map(id),
        [codexDriver]: (order.codex ?? []).map(id),
      },
      ...settings,
    },
  });

type AccountStory = ReturnType<typeof makeStory>;

const hitsLimit = (thread: ThreadId, resetInMs: number | null = 2 * HOUR) =>
  Story.emit(
    Provider.turnFailed(thread, {
      message: "Claude usage limit reached.",
      class: "usage_limit",
      accountLimit,
      ...(resetInMs === null ? {} : { resetInMs }),
    }),
  );

/** The old session goes away and `next` receives the unfinished turn. */
const goesOnWith = (
  thread: ThreadId,
  next: AccountStory["providers"]["home"],
  from: AccountStory["providers"]["home"],
  options: { readonly model?: string } = {},
) => [
  Story.call(from.unloadThread, { threadId: thread }),
  Story.succeed(from.unloadThread),
  Story.call(next.startTurn, {
    threadId: thread,
    text: /check the current state first[\s\S]*Continue where you left off\./,
    runtimeMode: "full-access",
    ...options,
  }),
  Story.succeed(next.startTurn),
  Story.emit(Provider.turnRunning(thread)),
];

const switchRows = (projection: OrchestrationV2ThreadProjection) =>
  projection.turnItems.flatMap((item) =>
    item.type === "system_notice" && item.accountSwitch !== undefined ? [item.accountSwitch] : [],
  );
const rowsAre = (thread: ThreadId, expected: ReadonlyArray<string>) =>
  Story.projection(thread, (projection) => {
    assert.deepEqual(
      switchRows(projection).map((row) => `${row.fromLabel} > ${row.toLabel}`),
      expected,
    );
    // The switch has one row; beside it only the map that was sent may show.
    assert.isFalse(
      projection.turnItems.some((item) => item.type === "handoff" && item.map === undefined),
    );
  });
const waitIs = (thread: ThreadId, account: string | null, resume = false) =>
  Story.projection(thread, ({ thread: chat, runs }) => {
    const wait = chat.accountRouting?.wait;
    const current = wait?.runId === runs.at(-1)?.id ? wait : undefined;
    assert.equal(current?.instanceId ?? null, account);
    if (account !== null) assert.equal(current?.resume, resume);
  });

describe("Spec: Account switch at a usage limit", () => {
  it.effect("goes on under the next account with the same chat, folder, mode and files", () => {
    const story = makeStory("next");
    const t1 = Thread.ref("switch-next");
    const image: ChatAttachment = {
      type: "image",
      id: ChatAttachmentId.make("image-1"),
      name: "bug.png",
      mimeType: "image/png",
      sizeBytes: 5,
    };
    let before: OrchestrationV2ThreadProjection["thread"] | undefined;
    return story(
      Story.when(Thread.create(t1)),
      Story.when(Thread.send(t1, "fix the bug", { attachments: [image] })),
      ...Story.turnStarts(t1, /fix the bug/),
      Story.when(Thread.queue(t1, "then write docs", { modelSelection: on("home", "sonnet") })),
      Story.projection(t1, ({ thread }) => {
        before = thread;
      }),
      hitsLimit(t1),
      Story.sweepLimits(),
      Story.call(story.providers.home.unloadThread, { threadId: t1 }),
      Story.succeed(story.providers.home.unloadThread),
      Story.call(story.providers.work.startTurn, {
        threadId: t1,
        text: /fix the bug/,
        model,
        runtimeMode: "full-access",
        attachmentIds: ["image-1"],
      }),
      Story.succeed(story.providers.work.startTurn),
      Story.emit(Provider.turnRunning(t1)),
      rowsAre(t1, ["home > work"]),
      Story.projection(t1, (projection) => {
        const { thread } = projection;
        assert.deepEqual(
          [thread.worktreePath, thread.branch, thread.runtimeMode, thread.interactionMode],
          [before?.worktreePath, before?.branch, before?.runtimeMode, before?.interactionMode],
        );
        assert.equal(thread.providerInstanceId, "work");
        const [row] = switchRows(projection);
        const failure = projection.turnItems.find((item) => item.type === "error");
        assert.equal(row?.resetAt, failure?.type === "error" ? failure.failure.resetAt : undefined);
      }),
      Story.sweepLimits(),
      Story.runs(t1, ["failed", "queued", "running"]),
      Story.emit(Provider.turnCompleted(t1)),
      // The waiting message keeps its own model and moves along instead of waiting for the reset.
      Story.call(story.providers.work.startTurn, {
        threadId: t1,
        text: /then write docs/,
        model: "sonnet",
      }),
      Story.succeed(story.providers.work.startTurn),
      Story.emit(Provider.turnRunning(t1)),
      Story.emit(Provider.turnCompleted(t1)),
      Story.runs(t1, ["failed", "completed", "completed"]),
    );
  });

  it.effect.each([
    { what: "its own login", sharedHome: false },
    { what: "a history both accounts share", sharedHome: true },
  ])(
    "moves a nearly full chat once, with its files and the map shown, to $what",
    ({ sharedHome }) => {
      const continuationKey = sharedHome ? { continuationKey: "codex:home:/shared" } : {};
      const story = Story.make({
        name: `account-switch-full-${sharedHome}`,
        defaultModel: on("home", "gpt"),
        providers: {
          home: { driver: "codex", ...continuationKey },
          work: { driver: "codex", ...continuationKey },
        },
        settings: { accountSwitchOrder: { [codexDriver]: [id("home"), id("work")] } },
      });
      const t1 = Thread.ref(`switch-full-${sharedHome}`);
      const image: ChatAttachment = {
        type: "image",
        id: ChatAttachmentId.make("image-1"),
        name: "bug.png",
        mimeType: "image/png",
        sizeBytes: 5,
      };
      let sent = "";
      const mapThenNote =
        /^# Handoff map[\s\S]*fix the bug[\s\S]*check the current state first[\s\S]*Continue where you left off\.$/;
      const capture = Object.assign(new RegExp(mapThenNote), {
        test: (text: string) => {
          sent = text;
          return mapThenNote.test(text);
        },
      });
      return story(
        Story.when(Thread.create(t1)),
        Story.when(Thread.send(t1, "fix the bug", { attachments: [image] })),
        ...Story.turnStarts(t1, /fix the bug/),
        Story.emit(Provider.contextUsage(t1, { usedTokens: 170_000, maxTokens: 200_000 })),
        hitsLimit(t1),
        Story.sweepLimits(),
        Story.call(story.providers.home.unloadThread, { threadId: t1 }),
        Story.succeed(story.providers.home.unloadThread),
        Story.call(story.providers.work.startTurn, {
          threadId: t1,
          text: capture,
          attachmentIds: ["image-1"],
        }),
        Story.succeed(story.providers.work.startTurn),
        Story.emit(Provider.turnRunning(t1)),
        rowsAre(t1, ["home > work"]),
        Story.projection(t1, ({ turnItems }) => {
          const maps = turnItems.filter((item) => item.type === "handoff");
          assert.lengthOf(maps, 1);
          assert.isTrue(sent.startsWith(`${maps[0]!.summary}\n\n`));
          assert.equal(maps[0]!.map?.contextFull ?? false, sharedHome);
        }),
        Story.sweepLimits(),
        Story.emit(Provider.turnCompleted(t1)),
        // The fresh session is not full, so the next message stays in it.
        Story.when(Thread.send(t1, "and test it")),
        Story.call(story.providers.work.startTurn, { threadId: t1, text: /^and test it$/ }),
        Story.succeed(story.providers.work.startTurn),
        Story.emit(Provider.turnRunning(t1)),
        Story.emit(Provider.turnCompleted(t1)),
        Story.runs(t1, ["failed", "completed", "completed"]),
      );
    },
  );

  it.effect.each([
    { what: "a limit the provider did not name", failure: {}, settings: {} },
    {
      what: "the switch turned off",
      failure: { accountLimit },
      settings: { accountSwitchAtLimit: false },
    },
    {
      what: "one account in the order",
      failure: { accountLimit },
      settings: { accountSwitchOrder: { [claudeDriver]: [id("work")], [codexDriver]: [] } },
    },
  ])("leaves the chat as it is today with $what", ({ what, failure, settings }) => {
    const story = makeStory(`off-${what}`, settings);
    const t1 = Thread.ref("switch-off");
    return story(
      Story.runningTurn(t1, "active"),
      Story.emit(
        Provider.turnFailed(t1, {
          message: "You've hit your usage limit.",
          class: "usage_limit",
          resetInMs: HOUR,
          ...failure,
        }),
      ),
      Story.sweepLimits(),
      Story.runs(t1, ["failed"]),
      rowsAre(t1, []),
      waitIs(t1, null),
    );
  });

  it.effect("keeps a chat on its account while the owner wants that", () => {
    const story = makeStory("stay");
    const t1 = Thread.ref("switch-stay");
    return story(
      Story.runningTurn(t1, "active"),
      Story.when(Thread.updateMetadata(t1, { accountRouting: { stay: true } })),
      hitsLimit(t1),
      Story.sweepLimits(),
      Story.runs(t1, ["failed"]),
      Story.when(Thread.updateMetadata(t1, { accountRouting: { stay: false } })),
      Story.sweepLimits(),
      ...goesOnWith(t1, story.providers.work, story.providers.home),
      Story.emit(Provider.turnCompleted(t1)),
    );
  });

  it.effect("uses each account once per turn, then waits for the first reset and goes on", () => {
    const story = makeStory("chain", { autoResumeLimitedThreads: false });
    const t1 = Thread.ref("switch-chain");
    return story(
      Story.runningTurn(t1, "active"),
      hitsLimit(t1, 3 * HOUR),
      Story.sweepLimits(),
      ...goesOnWith(t1, story.providers.work, story.providers.home),
      hitsLimit(t1, HOUR),
      Story.sweepLimits(),
      ...goesOnWith(t1, story.providers.spare, story.providers.work),
      // Work's limit resets inside the same turn, and still no account is used twice in it.
      Story.advance("61 minutes"),
      hitsLimit(t1, 4 * HOUR),
      Story.sweepLimits(),
      Story.sweepLimits(),
      Story.runs(t1, ["failed", "failed", "failed"]),
      waitIs(t1, "work"),
      rowsAre(t1, ["home > work", "work > spare"]),

      Story.when(Thread.resumeWait(t1, true)),
      Story.sweepLimits(),
      ...goesOnWith(t1, story.providers.work, story.providers.spare),
      Story.emit(Provider.turnCompleted(t1)),
      Story.runs(t1, ["failed", "failed", "failed", "completed"]),
    );
  });

  it.effect("names the account that resets first and goes on then only when asked", () => {
    const story = makeStory(
      "wait",
      { autoResumeLimitedThreads: false },
      { claude: ["home", "work"] },
    );
    const t1 = Thread.ref("switch-wait");
    const t2 = Thread.ref("switch-wait-other");
    return story(
      Story.when(Thread.create(t2, { modelSelection: on("work") })),
      Story.when(Thread.send(t2, "other")),
      ...Story.turnStarts(t2, "other"),
      hitsLimit(t2, 2 * HOUR),
      Story.runningTurn(t1, "active"),
      hitsLimit(t1, HOUR),
      Story.sweepLimits(),
      waitIs(t1, "home"),
      waitIs(t2, "home"),
      Story.when(Thread.resumeWait(t1, true)),
      Story.advance("59 minutes"),
      Story.sweepLimits(),
      Story.runs(t1, ["failed"]),
      Story.advance("2 minutes"),
      Story.sweepLimits(),
      // The chat's own account opened first, so nothing moves and no row is added.
      Story.call(story.providers.home.startTurn, { threadId: t1, text: /Continue where you left/ }),
      Story.succeed(story.providers.home.startTurn),
      Story.emit(Provider.turnRunning(t1)),
      Story.emit(Provider.turnCompleted(t1)),
      rowsAre(t1, []),
      Story.runs(t2, ["failed"]),
    );
  });

  it.effect("moves two chats that reach the limit together, once each", () => {
    const story = makeStory("two");
    const t1 = Thread.ref("switch-two-a");
    const t2 = Thread.ref("switch-two-b");
    return story(
      Story.runningTurn(t1, "first"),
      Story.runningTurn(t2, "second"),
      hitsLimit(t1),
      hitsLimit(t2),
      Story.sweepLimits(),
      ...goesOnWith(t1, story.providers.work, story.providers.home),
      ...goesOnWith(t2, story.providers.work, story.providers.home),
      Story.sweepLimits(),
      Story.runs(t1, ["failed", "running"]),
      Story.runs(t2, ["failed", "running"]),
      rowsAre(t1, ["home > work"]),
      rowsAre(t2, ["home > work"]),
    );
  });

  describe("with another provider only", () => {
    const settings = {
      accountSwitchAtLimit: false,
      accountSwitchOtherProviderOnly: true,
      accountSwitchModels: { [codexDriver]: { opus: "gpt" }, [claudeDriver]: { gpt: "opus" } },
    };
    const everyAccount = { claude: ["home", "work", "spare"], codex: ["codex_work"] };
    it.effect.each(["in the same turn", "in a later turn"])(
      "never reaches a second account of the first provider, also by way of the other, %s",
      (when) => {
        const story = makeStory(`other-${when}`, settings, everyAccount);
        const { home, codex_work } = story.providers;
        const t1 = Thread.ref("switch-other");
        return story(
          Story.runningTurn(t1, "fix the bug"),
          hitsLimit(t1, HOUR),
          Story.sweepLimits(),
          ...goesOnWith(t1, codex_work, home),
          ...(when === "in a later turn"
            ? [
                Story.emit(Provider.turnCompleted(t1)),
                Story.when(Thread.send(t1, "next")),
                ...Story.turnStarts(t1, /next/, { provider: codex_work }),
              ]
            : []),
          hitsLimit(t1, 3 * HOUR),
          Story.sweepLimits(),
          Story.sweepLimits(),
          rowsAre(t1, ["home > codex_work"]),
          waitIs(t1, "home", true),
          // The account it came from is not a second one.
          Story.advance("61 minutes"),
          Story.sweepLimits(),
          ...Story.turnStarts(t1, /Continue where you left off/, { provider: home }),
        );
      },
    );
  });

  it.effect("tells the next account that a tool call the limit cut may have run", () => {
    const story = makeStory("tool");
    const t1 = Thread.ref("switch-tool");
    return story(
      Story.runningTurn(t1, "deploy it"),
      Story.emit(Provider.commandItem(t1, { id: "push", command: "git push", status: "running" })),
      hitsLimit(t1),
      Story.sweepLimits(),
      Story.call(story.providers.home.unloadThread, { threadId: t1 }),
      Story.succeed(story.providers.home.unloadThread),
      Story.call(story.providers.work.startTurn, {
        threadId: t1,
        text: /git push[\s\S]*pushes, deploys, sends, publishes or deletes, check the current state/,
      }),
      Story.succeed(story.providers.work.startTurn),
      Story.emit(Provider.turnRunning(t1)),
    );
  });

  it.effect("keeps an open question open and starts the next account with its answer", () => {
    const story = makeStory("question");
    const t1 = Thread.ref("switch-question");
    return story(
      Story.runningTurn(t1, "active"),
      Story.emit(Provider.userInputRequest(t1, { id: "pick", responseMode: "message" })),
      hitsLimit(t1),
      Story.sweepLimits(),
      Story.sweepLimits(),
      Story.runs(t1, ["failed"]),
      rowsAre(t1, ["home > work"]),
      Story.projection(t1, ({ thread, runtimeRequests }) => {
        assert.equal(thread.providerInstanceId, "work");
        assert.equal(runtimeRequests.find((request) => request.id === "pick")?.status, "pending");
      }),
      Story.when(Thread.send(t1, "the second one")),
      Story.call(story.providers.home.unloadThread, { threadId: t1 }),
      Story.succeed(story.providers.home.unloadThread),
      Story.call(story.providers.work.startTurn, {
        threadId: t1,
        text: /check the current state first[\s\S]*the second one/,
      }),
      Story.succeed(story.providers.work.startTurn),
      Story.emit(Provider.turnRunning(t1)),
      rowsAre(t1, ["home > work"]),
    );
  });

  it.effect.each(["before", "after"] as const)(
    "goes on once when a restart cuts the switched turn %s it was sent",
    (cut) => {
      const story = makeStory(`restart-${cut}`, {}, { claude: ["home", "work"] }, cut === "before");
      const t1 = Thread.ref("switch-restart");
      const { openSession, startTurn } = story.providers.work;
      const opens = cut === "before" ? [Story.call(openSession), Story.succeed(openSession)] : [];
      return story(
        Story.runningTurn(t1, "active"),
        hitsLimit(t1),
        Story.sweepLimits(),
        Story.call(story.providers.home.unloadThread, { threadId: t1 }),
        Story.succeed(story.providers.home.unloadThread),
        ...(cut === "before"
          ? [Story.call(openSession)]
          : Story.turnStarts(t1, /check the current state first/)),
        Story.reconcile("startup", { abortInFlightCalls: true }),
        Story.advance("5 seconds"),
        Story.sweepLimits(),
        ...opens,
        Story.call(startTurn, {
          threadId: t1,
          text:
            cut === "before"
              ? /active[\s\S]*check the current state first[\s\S]*Continue where you left off/
              : /check the current state first/,
        }),
        Story.succeed(startTurn),
        Story.emit(Provider.turnRunning(t1)),
        Story.sweepLimits(),
        Story.runs(t1, ["failed", "cancelled", "running"]),
        rowsAre(t1, ["home > work"]),
      );
    },
  );

  it.effect("switches after a restart when the app closed right at the limit", () => {
    const story = makeStory("restart-before");
    const t1 = Thread.ref("switch-restart-before");
    return story(
      Story.runningTurn(t1, "active"),
      hitsLimit(t1),
      Story.reconcile("startup", { abortInFlightCalls: true }),
      Story.sweepLimits(),
      Story.call(story.providers.work.startTurn, { threadId: t1, text: /Continue where you/ }),
      Story.succeed(story.providers.work.startTurn),
      Story.emit(Provider.turnRunning(t1)),
      rowsAre(t1, ["home > work"]),
    );
  });

  it.effect.each([
    { gone: "signed out", patch: { auth: { status: "unauthenticated" as const } } },
    { gone: "turned off", patch: { enabled: false } },
    { gone: "removed", patch: null },
    { gone: "without the model", patch: { models: [] } },
  ])("skips an account that is $gone", ({ gone, patch }) => {
    const story = makeStory(`skip-${gone}`);
    const t1 = Thread.ref("switch-skip");
    return story(
      Story.runningTurn(t1, "active"),
      Story.account("work", patch),
      hitsLimit(t1),
      Story.sweepLimits(),
      ...goesOnWith(t1, story.providers.spare, story.providers.home),
      rowsAre(t1, ["home > spare"]),
    );
  });

  describe("between providers, with nothing set up", () => {
    const { effort, reasoningEffort } = {
      effort: ["low", "high", "max"],
      reasoningEffort: ["low", "medium", "xhigh"],
    };
    const modelsOf = (
      option: "effort" | "reasoningEffort",
      ...slugs: ReadonlyArray<string>
    ): ServerProvider["models"] =>
      slugs.map((slug) => ({
        slug,
        name: `Model ${slug}`,
        isCustom: false,
        capabilities: {
          optionDescriptors: [
            {
              id: option,
              label: "Reasoning",
              type: "select" as const,
              options: { effort, reasoningEffort }[option].map((level) => ({
                id: level,
                label: level,
              })),
            },
          ],
        },
      }));
    const claude = id("claudeAgent");
    const chat = {
      modelSelection: {
        instanceId: claude,
        model: "x-opus-9",
        options: [{ id: "effort", value: "max" }],
      },
    };
    const free = { checkedAt: "2026-01-01T00:00:00.000Z", windows: [] };
    /** Before the clock of a story starts, so too old to say what the account costs now. */
    const longAgo = { ...free, checkedAt: "1969-12-31T00:00:00.000Z", extraUsage: false };
    const makePair = (name: string, settings: StoryOptions["settings"] = {}) => {
      const story = Story.make({
        name: `account-switch-pair-${name}`,
        defaultModel: chat.modelSelection,
        providers: { claudeAgent: { driver: "claudeAgent" }, codex: { driver: "codex" } },
        ...(settings === undefined ? {} : { settings }),
      });
      const setUp = [
        Story.account("claudeAgent", {
          displayName: "Claude",
          models: modelsOf("effort", "x-fable-9", "x-opus-9", "x-haiku-9"),
        }),
        Story.account("codex", {
          displayName: "Codex",
          models: modelsOf("reasoningEffort", "y-astra-3", "y-sol-3", "y-luna-3"),
        }),
      ];
      return { story, setUp };
    };
    const codexGoesOn = (
      { story }: ReturnType<typeof makePair>,
      thread: ThreadId,
      text = /check the current state first[\s\S]*Continue where you left off\./,
    ) => [
      Story.call(story.providers.claudeAgent.unloadThread, { threadId: thread }),
      Story.succeed(story.providers.claudeAgent.unloadThread),
      Story.call(story.providers.codex.startTurn, { threadId: thread, model: "y-sol-3", text }),
      Story.succeed(story.providers.codex.startTurn),
      Story.emit(Provider.turnRunning(thread)),
    ];

    it.effect("goes on with an equal model, tells of the cut tool call, and comes back", () => {
      const pair = makePair("next");
      const { story, setUp } = pair;
      const t1 = Thread.ref("pair-next");
      return story(
        ...setUp,
        // The last reading is old, so the account is read again before the chat moves.
        Story.account("codex", { usageLimits: longAgo }),
        Story.nextUsageCheck("codex", { ...free, extraUsage: false }),
        Story.when(Thread.create(t1, { ...chat, interactionMode: "plan" })),
        Story.when(Thread.send(t1, "deploy it")),
        ...Story.turnStarts(t1, "deploy it"),
        Story.emit(
          Provider.commandItem(t1, { id: "push", command: "git push", status: "running" }),
        ),
        hitsLimit(t1, HOUR),
        Story.sweepLimits(),
        ...codexGoesOn(
          pair,
          t1,
          /git push[\s\S]*pushes, deploys, sends, publishes or deletes, check the current state/,
        ),
        rowsAre(t1, ["Claude > Codex"]),
        Story.projection(t1, (projection) => {
          assert.equal(switchRows(projection)[0]?.toModel, "Model y-sol-3");
          assert.equal(projection.thread.interactionMode, "plan");
          // The nearest effort Codex offers, not its default.
          assert.deepEqual(projection.thread.modelSelection.options, [
            { id: "reasoningEffort", value: "xhigh" },
          ]);
        }),
        Story.emit(Provider.turnCompleted(t1)),
        Story.when(Thread.updateMetadata(t1, { accountRouting: { goBack: true } })),
        Story.advance("2 hours"),
        Story.when(Thread.send(t1, "and now?")),
        ...Story.turnStarts(t1, /and now\?/, { provider: story.providers.claudeAgent }),
        Story.projection(t1, ({ thread }) =>
          assert.deepEqual(thread.modelSelection, chat.modelSelection),
        ),
      );
    });

    it.effect.each<{
      readonly what: string;
      readonly codex: Partial<ServerProvider>;
      readonly nextCheck?: ServerProvider["usageLimits"];
      readonly settings?: StoryOptions["settings"];
    }>([
      { what: "is paid by use", codex: { auth: { status: "authenticated", type: "apiKey" } } },
      { what: "has credits to spend", codex: { usageLimits: { ...free, extraUsage: true } } },
      { what: "does not say how it is paid", codex: { usageLimits: free } },
      { what: "names no plan", codex: { auth: { status: "authenticated" } } },
      {
        what: "got extra usage turned on since the last reading",
        codex: { usageLimits: longAgo },
        nextCheck: { ...free, extraUsage: true },
      },
      { what: "cannot be read again before the move", codex: { usageLimits: longAgo } },
      {
        what: "is free, but switching is turned off",
        codex: {},
        settings: { accountSwitchAtLimit: false },
      },
      {
        what: "is paid by use, although it is in the person's order",
        codex: { usageLimits: { ...free, extraUsage: true } },
        settings: {
          accountSwitchOrder: { [claudeDriver]: [id("codex"), claude] },
          accountSwitchModels: { [codexDriver]: { "x-opus-9": "y-sol-3" } },
        },
      },
      {
        what: "should not stand in for the model",
        codex: {},
        settings: { accountSwitchModels: { [codexDriver]: { "x-opus-9": NO_STAND_IN } } },
      },
      {
        what: "offers only a wider permission mode",
        codex: { supportedRuntimeModes: ["full-access"] },
      },
    ])("stays where it is when the other account $what", ({ what, codex, nextCheck, settings }) => {
      const { story, setUp } = makePair(what, settings);
      const t1 = Thread.ref("pair-stays");
      return story(
        ...setUp,
        Story.account("codex", codex),
        Story.nextUsageCheck("codex", nextCheck),
        Story.when(Thread.create(t1, chat)),
        Story.when(Thread.setRuntimeMode(t1, "auto-accept-edits")),
        Story.when(Thread.send(t1, "active")),
        ...Story.turnStarts(t1, "active"),
        hitsLimit(t1, HOUR),
        Story.sweepLimits(),
        Story.sweepLimits(),
        Story.runs(t1, ["failed"]),
        rowsAre(t1, []),
        // It still goes on by itself on its own account.
        Story.advance("61 minutes"),
        Story.sweepLimits(),
        ...Story.turnStarts(t1, /Continue where you left off/),
      );
    });

    it.effect(
      "tells an account a person chose of the cut tool call too, however it is paid",
      () => {
        const pair = makePair("by-hand");
        const { story, setUp } = pair;
        const t1 = Thread.ref("pair-by-hand");
        return story(
          ...setUp,
          Story.account("codex", { auth: { status: "authenticated", type: "apiKey" } }),
          Story.when(Thread.create(t1, chat)),
          Story.when(Thread.send(t1, "deploy it")),
          ...Story.turnStarts(t1, "deploy it"),
          Story.emit(
            Provider.commandItem(t1, { id: "push", command: "git push", status: "running" }),
          ),
          hitsLimit(t1),
          Story.sweepLimits(),
          Story.runs(t1, ["failed"]),
          Story.when(Thread.continue(t1, { modelSelection: on("codex", "y-sol-3") })),
          ...codexGoesOn(pair, t1, /git push[\s\S]*check the current state first/),
        );
      },
    );

    it.effect("runs in the stricter mode where its own is not offered, and says so", () => {
      const pair = makePair("mode");
      const t1 = Thread.ref("pair-mode");
      return pair.story(
        ...pair.setUp,
        Story.account("codex", { supportedRuntimeModes: ["approval-required", "full-access"] }),
        Story.when(Thread.create(t1, chat)),
        Story.when(Thread.setRuntimeMode(t1, "auto-accept-edits")),
        Story.when(Thread.send(t1, "active")),
        ...Story.turnStarts(t1, "active"),
        hitsLimit(t1),
        Story.sweepLimits(),
        ...codexGoesOn(pair, t1),
        Story.projection(t1, (projection) => {
          assert.equal(switchRows(projection)[0]?.runtimeMode, "approval-required");
          assert.equal(projection.thread.runtimeMode, "auto-accept-edits");
        }),
      );
    });

    it.effect("does not hand a chat to a model without room for its files", () => {
      const { story, setUp } = makePair("room");
      const t1 = Thread.ref("pair-room");
      const attachments = Array.from({ length: 12 }, (_, index) => ({
        type: "image" as const,
        id: ChatAttachmentId.make(`image-${index}`),
        name: `${index}.png`,
        mimeType: "image/png",
        sizeBytes: 5,
      }));
      return story(
        ...setUp,
        Story.when(Thread.create(t1, chat)),
        Story.when(Thread.send(t1, "compare them", { attachments })),
        ...Story.turnStarts(t1, /compare them/),
        hitsLimit(t1),
        Story.sweepLimits(),
        Story.runs(t1, ["failed"]),
        rowsAre(t1, []),
      );
    });

    const nearlyUsed = {
      usageLimits: {
        ...free,
        extraUsage: false,
        windows: [{ id: "weekly", kind: "weekly" as const, label: "Weekly", usedPercent: 96 }],
      },
    };
    it.effect.each([
      { what: "has no room for another turn", codex: nearlyUsed, claudeNow: nearlyUsed },
      {
        what: "costs extra by now",
        codex: {},
        claudeNow: { usageLimits: { ...free, extraUsage: true } },
      },
    ])("does not go back after the reset when the first account $what", (row) => {
      const pair = makePair(`back-${row.what}`, { accountSwitchReturn: true });
      const { story, setUp } = pair;
      const t1 = Thread.ref("pair-back");
      return story(
        ...setUp,
        Story.account("codex", row.codex),
        Story.when(Thread.create(t1, chat)),
        Story.when(Thread.send(t1, "active")),
        ...Story.turnStarts(t1, "active"),
        hitsLimit(t1, HOUR),
        Story.sweepLimits(),
        ...codexGoesOn(pair, t1),
        Story.emit(Provider.turnCompleted(t1)),
        Story.account("claudeAgent", row.claudeNow),
        Story.advance("2 hours"),
        Story.when(Thread.send(t1, "next")),
        ...Story.turnStarts(t1, /next/, { provider: story.providers.codex }),
        rowsAre(t1, ["Claude > Codex"]),
      );
    });

    it.effect("moves a delegated task the same way", () => {
      const pair = makePair("delegated");
      const { story, setUp } = pair;
      const parent = Thread.ref("pair-parent");
      const child = Thread.ref("pair-child");
      return story(
        ...setUp,
        Story.when(Thread.create(parent, chat)),
        Story.when(Thread.send(parent, "coordinate")),
        ...Story.turnStarts(parent, "coordinate"),
        Story.when(Thread.delegate(parent, "review it", { as: child, completionWake: "always" })),
        ...Story.turnStarts(child, /review it/),
        hitsLimit(child),
        Story.sweepLimits(),
        ...codexGoesOn(pair, child),
        rowsAre(child, ["Claude > Codex"]),
        Story.call(story.providers.claudeAgent.steerTurn, { threadId: parent }),
        Story.succeed(story.providers.claudeAgent.steerTurn),
      );
    });
  });

  it.effect.each([true, false])(
    "returns to the first account at a new turn after its reset only when chosen: %s",
    (accountSwitchReturn) => {
      const story = makeStory(`return-${accountSwitchReturn}`, { accountSwitchReturn });
      const t1 = Thread.ref("switch-return");
      const next = accountSwitchReturn ? story.providers.home : story.providers.work;
      return story(
        Story.runningTurn(t1, "active"),
        hitsLimit(t1, HOUR),
        Story.sweepLimits(),
        ...goesOnWith(t1, story.providers.work, story.providers.home),
        Story.emit(Provider.turnCompleted(t1)),
        // Before the reset the chat stays where it is.
        Story.when(Thread.send(t1, "early", { modelSelection: on("work") })),
        ...Story.turnStarts(t1, /early/, { provider: story.providers.work }),
        Story.advance("2 hours"),
        Story.sweepLimits(),
        Story.runs(t1, ["failed", "completed", "running"]),
        Story.emit(Provider.turnCompleted(t1)),
        Story.when(Thread.send(t1, "late", { modelSelection: on("work") })),
        ...(accountSwitchReturn
          ? [
              Story.call(story.providers.work.unloadThread, { threadId: t1 }),
              Story.succeed(story.providers.work.unloadThread),
            ]
          : []),
        ...Story.turnStarts(t1, /late/, { provider: next }),
      );
    },
  );

  it.effect("does not return to the first account once the owner turned switching off", () => {
    const story = makeStory("return-off", { accountSwitchReturn: true });
    const t1 = Thread.ref("switch-return-off");
    return story(
      Story.runningTurn(t1, "active"),
      hitsLimit(t1, HOUR),
      Story.sweepLimits(),
      ...goesOnWith(t1, story.providers.work, story.providers.home),
      Story.emit(Provider.turnCompleted(t1)),
      Story.settings({ accountSwitchAtLimit: false }),
      Story.advance("2 hours"),
      Story.when(Thread.send(t1, "late", { modelSelection: on("work") })),
      ...Story.turnStarts(t1, /late/, { provider: story.providers.work }),
    );
  });

  it.effect("uses only the accounts and the order of the machine the chat runs on", () => {
    const local = makeStory("machine-local", {}, { claude: ["home", "work"] });
    const remote = makeStory("machine-remote", {}, { claude: ["home", "spare"] });
    const t1 = Thread.ref("switch-machine");
    return Effect.andThen(
      local(
        Story.runningTurn(t1, "active"),
        hitsLimit(t1),
        Story.sweepLimits(),
        ...goesOnWith(t1, local.providers.work, local.providers.home),
      ),
      // The same account names on another machine are other logins with their own limits.
      remote(
        Story.runningTurn(t1, "active"),
        Story.sweepLimits(),
        Story.runs(t1, ["running"]),
        hitsLimit(t1),
        Story.sweepLimits(),
        ...goesOnWith(t1, remote.providers.spare, remote.providers.home),
      ),
    );
  });

  it.effect("still owes a delegated chat's result to its parent after a switch", () => {
    const story = makeStory("delegated");
    const parent = Thread.ref("switch-parent");
    const child = Thread.ref("switch-child");
    return story(
      Story.runningTurn(parent, "coordinate"),
      Story.when(Thread.delegate(parent, "review it", { as: child, completionWake: "always" })),
      ...Story.turnStarts(child, /review it/),
      hitsLimit(child),
      Story.sweepLimits(),
      ...goesOnWith(child, story.providers.work, story.providers.home),
      Story.projection(parent, ({ subagents }) => {
        assert.isTrue(subagents.some((task) => task.status === "running" && task.result === null));
      }),
      // The parent hears of the limit at once, as it does before a resume at the reset.
      Story.call(story.providers.home.steerTurn, { threadId: parent, text: /limit reached/ }),
      Story.succeed(story.providers.home.steerTurn),
    );
  });

  describe("a delegated task whose account is already used up", () => {
    const parent = Thread.ref("held-parent");
    const child = Thread.ref("held-child");
    /** Uses up "work" in a chat that is settled, so only the task is left to act on it. */
    const usedUp = (story: AccountStory, resetInMs: number) => {
      const spent = Thread.ref("held-spent");
      return [
        Story.when(Thread.create(spent, { modelSelection: on("work") })),
        Story.when(Thread.send(spent, "use it up")),
        ...Story.turnStarts(spent, "use it up"),
        hitsLimit(spent, resetInMs),
        Story.when(Thread.settle(spent)),
        Story.call(story.providers.work.unloadThread, { threadId: spent }),
        Story.succeed(story.providers.work.unloadThread),
      ];
    };
    const delegateTo = (
      account: string,
      as = child,
      task = "review it",
      completionWake: "always" | "settled_only" = "always",
    ) =>
      Story.when(
        Thread.delegate(parent, task, { as, completionWake, modelSelection: on(account) }),
      );
    const taskIs = (status: string, result: RegExp | null) =>
      Story.projection(parent, ({ subagents }) => {
        assert.lengthOf(subagents, 1);
        assert.equal(subagents[0]?.status, status);
        if (result === null) assert.isNull(subagents[0]?.result ?? null);
        else assert.match(subagents[0]?.result ?? "", result);
      });
    const asWritten = (task: string) =>
      new RegExp(`^\\[T3 Code: the agent in T3 thread [^\\n]*\\]\\n\\n${task}$`);
    const startsTask = (
      thread: ThreadId,
      provider: AccountStory["providers"]["home"],
      text = asWritten("review it"),
    ) => [
      Story.call(provider.startTurn, { threadId: thread, text }),
      Story.succeed(provider.startTurn),
      Story.emit(Provider.turnRunning(thread)),
    ];

    it.effect(
      "starts the same task on the next account and tells the parent only the result",
      () => {
        const story = makeStory("held");
        return story(
          ...usedUp(story, 60 * HOUR),
          Story.runningTurn(parent, "coordinate"),
          delegateTo("work"),
          Story.sweepLimits(),
          // No account read the prompt yet, so it goes out as it was written.
          ...startsTask(child, story.providers.home),
          Story.runs(child, ["failed", "running"]),
          rowsAre(child, ["work > home"]),
          taskIs("running", null),
          Story.emit(Provider.assistantMessage(child, "REVIEWED")),
          Story.emit(Provider.turnCompleted(child)),
          Story.call(story.providers.home.steerTurn, { threadId: parent, text: /REVIEWED/ }),
          Story.succeed(story.providers.home.steerTurn),
          taskIs("completed", /REVIEWED/),
        );
      },
    );

    it.effect("starts the task with another provider when the person wants only that", () => {
      const story = makeStory(
        "held-other",
        {
          accountSwitchAtLimit: false,
          accountSwitchOtherProviderOnly: true,
          accountSwitchModels: { [codexDriver]: { opus: "gpt" } },
        },
        { claude: ["home", "work", "spare"], codex: ["codex_work"] },
      );
      return story(
        ...usedUp(story, 60 * HOUR),
        Story.runningTurn(parent, "coordinate"),
        delegateTo("work"),
        Story.sweepLimits(),
        ...startsTask(child, story.providers.codex_work),
        rowsAre(child, ["work > codex_work"]),
      );
    });

    it.effect("waits with a date when no account is left, then starts one task at a time", () => {
      const story = makeStory("held-wait", {}, { claude: ["home", "work"] });
      const second = Thread.ref("held-second");
      return story(
        ...usedUp(story, 60 * HOUR),
        Story.runningTurn(parent, "coordinate"),
        Story.account("home", { enabled: false }),
        delegateTo("work"),
        delegateTo("work", second, "test it"),
        Story.sweepLimits(),
        Story.sweepLimits(),
        Story.runs(child, ["failed"]),
        waitIs(child, "work", true),
        waitIs(second, "work", true),
        // A client that connects now still gets the waiting tasks.
        Story.shell(second, (_shell, index) => assert.isTrue(index?.mayBeLive)),
        Story.projection(parent, ({ subagents }) => {
          assert.deepEqual(
            subagents.map((task) => [task.status, task.result]),
            [
              ["running", null],
              ["running", null],
            ],
          );
        }),
        // Nothing of the wait lives in memory only.
        Story.reconcile("startup"),
        Story.advance("5 seconds"),
        ...Story.turnStarts(parent, /./),
        Story.advance("59 hours"),
        Story.sweepLimits(),
        Story.runs(child, ["failed"]),
        Story.advance("61 minutes"),
        Story.sweepLimits(),
        ...startsTask(child, story.providers.work),
        Story.runs(second, ["failed", "starting"]),
        Story.advance("29 seconds"),
        Story.runs(second, ["failed", "starting"]),
        Story.advance("2 seconds"),
        ...startsTask(second, story.providers.work, asWritten("test it")),
        rowsAre(child, []),
        Story.sweepLimits(),
        Story.runs(child, ["failed", "running"]),
        Story.runs(second, ["failed", "running"]),
      );
    });

    it.effect("goes on early when the account is free again before the time it named", () => {
      const story = makeStory("held-early", {}, { claude: ["home", "work"] });
      return story(
        ...usedUp(story, 60 * HOUR),
        Story.runningTurn(parent, "coordinate"),
        Story.account("home", { enabled: false }),
        delegateTo("work"),
        Story.sweepLimits(),
        Story.sweepLimits(),
        waitIs(child, "work", true),
        Story.advance("2 hours"),
        Story.account("work", {
          usageLimits: {
            checkedAt: "1970-01-01T01:30:00.000Z",
            windows: [{ id: "seven_day", kind: "weekly", label: "Weekly", usedPercent: 0 }],
          },
        }),
        Story.sweepLimits(),
        ...startsTask(child, story.providers.work),
      );
    });

    it.effect.each([
      { what: "with switching off", settings: { accountSwitchAtLimit: false }, stay: false },
      { what: "with Stay on this account", settings: {}, stay: true },
    ])("waits for its own account $what", ({ what, settings, stay }) => {
      const story = makeStory(`held-own-${stay}`, settings);
      return story(
        ...usedUp(story, 60 * HOUR),
        Story.runningTurn(parent, "coordinate"),
        delegateTo("work"),
        ...(stay
          ? [Story.when(Thread.updateMetadata(child, { accountRouting: { stay: true } }))]
          : []),
        Story.sweepLimits(),
        Story.sweepLimits(),
        Story.projection(child, ({ thread, runs }) => {
          assert.equal(thread.limitRecovery?.runId, runs[0]?.id, what);
          assert.isTrue(thread.limitRecovery?.autoResume);
        }),
        rowsAre(child, []),
        taskIs("running", null),
        Story.reconcile("startup"),
        Story.advance("5 seconds"),
        ...Story.turnStarts(parent, /./),
        Story.advance("61 hours"),
        Story.sweepLimits(),
        ...startsTask(child, story.providers.work),
        taskIs("running", null),
      );
    });

    it.effect("ends the wait with the parent's Stop", () => {
      const story = makeStory("held-parent-stop", { accountSwitchAtLimit: false });
      return story(
        ...usedUp(story, 60 * HOUR),
        Story.runningTurn(parent, "coordinate"),
        delegateTo("work"),
        Story.sweepLimits(),
        Story.when(Thread.stop(parent)),
        Story.call(story.providers.home.interruptTurn, { threadId: parent }),
        Story.succeed(story.providers.home.interruptTurn),
        Story.emit(Provider.turnInterrupted(parent)),
        Story.advance("61 hours"),
        Story.sweepLimits(),
        Story.runs(child, ["failed"]),
        Story.projection(parent, ({ subagents }) => assert.equal(subagents[0]?.status, "failed")),
      );
    });

    it.effect.each(["stop", "refuse"] as const)(
      "ends the wait for the parent too when a person says no: %s",
      (how) => {
        const story = makeStory(`held-${how}`, {}, { claude: ["home", "work"] });
        return story(
          ...usedUp(story, 60 * HOUR),
          Story.runningTurn(parent, "coordinate"),
          Story.account("home", { enabled: false }),
          delegateTo("work"),
          Story.sweepLimits(),
          Story.sweepLimits(),
          waitIs(child, "work", true),
          Story.when(how === "stop" ? Thread.stop(child) : Thread.resumeWait(child, false)),
          Story.call(story.providers.home.steerTurn, {
            threadId: parent,
            text: /work has reached its usage limit/,
          }),
          Story.succeed(story.providers.home.steerTurn),
          taskIs("failed", /has not started/),
          Story.advance("61 hours"),
          Story.sweepLimits(),
          Story.runs(child, ["failed"]),
        );
      },
    );

    it.effect("starts on another account at once when a person writes there", () => {
      const story = makeStory("held-move", { accountSwitchAtLimit: false });
      return story(
        ...usedUp(story, 60 * HOUR),
        Story.runningTurn(parent, "coordinate"),
        delegateTo("work"),
        Story.sweepLimits(),
        Story.runs(child, ["failed"]),
        Story.when(Thread.send(child, "go ahead", { modelSelection: on("home") })),
        ...startsTask(child, story.providers.home, /review it[\s\S]*go ahead$/),
        taskIs("running", null),
        Story.advance("61 hours"),
        Story.sweepLimits(),
        Story.runs(child, ["failed", "running"]),
        Story.emit(Provider.assistantMessage(child, "REVIEWED")),
        Story.emit(Provider.turnCompleted(child)),
        Story.call(story.providers.home.steerTurn, { threadId: parent, text: /REVIEWED/ }),
        Story.succeed(story.providers.home.steerTurn),
      );
    });

    it.effect("keeps a short hold as it was", () => {
      const story = makeStory("held-short");
      return story(
        ...usedUp(story, 30_000),
        Story.runningTurn(parent, "coordinate"),
        delegateTo("work"),
        Story.sweepLimits(),
        Story.runs(child, ["starting"]),
        Story.advance("31 seconds"),
        ...startsTask(child, story.providers.work),
        rowsAre(child, []),
      );
    });
  });

  it.effect("ends a snooze that waited for the first account's reset", () => {
    const story = makeStory("snoozed", { snoozeLimitedThreads: true });
    const t1 = Thread.ref("switch-snoozed");
    return story(
      Story.runningTurn(t1, "active"),
      hitsLimit(t1),
      Story.sweepLimits(),
      ...goesOnWith(t1, story.providers.work, story.providers.home),
      Story.projection(t1, ({ thread }) => assert.isNull(thread.snoozedUntil ?? null)),
    );
  });

  it.effect.each([2 * HOUR, null])(
    "does not go on in a chat its owner stopped (reset in %s ms)",
    (resetInMs) => {
      const story = makeStory(`stopped-${resetInMs}`);
      const t1 = Thread.ref("switch-stopped");
      return story(
        Story.runningTurn(t1, "active"),
        hitsLimit(t1, resetInMs),
        Story.when(Thread.stop(t1)),
        Story.sweepLimits(),
        Story.runs(t1, ["failed"]),
        rowsAre(t1, []),
      );
    },
  );

  it.effect("skips an account with an unknown reset for an hour", () => {
    const story = makeStory(
      "unknown",
      { autoResumeLimitedThreads: false },
      { claude: ["work", "home"] },
    );
    const t1 = Thread.ref("switch-unknown-a");
    const t2 = Thread.ref("switch-unknown-b");
    return story(
      Story.when(Thread.create(t1, { modelSelection: on("work") })),
      Story.when(Thread.send(t1, "first")),
      ...Story.turnStarts(t1, "first"),
      hitsLimit(t1, null),
      Story.sweepLimits(),
      ...goesOnWith(t1, story.providers.home, story.providers.work),
      Story.runningTurn(t2, "second"),
      hitsLimit(t2, HOUR),
      Story.sweepLimits(),
      Story.runs(t2, ["failed"]),
      waitIs(t2, "home"),
      Story.when(Thread.resumeWait(t2, true)),
      Story.advance("61 minutes"),
      Story.sweepLimits(),
      ...goesOnWith(t2, story.providers.work, story.providers.home),
    );
  });

  it.effect("does not go on at the account's own reset after the owner said no", () => {
    const story = makeStory("no-resume", { autoResumeLimitedThreads: true });
    const t1 = Thread.ref("switch-no-resume");
    return story(
      Story.account("work", null),
      Story.account("spare", { enabled: false }),
      Story.runningTurn(t1, "active"),
      hitsLimit(t1, HOUR),
      Story.sweepLimits(),
      Story.sweepLimits(),
      waitIs(t1, "home", true),
      Story.when(Thread.resumeWait(t1, false)),
      Story.advance("2 hours"),
      Story.sweepLimits(),
      Story.sweepLimits(),
      Story.runs(t1, ["failed"]),
    );
  });

  it.effect.each([
    { what: "the reported reset was already over", resetInMs: -60_000 },
    { what: "no reset is known", resetInMs: null },
  ])("tries again less and less often when $what, then asks", ({ what, resetInMs }) => {
    const story = makeStory(`retry-${what}`);
    const t1 = Thread.ref("switch-retry");
    const failed = (count: number) => Array.from({ length: count }, () => "failed" as const);
    return story(
      Story.account("work", { enabled: false }),
      Story.account("spare", { enabled: false }),
      Story.runningTurn(t1, "active"),
      hitsLimit(t1, resetInMs),
      Story.sweepLimits(),
      Story.sweepLimits(),
      waitIs(t1, "home", true),
      ...[1, 2, 4, 8, 16, 32].flatMap((hours, index) => [
        Story.advance(`${hours * 60 - 1} minutes`),
        Story.sweepLimits(),
        Story.runs(t1, failed(index + 1)),
        Story.advance("2 minutes"),
        Story.sweepLimits(),
        ...Story.turnStarts(t1, /Continue where you left off/),
        hitsLimit(t1, resetInMs),
        Story.sweepLimits(),
        Story.sweepLimits(),
      ]),
      Story.advance("30 days"),
      Story.sweepLimits(),
      Story.runs(t1, failed(7)),
      waitIs(t1, "home", false),
      Story.projection(t1, ({ thread }) => assert.isTrue(thread.limitRecovery?.gaveUp)),
    );
  });

  it.effect("goes on by itself when the limit ended while the server was down", () => {
    const story = makeStory("over");
    const t1 = Thread.ref("switch-over");
    return story(
      Story.runningTurn(t1, "active"),
      hitsLimit(t1, HOUR),
      Story.advance("2 hours"),
      Story.reconcile("startup", { abortInFlightCalls: true }),
      Story.sweepLimits(),
      Story.sweepLimits(),
      ...Story.turnStarts(t1, /Continue where you left off/),
      rowsAre(t1, []),
      Story.sweepLimits(),
      Story.runs(t1, ["failed", "running"]),
    );
  });

  describe("with one account", () => {
    const alone = (name: string, settings: StoryOptions["settings"] = {}) =>
      makeStory(`alone-${name}`, settings, { claude: ["home"] });
    const goesOn = (thread: ThreadId) => Story.turnStarts(thread, /Continue where you left off/);

    it.effect("starts the chats that waited for one reset one after the other", () => {
      const story = alone("queue");
      const chats = ["a", "b", "c"].map((name) => Thread.ref(`alone-queue-${name}`));
      const [first, second, third] = chats as [ThreadId, ThreadId, ThreadId];
      return story(
        ...chats.map((chat) => Story.runningTurn(chat, "active")),
        ...chats.map((chat) => hitsLimit(chat, 72 * HOUR)),
        Story.sweepLimits(),
        Story.reconcile("startup"),
        Story.advance("71 hours"),
        Story.sweepLimits(),
        ...chats.map((chat) => Story.runs(chat, ["failed"])),
        Story.advance("61 minutes"),
        Story.sweepLimits(),
        ...goesOn(first),
        Story.runs(second, ["failed", "starting"]),
        Story.runs(third, ["failed", "starting"]),
        // The limit is back, so the others wait for the new reset without asking the provider.
        hitsLimit(first, 5 * HOUR),
        Story.runs(second, ["failed", "failed"]),
        Story.runs(third, ["failed", "failed"]),
        Story.sweepLimits(),
        Story.advance("301 minutes"),
        Story.sweepLimits(),
        ...goesOn(first),
        Story.runs(second, ["failed", "failed", "starting"]),
        Story.advance("31 seconds"),
        ...goesOn(second),
        Story.advance("2 seconds"),
        ...goesOn(third),
        Story.sweepLimits(),
        ...chats.map((chat) => Story.runs(chat, ["failed", "failed", "running"])),
      );
    });

    it.effect.each(["stop", "write", "archive", "setting"] as const)(
      "does not go on by itself after: %s",
      (what) => {
        const story = alone(what);
        const t1 = Thread.ref("alone-no");
        const { startTurn, unloadThread } = story.providers.home;
        return story(
          Story.runningTurn(t1, "active"),
          hitsLimit(t1, HOUR),
          Story.sweepLimits(),
          Story.projection(t1, ({ thread }) => assert.isTrue(thread.limitRecovery?.autoResume)),
          ...(what === "stop"
            ? [Story.when(Thread.stop(t1))]
            : what === "write"
              ? [
                  Story.when(Thread.send(t1, "something else")),
                  Story.call(startTurn, { threadId: t1, text: /something else/ }),
                  Story.succeed(startTurn),
                  Story.emit(Provider.turnRunning(t1)),
                  Story.emit(Provider.turnCompleted(t1)),
                ]
              : what === "archive"
                ? [
                    Story.when(Thread.archive(t1)),
                    Story.call(unloadThread, { threadId: t1 }),
                    Story.succeed(unloadThread),
                    Story.when(Thread.unarchive(t1)),
                  ]
                : [Story.settings({ autoResumeLimitedThreads: false }), Story.sweepLimits()]),
          Story.advance("2 hours"),
          Story.sweepLimits(),
          Story.sweepLimits(),
          Story.runs(t1, what === "write" ? ["failed", "completed"] : ["failed"]),
        );
      },
    );

    it.effect("goes on once when the server dies while the chat goes on", () => {
      const story = alone("killed");
      const t1 = Thread.ref("alone-killed");
      return story(
        Story.runningTurn(t1, "active"),
        hitsLimit(t1, HOUR),
        Story.sweepLimits(),
        Story.advance("61 minutes"),
        Story.sweepLimits(),
        Story.call(story.providers.home.startTurn, { threadId: t1 }),
        Story.reconcile("startup", { abortInFlightCalls: true }),
        Story.advance("5 seconds"),
        Story.sweepLimits(),
        ...Story.turnStarts(t1, /./),
        Story.advance("1 minute"),
        Story.sweepLimits(),
        Story.emit(Provider.turnCompleted(t1)),
        Story.sweepLimits(),
        Story.projection(t1, ({ runs }) =>
          assert.lengthOf(
            runs.filter((run) => run.status === "completed"),
            1,
          ),
        ),
      );
    });
  });

  it.effect("still knows the accounts a turn used up after a restart", () => {
    const story = makeStory("restart-used");
    const t1 = Thread.ref("switch-restart-used");
    return story(
      Story.runningTurn(t1, "active"),
      hitsLimit(t1, HOUR),
      Story.sweepLimits(),
      ...goesOnWith(t1, story.providers.work, story.providers.home),
      Story.reconcile("startup", { abortInFlightCalls: true }),
      Story.advance("5 seconds"),
      ...Story.turnStarts(t1, /./, { provider: story.providers.work }),
      // Home has reset by now, but this turn already used it.
      Story.advance("2 hours"),
      hitsLimit(t1, HOUR),
      Story.sweepLimits(),
      ...goesOnWith(t1, story.providers.spare, story.providers.work),
    );
  });

  it.effect.each(["archive", "settle"] as const)(
    "leaves a delegated chat alone when its parent is gone: %s",
    (end) => {
      const story = makeStory(`abandoned-${end}`);
      const parent = Thread.ref("switch-gone-parent");
      const child = Thread.ref("switch-gone-child");
      return story(
        Story.runningTurn(parent, "coordinate"),
        Story.when(
          Thread.delegate(parent, "review it", { as: child, completionWake: "settled_only" }),
        ),
        ...Story.turnStarts(child, /review it/),
        Story.emit(Provider.turnCompleted(parent)),
        hitsLimit(child),
        ...Story.turnStarts(parent, /./),
        Story.emit(Provider.turnCompleted(parent)),
        Story.when(Thread[end](parent)),
        Story.call(story.providers.home.unloadThread, { threadId: parent }),
        Story.succeed(story.providers.home.unloadThread),
        Story.sweepLimits(),
        Story.runs(child, ["failed"]),
        rowsAre(child, []),
      );
    },
  );

  it.effect("stops a waiting delegated chat with its parent", () => {
    const story = makeStory("stop-parent", { snoozeLimitedThreads: true });
    const parent = Thread.ref("switch-stop-parent");
    const child = Thread.ref("switch-stop-child");
    return story(
      Story.account("work", { enabled: false }),
      Story.account("spare", { enabled: false }),
      Story.runningTurn(parent, "coordinate"),
      Story.when(Thread.delegate(parent, "review it", { as: child, completionWake: "always" })),
      ...Story.turnStarts(child, /review it/),
      hitsLimit(child, HOUR),
      Story.call(story.providers.home.steerTurn, { threadId: parent, text: /limit reached/ }),
      Story.succeed(story.providers.home.steerTurn),
      Story.sweepLimits(),
      Story.sweepLimits(),
      Story.when(Thread.resumeWait(child, true)),
      Story.when(Thread.stop(parent)),
      Story.call(story.providers.home.interruptTurn, { threadId: parent }),
      Story.succeed(story.providers.home.interruptTurn),
      Story.emit(Provider.turnInterrupted(parent)),
      Story.advance("2 hours"),
      Story.sweepLimits(),
      Story.runs(child, ["failed"]),
    );
  });
});
