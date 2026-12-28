import { assert, describe, it } from "@effect/vitest";
import { ProviderDriverKind, ProviderInstanceId, type ThreadId } from "@concordia/contracts";
import { makeProviderFailure } from "@concordia/provider-core/server/failure";
import * as Effect from "effect/Effect";

import { Provider, Story, type StoryOptions, Thread } from "../testkit/story/Story.ts";

describe("Spec: Provider Sessions", () => {
  it.effect("resumes a thread natively again after its next turn start fails", () => {
    const story = Story.make({
      name: "session-resume-after-start-failure",
      providers: {
        codex: { driver: "codex", scriptResumeThread: true },
      },
    });
    const t1 = Thread.ref("resume-after-start-fail");
    return story(
      Story.runningTurn(t1, "first"),
      Story.emit(Provider.turnCompleted(t1)),

      // Second turn fails to start without closing the session; third turn must resume natively again.
      Story.when(Thread.send(t1, "second")),
      Story.call(Provider.startTurn, { threadId: t1, text: "second" }),
      Story.fail(Provider.startTurn, Provider.startError("transient start failure")),
      Story.runs(t1, ["completed", "failed"]),

      Story.when(Thread.send(t1, "third")),
      Story.call(Provider.resumeThread, { threadId: t1 }),
      Story.succeed(Provider.resumeThread),
      Story.call(Provider.startTurn, { threadId: t1, text: /third/ }),
      Story.succeed(Provider.startTurn),
      Story.emit(Provider.turnRunning(t1)),
      Story.emit(Provider.turnCompleted(t1)),
      Story.runs(t1, ["completed", "failed", "completed"]),
    );
  });

  it.effect("fails a turn whose provider retry stalls past 15 minutes plus retry delay", () => {
    const story = Story.make({ name: "session-retry-stall" });
    const t1 = Thread.ref("retry-stall");
    const t2 = Thread.ref("retry-stall-other");
    const failure = makeProviderFailure({
      message: "Rate limit exceeded",
      code: "rate_limited",
      class: "usage_limit",
      retryable: true,
    });
    const retry = { attempt: 2, maxAttempts: 5, retryDelayMs: 60_000 };
    return story(
      Story.runningTurn(t1, "first"),
      Story.runningTurn(t2, "sibling"),
      Story.emit(
        Provider.turnItem(t1, {
          id: "retry-1",
          type: "error",
          status: "running",
          failure,
          retry,
        }),
      ),

      // 15 minutes is still within the 15m + 60s stall window.
      Story.advance("15 minutes"),
      // Activity on t1 proves the provider is alive and resets the stall window.
      Story.emit(
        Provider.turnItem(t1, {
          id: "compaction-1",
          type: "compaction",
          driver: ProviderDriverKind.make("codex"),
          status: "running",
        }),
      ),
      Story.advance("1 minute"),
      // Activity on another thread does not reset t1's stall window.
      Story.emit(
        Provider.turnItem(t2, {
          id: "compaction-other",
          type: "compaction",
          driver: ProviderDriverKind.make("codex"),
          status: "running",
        }),
      ),
      Story.advance("15 minutes"),
      // Crossing 15m + 60s triggers the watchdog interrupt and fails the stalled turn.
      Story.advance("1 minute"),
      Story.call(Provider.interruptTurn, { threadId: t1 }),
      Story.succeed(Provider.interruptTurn),
      Story.emit(
        Provider.turnItem(t1, {
          id: "retry-1",
          type: "error",
          status: "interrupted",
          failure,
          retry,
        }),
      ),
      Story.emit(Provider.noWait(Provider.turnInterrupted(t1))),
      Story.emit(Provider.turnCompleted(t2)),

      Story.runs(t1, ["failed"]),
      Story.runs(t2, ["completed"]),
      Story.projection(t1, (p) => {
        const errorItem = p.turnItems.find((item) => item.type === "error");
        assert.isDefined(errorItem);
        assert.equal(errorItem.status, "failed");
        assert.equal(errorItem.failure.code, "rate_limited");
        assert.equal(errorItem.failure.retryable, false);
        assert.deepEqual(errorItem.retry, retry);
      }),
    );
  });

  describe("while the next message is typed", () => {
    /** One process per chat, as Claude has, that closes after two idle minutes. */
    const typedStory = (name: string, options: Pick<StoryOptions, "availableMemoryBytes"> = {}) => {
      const account = {
        driver: "claudeAgent",
        startsBeforeMessage: true,
        scriptOpenSession: true,
        capabilities: { sessions: { supportsMultipleProviderThreadsPerSession: false } },
      } as const;
      return Story.make({
        name: `session-typed-${name}`,
        providers: { home: account, work: account },
        ...options,
      });
    };
    type TypedStory = ReturnType<typeof typedStory>;
    const idleChat = (story: TypedStory, thread: ThreadId) => [
      Story.when(Thread.create(thread)),
      Story.when(Thread.send(thread, "first")),
      Story.call(story.providers.home.openSession, { threadId: thread }),
      Story.succeed(story.providers.home.openSession),
      ...Story.turnStarts(thread, "first"),
      Story.emit(Provider.turnCompleted(thread)),
      Story.advance("3 minutes"),
    ];

    it.effect("a message sent during the start joins it, and an unused agent goes idle", () => {
      const story = typedStory("join");
      const { openSession } = story.providers.home;
      const t1 = Thread.ref("typed-join");
      return story(
        ...idleChat(story, t1),
        Story.types(t1),
        Story.call(openSession, { threadId: t1 }),
        Story.when(Thread.send(t1, "second")),
        // Still the one start: a second would be an unanswered call here.
        Story.types(t1),
        Story.succeed(openSession),
        ...Story.turnStarts(t1, "second"),
        Story.emit(Provider.turnCompleted(t1)),
        Story.advance("3 minutes"),

        Story.types(t1),
        Story.call(openSession, { threadId: t1 }),
        Story.succeed(openSession),
        Story.advance("3 minutes"),
        Story.when(Thread.send(t1, "third")),
        Story.call(openSession, { threadId: t1 }),
        Story.succeed(openSession),
        ...Story.turnStarts(t1, "third"),
        Story.emit(Provider.turnCompleted(t1)),
      );
    });

    it.effect("a message goes to the account and mode picked after typing", () => {
      const story = typedStory("account");
      const { home, work } = story.providers;
      const t1 = Thread.ref("typed-account");
      return story(
        ...idleChat(story, t1),
        Story.types(t1),
        Story.call(home.openSession, { threadId: t1 }),
        Story.succeed(home.openSession),
        Story.when(Thread.setRuntimeMode(t1, "approval-required")),
        Story.when(
          Thread.send(t1, "second", {
            modelSelection: { instanceId: ProviderInstanceId.make("work"), model: "test-model" },
          }),
        ),
        Story.call(work.openSession, { threadId: t1 }),
        Story.succeed(work.openSession),
        Story.call(work.startTurn, {
          threadId: t1,
          text: /second/,
          runtimeMode: "approval-required",
        }),
        Story.succeed(work.startTurn),
        Story.emit(Provider.turnRunning(t1)),
        Story.emit(Provider.turnCompleted(t1)),
      );
    });

    it.effect("a failed start leaves no trace and the message starts its own agent", () => {
      const story = typedStory("failure");
      const { openSession } = story.providers.home;
      const t1 = Thread.ref("typed-failure");
      return story(
        ...idleChat(story, t1),
        Story.types(t1),
        Story.call(openSession, { threadId: t1 }),
        Story.fail(openSession, Provider.openSessionError("spawn failed")),
        Story.runs(t1, ["completed"]),
        Story.shell(t1, (shell) => assert.isNull(shell.lastErrorClass ?? null)),
        Story.when(Thread.send(t1, "second")),
        Story.call(openSession, { threadId: t1 }),
        Story.succeed(openSession),
        ...Story.turnStarts(t1, "second"),
        Story.emit(Provider.turnCompleted(t1)),
      );
    });

    it.effect("starts nothing for a chat that cannot simply go on", () => {
      const story = typedStory("refused");
      const archived = Thread.ref("typed-archived");
      const running = Thread.ref("typed-running");
      const limited = Thread.ref("typed-limited");
      const { openSession } = story.providers.home;
      return story(
        ...idleChat(story, archived),
        ...idleChat(story, limited),
        Story.when(Thread.archive(archived)),
        Story.types(archived),

        Story.when(Thread.send(limited, "second")),
        Story.call(openSession, { threadId: limited }),
        Story.succeed(openSession),
        ...Story.turnStarts(limited, "second"),
        Story.types(limited),
        Story.emit(
          Provider.turnFailed(limited, { message: "Limit reached.", class: "usage_limit" }),
        ),
        Story.advance("3 minutes"),
        Story.types(limited),

        // Another account's agent is the message's to start.
        ...idleChat(story, running),
        Story.types(running, {
          modelSelection: { instanceId: ProviderInstanceId.make("work"), model: "test-model" },
        }),
      );
    });

    it.effect("keeps at most three unused agents, and none when memory is low", () => {
      const story = typedStory("limit");
      const { openSession } = story.providers.home;
      const chats = [1, 2, 3, 4].map((n) => Thread.ref(`typed-limit-${n}`));
      const low = typedStory("memory", { availableMemoryBytes: 1024 ** 3 });
      const t1 = Thread.ref("typed-memory");
      return Effect.andThen(
        story(
          ...chats.flatMap((thread) => idleChat(story, thread)),
          ...chats
            .slice(0, 3)
            .flatMap((thread) => [
              Story.types(thread),
              Story.call(openSession, { threadId: thread }),
              Story.succeed(openSession),
            ]),
          Story.types(chats[3]!),
          Story.advance("3 minutes"),
          Story.types(chats[3]!),
          Story.call(openSession, { threadId: chats[3]! }),
          Story.succeed(openSession),
        ),
        low(...idleChat(low, t1), Story.types(t1)),
      );
    });
  });
});
