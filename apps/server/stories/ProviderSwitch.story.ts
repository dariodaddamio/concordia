import { assert, describe, it } from "@effect/vitest";
import {
  type OrchestrationV2TurnItem,
  ProviderDriverKind,
  ProviderInstanceId,
  ScheduledTaskId,
  type ServerSettings,
  RuntimeRequestId,
} from "@concordia/contracts";
import { Provider, Story, Thread } from "../testkit/story/Story.ts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Ref from "effect/Ref";

describe("Spec: Provider Switch & Context Handoff", () => {
  const codexModel = {
    instanceId: ProviderInstanceId.make("codex"),
    model: "gpt-5.4",
  };
  const claudeModel = {
    instanceId: ProviderInstanceId.make("claude"),
    model: "claude-sonnet-4-6",
  };

  const story = Story.make({
    name: "provider-switch",
    defaultModel: codexModel,
    providers: {
      codex: { driver: "codex" },
      claude: { driver: "claudeAgent" },
    },
  });
  const { codex, claude } = story.providers;

  it.effect("keeps the scheduled question through a refused reply until acceptance", () => {
    const t = Thread.ref("scheduled-question");
    return story(
      Story.runningTurn(t, "Check the draft"),
      Story.emit(Provider.assistantMessage(t, "Should I publish the draft?")),
      Story.emit(Provider.turnCompleted(t)),
      Story.when(
        Thread.send(t, "Check the build", {
          freshContext: true,
          scheduledTaskId: ScheduledTaskId.make("task:build"),
        }),
      ),
      Story.turnStarts(t, /Check the build/),
      Story.emit(Provider.assistantMessage(t, "Should I retry the build?")),
      Story.emit(Provider.turnCompleted(t)),
      Story.when(Thread.send(t, "yes")),
      Story.call(codex.startTurn, {
        threadId: t,
        text: /Should I retry the build\?[\s\S]*User message:\nyes$/,
      }),
      Story.fail(
        codex.startTurn,
        Provider.startError("rate limit exceeded", { refusedBeforePrompt: true }),
      ),
      Story.runs(t, ["completed", "completed", "failed"]),
      Story.when(Thread.send(t, "yes")),
      Story.turnStarts(t, /Should I retry the build\?[\s\S]*yes$/),
      Story.emit(Provider.assistantMessage(t, "Which action do you mean?")),
      Story.emit(Provider.turnCompleted(t)),
      Story.when(Thread.send(t, "Retry the build")),
      Story.turnStarts(t, "Retry the build"),
      Story.emit(Provider.turnCompleted(t)),
      Story.projection(t, ({ runs }) => {
        assert.notEqual(runs[0]?.providerThreadId, runs[1]?.providerThreadId);
        assert.equal(runs[0]?.providerThreadId, runs[2]?.providerThreadId);
        assert.equal(runs[0]?.providerThreadId, runs[3]?.providerThreadId);
        assert.equal(runs[0]?.providerThreadId, runs[4]?.providerThreadId);
      }),
    );
  });

  it.effect("hands conversation context to the new provider and back again across switches", () => {
    const t1 = Thread.ref("round-trip-switch");
    return story(
      Story.runningTurn(t1, "investigate memory leak"),
      Story.emit(Provider.assistantMessage(t1, "Found leak in cache.ts")),
      Story.emit(Provider.turnCompleted(t1)),

      // Switch Codex -> Claude: old Codex thread unloads, Claude receives the Codex handoff context.
      Story.when(Thread.switchProvider(t1, claudeModel)),
      Story.when(Thread.send(t1, "patch cache.ts")),
      Story.call(codex.unloadThread, { threadId: t1 }),
      Story.succeed(codex.unloadThread),
      Story.turnStarts(t1, /Found leak in cache\.ts[\s\S]*patch cache\.ts/, {
        provider: claude,
        model: "claude-sonnet-4-6",
      }),
      Story.emit(Provider.assistantMessage(t1, "Patched cache.ts cleanly")),
      Story.emit(Provider.turnCompleted(t1)),

      // Switch Claude -> Codex: Claude unloads, Codex receives Claude's summary.
      Story.when(Thread.switchProvider(t1, codexModel)),
      Story.when(Thread.send(t1, "verify patch")),
      Story.call(claude.unloadThread, { threadId: t1 }),
      Story.succeed(claude.unloadThread),
      Story.turnStarts(t1, /Patched cache\.ts cleanly[\s\S]*verify patch/, {
        provider: codex,
        model: "gpt-5.4",
      }),
      Story.emit(Provider.turnCompleted(t1)),
      Story.runs(t1, ["completed", "completed", "completed"]),
    );
  });

  it.effect(
    "finishes earlier queued turns on the current provider before handing context to a switched queued turn",
    () => {
      const t1 = Thread.ref("queued-before-switch");
      return story(
        Story.runningTurn(t1, "codex turn 1"),
        Story.when(Thread.queue(t1, "codex turn 2")),
        Story.when(Thread.queue(t1, "claude turn 3", { modelSelection: claudeModel })),
        Story.runs(t1, ["running", "queued", "queued"]),

        // Turn 1 completes -> turn 2 still runs on Codex first.
        Story.emit(Provider.assistantMessage(t1, "codex answer 1")),
        Story.emit(Provider.turnCompleted(t1)),
        Story.turnStarts(t1, "codex turn 2", { provider: codex }),
        Story.emit(Provider.assistantMessage(t1, "codex answer 2")),
        Story.emit(Provider.turnCompleted(t1)),

        // Only after Codex finishes both turns does Codex unload and hand full context to Claude.
        Story.call(codex.unloadThread, { threadId: t1 }),
        Story.succeed(codex.unloadThread),
        Story.turnStarts(t1, /codex answer 2[\s\S]*claude turn 3/, {
          provider: claude,
          model: "claude-sonnet-4-6",
        }),
        Story.emit(Provider.turnCompleted(t1)),
        Story.runs(t1, ["completed", "completed", "completed"]),
      );
    },
  );

  it.effect(
    "changes the runtime mode during a run when only another provider's idle session detaches",
    () => {
      let claudeBusy = true;
      const fixedModeClaude = Story.make({
        name: "provider-switch-fixed-mode-claude",
        defaultModel: claudeModel,
        providers: {
          claude: {
            driver: "claudeAgent",
            capabilities: {
              sessions: {
                supportsRuntimeModeSwitchInSession: false,
                supportsMultipleProviderThreadsPerSession: false,
              },
            },
            hasPendingBackgroundWork: Effect.sync(() => claudeBusy),
          },
          codex: { driver: "codex" },
        },
      });
      const t1 = Thread.ref("runtime-mode-other-session");
      return fixedModeClaude(
        Story.runningTurn(t1, "claude turn 1"),
        Story.when(Thread.queue(t1, "codex turn 2", { modelSelection: codexModel })),
        // Claude's background work keeps its session bound while the queued handoff runs Codex.
        Story.emit(Provider.turnCompleted(t1)),
        Story.turnStarts(t1, /codex turn 2/, { provider: fixedModeClaude.providers.codex }),
        Story.projection(t1, () => {
          claudeBusy = false;
        }),
        Story.when(Thread.setRuntimeMode(t1, "approval-required")),
        Story.projection(t1, (p) => assert.equal(p.thread.runtimeMode, "approval-required")),
        Story.emit(Provider.turnCompleted(t1)),
        Story.runs(t1, ["completed", "completed"]),
      );
    },
  );

  it.effect(
    "starts a clean context boundary on freshContext and never leaks earlier runs to a later provider",
    () => {
      const t1 = Thread.ref("fresh-context-boundary");
      return story(
        Story.runningTurn(t1, "secret earlier turn"),
        Story.emit(Provider.assistantMessage(t1, "TOP_SECRET_EARLIER_CONTEXT")),
        Story.emit(Provider.turnCompleted(t1)),

        // Fresh context starts a clean boundary on Codex.
        Story.when(Thread.send(t1, "clean slate task", { freshContext: true })),
        Story.turnStarts(t1, "clean slate task", { provider: codex }),
        Story.emit(Provider.assistantMessage(t1, "Fresh answer only")),
        Story.emit(Provider.turnCompleted(t1)),

        // Switching to Claude after freshContext unloads both Codex threads and hands only post-boundary context.
        Story.when(Thread.switchProvider(t1, claudeModel)),
        Story.when(Thread.send(t1, "continue after fresh")),
        Story.call(codex.unloadThread, { threadId: t1 }),
        Story.succeed(codex.unloadThread),
        Story.call(codex.unloadThread, { threadId: t1 }),
        Story.succeed(codex.unloadThread),
        Story.turnStarts(t1, /Fresh answer only[\s\S]*continue after fresh/, { provider: claude }),
        Story.emit(Provider.turnCompleted(t1)),
        Story.projection(t1, (p) => {
          const handoff = p.contextHandoffs.at(-1);
          assert.isDefined(handoff);
          assert.notInclude(handoff.summaryText, "TOP_SECRET_EARLIER_CONTEXT");
        }),
      );
    },
  );

  it.effect(
    "applies a same-provider model change on the next turn without unloading the thread",
    () => {
      const t1 = Thread.ref("same-provider-model-change");
      const nextCodexModel = {
        instanceId: ProviderInstanceId.make("codex"),
        model: "gpt-5.4-mini",
      };
      return story(
        Story.runningTurn(t1, "first"),
        Story.emit(Provider.turnCompleted(t1)),

        Story.when(Thread.setModel(t1, nextCodexModel)),
        Story.when(Thread.send(t1, "second on mini")),
        Story.turnStarts(t1, "second on mini", { provider: codex, model: "gpt-5.4-mini" }),
        Story.emit(Provider.turnCompleted(t1)),
        Story.runs(t1, ["completed", "completed"]),
      );
    },
  );
});

describe("Spec: Turn Lifecycle, Runtime Requests & Provider Switch", () => {
  const story = Story.make({
    name: "turn-lifecycle",
    providers: {
      codex: { driver: "codex" },
      claude: { driver: "claudeAgent" },
    },
  });
  const { codex, claude } = story.providers;

  it.effect("routes the next turn to the new provider after provider.switch", () => {
    const t1 = Thread.ref("provider-switch");
    const claudeModel = {
      instanceId: ProviderInstanceId.make("claude"),
      model: "claude-sonnet-4-6",
    };
    return story(
      Story.runningTurn(t1, "start on codex"),
      Story.emit(Provider.assistantMessage(t1, "Codex reply")),
      Story.emit(Provider.turnCompleted(t1)),
      Story.runs(t1, ["completed"]),

      // Switch thread to Claude: old Codex thread unloads, then the next turn routes to Claude.
      Story.when(Thread.switchProvider(t1, claudeModel)),
      Story.when(Thread.send(t1, "continue on claude")),
      Story.call(codex.unloadThread, { threadId: t1 }),
      Story.succeed(codex.unloadThread),

      // Specifically assert Claude (and NOT Codex) receives the new turn with handoff context.
      Story.turnStarts(t1, /continue on claude/, { provider: claude, model: "claude-sonnet-4-6" }),
      Story.emit(Provider.turnCompleted(t1)),
      Story.runs(t1, ["completed", "completed"]),
    );
  });
});

/**
 * High-consequence regression guards migrated from legacy ProviderSwitch & ThreadFork suites.
 */
describe("Regressions: Provider Switch & Fork Recovery", () => {
  const codexModel = {
    instanceId: ProviderInstanceId.make("codex"),
    model: "gpt-5.4",
  };
  const claudeModel = {
    instanceId: ProviderInstanceId.make("claude"),
    model: "claude-sonnet-4-6",
  };

  const story = Story.make({
    name: "provider-switch-fork-regressions",
    defaultModel: codexModel,
    providers: {
      codex: { driver: "codex" },
      claude: { driver: "claudeAgent" },
    },
  });
  const { codex, claude } = story.providers;

  it.effect(
    "[PR #40670] preserves handoff context on the next turn when the first switched turn fails",
    () => {
      const t1 = Thread.ref("failed-first-handoff");
      return story(
        Story.runningTurn(t1, "analyze bug"),
        Story.emit(Provider.assistantMessage(t1, "ROOT_CAUSE_XYZ")),
        Story.emit(Provider.turnCompleted(t1)),

        Story.when(Thread.switchProvider(t1, claudeModel)),
        Story.when(Thread.send(t1, "fix xyz")),
        Story.call(codex.unloadThread, { threadId: t1 }),
        Story.succeed(codex.unloadThread),

        // First Claude turn fails before the provider accepts the prompt.
        Story.call(claude.startTurn, { threadId: t1, text: /ROOT_CAUSE_XYZ[\s\S]*fix xyz/ }),
        Story.fail(
          claude.startTurn,
          Provider.startError("rate limit exceeded", { refusedBeforePrompt: true }),
        ),
        Story.runs(t1, ["completed", "failed"]),

        // Retry on Claude still receives the Codex handoff context.
        Story.when(Thread.send(t1, "retry fix xyz")),
        Story.turnStarts(t1, /ROOT_CAUSE_XYZ[\s\S]*retry fix xyz/, { provider: claude }),
        Story.emit(Provider.turnCompleted(t1)),
        Story.runs(t1, ["completed", "failed", "completed"]),
      );
    },
  );

  it.effect(
    "[#22748] does not corrupt an active run when provider.switch is sent while a turn is running",
    () => {
      const t1 = Thread.ref("switch-while-running");
      return story(
        Story.runningTurn(t1, "still working on codex"),

        // Switching while a run is active is rejected rather than corrupting the live session.
        Story.when(Thread.switchProvider(t1, claudeModel)),
        Story.rejected("OrchestratorProviderSelectionBusyError"),

        Story.emit(Provider.turnCompleted(t1)),
        Story.runs(t1, ["completed"]),
      );
    },
  );

  it.effect(
    "[#58695] a provider another one compacted past starts a new session from the full handoff",
    () => {
      const t1 = Thread.ref("switch-back-after-compaction");
      return story(
        Story.runningTurn(t1, "read the big file"),
        Story.emit(Provider.assistantMessage(t1, "CODEX_FIRST_ANSWER")),
        Story.emit(Provider.turnCompleted(t1)),

        Story.when(Thread.switchProvider(t1, claudeModel)),
        Story.when(Thread.send(t1, "continue on claude")),
        Story.call(codex.unloadThread, { threadId: t1 }),
        Story.succeed(codex.unloadThread),
        Story.turnStarts(t1, /CODEX_FIRST_ANSWER[\s\S]*continue on claude/, { provider: claude }),
        Story.emit(
          Provider.turnItem(t1, {
            id: "compaction-claude",
            type: "compaction",
            driver: ProviderDriverKind.make("claudeAgent"),
            status: "completed",
          }),
        ),
        Story.emit(Provider.assistantMessage(t1, "CLAUDE_AFTER_COMPACTION")),
        Story.emit(Provider.turnCompleted(t1)),

        // Codex's own session still holds what Claude compacted away, so it is not resumed.
        Story.when(Thread.switchProvider(t1, codexModel)),
        Story.when(Thread.send(t1, "back on codex")),
        Story.call(claude.unloadThread, { threadId: t1 }),
        Story.succeed(claude.unloadThread),
        Story.turnStarts(
          t1,
          /CODEX_FIRST_ANSWER[\s\S]*CLAUDE_AFTER_COMPACTION[\s\S]*back on codex/,
          {
            provider: codex,
          },
        ),
        Story.emit(Provider.turnCompleted(t1)),
        Story.projection(t1, (p) => {
          const runs = p.runs.toSorted((left, right) => left.ordinal - right.ordinal);
          assert.notEqual(runs[2]?.providerThreadId, runs[0]?.providerThreadId);
          assert.equal(p.contextHandoffs.at(-1)?.strategy, "full_thread_summary");
        }),
      );
    },
  );

  it.effect(
    "[#58695] a compaction inside a fresh-session schedule run leaves the other provider's session resumable",
    () => {
      const t1 = Thread.ref("scheduled-compaction-switch-back");
      return story(
        Story.runningTurn(t1, "read the big file"),
        Story.emit(Provider.assistantMessage(t1, "CODEX_FIRST_ANSWER")),
        Story.emit(Provider.turnCompleted(t1)),

        Story.when(Thread.switchProvider(t1, claudeModel)),
        Story.when(Thread.send(t1, "continue on claude")),
        Story.call(codex.unloadThread, { threadId: t1 }),
        Story.succeed(codex.unloadThread),
        Story.turnStarts(t1, /CODEX_FIRST_ANSWER[\s\S]*continue on claude/, { provider: claude }),
        Story.emit(Provider.assistantMessage(t1, "CLAUDE_ANSWER")),
        Story.emit(Provider.turnCompleted(t1)),

        // The schedule's side conversation compacts; neither ordinary session did.
        Story.when(
          Thread.send(t1, "Check the build", {
            freshContext: true,
            scheduledTaskId: ScheduledTaskId.make("task:build"),
          }),
        ),
        Story.turnStarts(t1, /Check the build/, { provider: claude }),
        Story.emit(
          Provider.turnItem(t1, {
            id: "compaction-scheduled",
            type: "compaction",
            driver: ProviderDriverKind.make("claudeAgent"),
            status: "completed",
          }),
        ),
        Story.emit(Provider.turnCompleted(t1)),

        Story.when(Thread.switchProvider(t1, codexModel)),
        Story.when(Thread.send(t1, "back on codex")),
        Story.call(claude.unloadThread, { threadId: t1 }),
        Story.succeed(claude.unloadThread),
        Story.call(claude.unloadThread, { threadId: t1 }),
        Story.succeed(claude.unloadThread),
        Story.turnStarts(t1, /back on codex/, { provider: codex }),
        Story.emit(Provider.turnCompleted(t1)),
        Story.projection(t1, (p) => {
          const runs = p.runs.toSorted((left, right) => left.ordinal - right.ordinal);
          assert.equal(runs[3]?.providerThreadId, runs[0]?.providerThreadId);
        }),
      );
    },
  );

  it.effect(
    "[#58695] queued turns reserved before and after another provider's compaction share one new session",
    () => {
      const t1 = Thread.ref("queued-across-compaction");
      return story(
        Story.runningTurn(t1, "first on codex"),
        Story.emit(Provider.assistantMessage(t1, "CODEX_FIRST_ANSWER")),
        Story.emit(Provider.turnCompleted(t1)),

        Story.when(Thread.switchProvider(t1, claudeModel)),
        Story.when(Thread.send(t1, "long claude turn")),
        Story.call(codex.unloadThread, { threadId: t1 }),
        Story.succeed(codex.unloadThread),
        Story.turnStarts(t1, /long claude turn/, { provider: claude }),

        // Reserved on Codex's old session, then Claude compacts, then a second Codex turn queues.
        Story.when(Thread.queue(t1, "remember code 7319", { modelSelection: codexModel })),
        Story.emit(
          Provider.turnItem(t1, {
            id: "compaction-claude",
            type: "compaction",
            driver: ProviderDriverKind.make("claudeAgent"),
            status: "completed",
          }),
        ),
        Story.when(Thread.queue(t1, "what was the code", { modelSelection: codexModel })),
        Story.emit(Provider.assistantMessage(t1, "CLAUDE_AFTER_COMPACTION")),
        Story.emit(Provider.turnCompleted(t1)),

        Story.call(claude.unloadThread, { threadId: t1 }),
        Story.succeed(claude.unloadThread),
        Story.turnStarts(
          t1,
          /CODEX_FIRST_ANSWER[\s\S]*CLAUDE_AFTER_COMPACTION[\s\S]*remember code 7319/,
          {
            provider: codex,
          },
        ),
        Story.emit(Provider.turnCompleted(t1)),
        Story.turnStarts(t1, "what was the code", { provider: codex }),
        Story.emit(Provider.turnCompleted(t1)),
        Story.projection(t1, (p) => {
          const runs = p.runs.toSorted((left, right) => left.ordinal - right.ordinal);
          assert.notEqual(runs[2]?.providerThreadId, runs[0]?.providerThreadId);
          assert.equal(runs[3]?.providerThreadId, runs[2]?.providerThreadId);
          assert.lengthOf(
            p.contextHandoffs.filter((handoff) => handoff.targetRunId === runs[3]?.id),
            0,
          );
        }),
      );
    },
  );

  it.effect(
    "preserves inherited parent history and side-chat context across provider switches, parent rewinds, dropped prompts, forks, and /clear",
    () => {
      const parent = Thread.ref("side-chat-switch-parent");
      const side = Thread.ref("side-chat-switch-child");
      const promoted = Thread.ref("side-chat-switch-promoted");
      return story(
        Story.runningTurn(parent, "gather constraints"),
        Story.emit(Provider.assistantMessage(parent, "PARENT_DECISION_ALPHA")),
        Story.emit(Provider.turnCompleted(parent)),

        Story.when(Thread.send(parent, "second parent step")),
        Story.turnStarts(parent, "second parent step"),
        Story.emit(Provider.assistantMessage(parent, "PARENT_TURN_TWO")),
        Story.emit(Provider.turnCompleted(parent)),

        // Side chat forks natively on Codex and keeps parent rows out of its own timeline.
        Story.when(Thread.fork(parent, side, { sideChat: true })),
        Story.when(Thread.send(side, "check side detail")),
        Story.call(codex.forkThread, { threadId: side }),
        Story.succeed(codex.forkThread),
        Story.turnStarts(
          side,
          /You are in a side chat beside the main thread\.[\s\S]*check side detail/,
        ),
        Story.emit(Provider.assistantMessage(side, "SIDE_ANSWER_BETA")),
        Story.emit(Provider.turnCompleted(side)),
        Story.projection(side, (p) => {
          assert.isFalse(p.visibleTurnItems.some((row) => row.visibility === "inherited"));
        }),

        // Rewinding the parent after the side chat forked must not drop the inherited parent run.
        Story.when(Thread.rollback(parent, 1, { restoreFiles: false })),
        Story.call(codex.rollbackThread, { threadId: parent }),
        Story.succeed(codex.rollbackThread),

        // A scheduled fresh-session run must not act as a /clear boundary or block side-chat
        // handoff redelivery when the side chat later switches providers.
        Story.when(
          Thread.send(side, "scheduled side check", {
            freshContext: true,
            scheduledTaskId: ScheduledTaskId.make("task:side-check"),
          }),
        ),
        Story.turnStarts(side, /scheduled side check/),
        Story.emit(Provider.assistantMessage(side, "SCHEDULED_SIDE_OK")),
        Story.emit(Provider.turnCompleted(side)),

        // Switching the side chat to Claude defers side-chat framing across a leading slash command
        // and hands over parent history, side chat turns, and framing on the first real prompt.
        Story.when(Thread.switchProvider(side, claudeModel)),
        Story.when(Thread.send(side, "/status")),
        Story.call(codex.unloadThread, { threadId: side }),
        Story.succeed(codex.unloadThread),
        Story.call(codex.unloadThread, { threadId: side }),
        Story.succeed(codex.unloadThread),
        Story.turnStarts(side, "/status", { provider: claude }),
        Story.emit(Provider.turnCompleted(side)),
        Story.projection(side, (p) => {
          const manual = p.contextHandoffs.find((h) => h.strategy === "manual_context");
          assert.isDefined(manual);
          assert.isUndefined(manual!.delivery);
        }),

        Story.when(Thread.send(side, "follow up on claude")),
        Story.turnStarts(
          side,
          /^(?=[\s\S]*PARENT_DECISION_ALPHA)(?=[\s\S]*PARENT_TURN_TWO)[\s\S]*SIDE_ANSWER_BETA[\s\S]*You are in a side chat beside the main thread\.[\s\S]*follow up on claude/,
          { provider: claude },
        ),
        // Dropping the switched prompt restores the side-chat context as pending for the next turn.
        Story.emit(Provider.turnInterrupted(side, { promptDropped: true })),
        Story.projection(side, (p) => {
          const manual = p.contextHandoffs.find((h) => h.strategy === "manual_context");
          assert.isDefined(manual);
          assert.isUndefined(manual!.delivery);
        }),

        Story.when(Thread.send(side, "retry on claude")),
        Story.turnStarts(
          side,
          /^(?=[\s\S]*PARENT_DECISION_ALPHA)(?=[\s\S]*PARENT_TURN_TWO)[\s\S]*SIDE_ANSWER_BETA[\s\S]*You are in a side chat beside the main thread\.[\s\S]*retry on claude/,
          { provider: claude },
        ),
        Story.emit(Provider.turnCompleted(side)),

        // Forking the side chat into a regular thread on another provider also keeps parent history.
        Story.when(Thread.fork(side, promoted, { title: "Promoted side chat" })),
        Story.when(Thread.switchProvider(promoted, codexModel)),
        Story.when(Thread.send(promoted, "continue as main thread")),
        Story.turnStarts(
          promoted,
          /^(?=[\s\S]*PARENT_DECISION_ALPHA)(?=[\s\S]*PARENT_TURN_TWO)[\s\S]*SIDE_ANSWER_BETA[\s\S]*continue as main thread/,
          { provider: codex },
        ),
        Story.emit(Provider.turnCompleted(promoted)),

        // /clear retires the active side-chat handoff so fresh context starts cleanly.
        Story.when(Thread.send(side, "fresh start", { freshContext: true })),
        Story.turnStarts(side, "fresh start", { provider: claude }),
        Story.emit(Provider.turnCompleted(side)),
        Story.projection(side, (p) => {
          const manual = p.contextHandoffs.find((h) => h.strategy === "manual_context");
          assert.equal(manual?.status, "superseded");
        }),
      );
    },
  );

  it.effect(
    "preserves inherited parent history when a natively forked side chat rewinds all local turns before switching providers",
    () => {
      const parent = Thread.ref("side-chat-rewind-switch-parent");
      const side = Thread.ref("side-chat-rewind-switch-child");
      return story(
        Story.runningTurn(parent, "gather constraints"),
        Story.emit(Provider.assistantMessage(parent, "PARENT_DECISION_ALPHA")),
        Story.emit(Provider.turnCompleted(parent)),

        Story.when(Thread.fork(parent, side, { sideChat: true })),
        Story.when(Thread.send(side, "first side question")),
        Story.call(codex.forkThread, { threadId: side }),
        Story.succeed(codex.forkThread),
        Story.turnStarts(
          side,
          /You are in a side chat beside the main thread\.[\s\S]*first side question/,
        ),
        Story.emit(Provider.assistantMessage(side, "SIDE_ANSWER_ROLLED_BACK")),
        Story.emit(Provider.turnCompleted(side)),

        // Rewinding the first side-chat message leaves zero non-rolled-back local runs.
        Story.when(Thread.rollback(side, 0, { restoreFiles: false })),
        Story.call(codex.rollbackThread, { threadId: side }),
        Story.succeed(codex.rollbackThread),

        // Switching providers before re-sending must still hand over parent history and side-chat
        // framing without replaying the rolled-back local turn.
        Story.when(Thread.switchProvider(side, claudeModel)),
        Story.when(Thread.send(side, "edited first question on claude")),
        Story.call(codex.unloadThread, { threadId: side }),
        Story.succeed(codex.unloadThread),
        Story.turnStarts(
          side,
          /^(?![\s\S]*SIDE_ANSWER_ROLLED_BACK)[\s\S]*PARENT_DECISION_ALPHA[\s\S]*You are in a side chat beside the main thread\.[\s\S]*edited first question on claude/,
          { provider: claude },
        ),
        Story.emit(Provider.turnCompleted(side)),
      );
    },
  );

  it.effect(
    "preserves inherited parent history when a queued explicit-model provider switch starts after rewinding all local side-chat turns",
    () => {
      const parent = Thread.ref("side-chat-queued-rewind-parent");
      const side = Thread.ref("side-chat-queued-rewind-child");
      return story(
        Story.runningTurn(parent, "gather constraints"),
        Story.emit(Provider.assistantMessage(parent, "PARENT_DECISION_ALPHA")),
        Story.emit(Provider.turnCompleted(parent)),

        Story.when(Thread.fork(parent, side, { sideChat: true })),
        Story.when(Thread.send(side, "first side question")),
        Story.call(codex.forkThread, { threadId: side }),
        Story.succeed(codex.forkThread),
        Story.turnStarts(
          side,
          /You are in a side chat beside the main thread\.[\s\S]*first side question/,
        ),

        // Queue a follow-up with an explicit Claude model selection while Codex is still running.
        Story.when(
          Thread.queue(side, "queued explicit claude question", { modelSelection: claudeModel }),
        ),

        // Stop Codex (holding the queue) and rewind all local turns, leaving the explicit-model
        // queued run intact.
        Story.when(Thread.stop(side)),
        Story.call(codex.interruptTurn, { threadId: side }),
        Story.succeed(codex.interruptTurn),
        Story.emit(Provider.turnInterrupted(side)),
        Story.when(Thread.rollback(side, 0, { restoreFiles: false })),
        Story.call(codex.rollbackThread, { threadId: side }),
        Story.succeed(codex.rollbackThread),

        // Starting the held explicit-model queued run must still hand over inherited parent history
        // and side-chat framing.
        Story.when(Thread.startQueued(side)),
        Story.call(codex.unloadThread, { threadId: side }),
        Story.succeed(codex.unloadThread),
        Story.turnStarts(
          side,
          /PARENT_DECISION_ALPHA[\s\S]*You are in a side chat beside the main thread\.[\s\S]*queued explicit claude question/,
          { provider: claude },
        ),
        Story.emit(Provider.turnCompleted(side)),
      );
    },
  );

  it.effect("keeps an old answer and what the board decided in the map", () => {
    const t = Thread.ref("old-answer");
    const reply = (text: string) => [
      Story.emit(Provider.assistantMessage(t, text)),
      Story.emit(Provider.turnCompleted(t)),
    ];
    return story(
      Story.runningTurn(t, "Plan the export"),
      Story.emit(
        Provider.turnItem(t, {
          type: "user_input_request",
          id: "when",
          status: "completed",
          requestId: RuntimeRequestId.make("request:when"),
          questions: [],
          questionAnswer: {
            requestId: RuntimeRequestId.make("request:when"),
            answers: { when: "Only in January" },
            attachmentsByQuestionId: {},
            questionTextById: { when: "When may the export move?" },
          },
        }),
      ),
      ...reply("Noted"),
      ...["Add the header", "Add the rows", "Add the totals"].flatMap((message) => [
        Story.when(Thread.send(t, message)),
        Story.turnStarts(t, message),
        ...reply("Done"),
      ]),
      Story.when(
        Thread.writeBoard(t, [{ kind: "decision", text: "Which format?", answer: "CSV" }]),
      ),
      Story.when(Thread.send(t, "Add the footer")),
      Story.turnStarts(t, "Add the footer"),
      Story.emit(Provider.contextUsage(t, { usedTokens: 170_000, maxTokens: 200_000 })),
      ...reply("Done"),
      Story.when(Thread.send(t, "Now ship it")),
      Story.turnStarts(
        t,
        /t1 owner's answer: When may the export move\? -> Only in January[\s\S]*decided, on the chat's board: Which format\? -> CSV\n/,
      ),
      Story.emit(Provider.turnCompleted(t)),
    );
  });

  it.effect("starts a fresh session with a map once the context is nearly full", () => {
    const t = Thread.ref("nearly-full");
    let sent = "";
    const mapThenMessage =
      /^# Handoff map[\s\S]*85% full[\s\S]*drops rows of XLSX[\s\S]*- tool mcp__tracker__create_issue\n- answered the owner \(question_board id 2\): Which importer\? -> Ours\n[\s\S]*## Open items[\s\S]*question without an answer \(question_board id 1\): Is CSV safe\?[\s\S]*board: 1 answered, 0 decided[\s\S]*Before you act on a request, search this chat once[\s\S]*User message:\nNow add the header$/;
    // Keeps the prompt the provider got, to compare it with what the chat shows.
    const capture = Object.assign(new RegExp(mapThenMessage), {
      test: (text: string) => {
        sent = text;
        return mapThenMessage.test(text);
      },
    });
    return story(
      Story.runningTurn(t, "Use CSV, the importer drops rows of XLSX"),
      Story.when(
        Thread.writeBoard(t, [
          { text: "Is CSV safe?" },
          { text: "Which importer?", answer: "Ours" },
        ]),
      ),
      Story.emit(
        Provider.turnItem(t, {
          type: "dynamic_tool",
          id: "tracker",
          status: "completed",
          toolName: "mcp__tracker__create_issue",
          input: { title: "Rows are dropped" },
        }),
      ),
      Story.emit(Provider.assistantMessage(t, "Exporting CSV")),
      Story.emit(Provider.contextUsage(t, { usedTokens: 170_000, maxTokens: 200_000 })),
      Story.emit(Provider.turnCompleted(t)),
      Story.when(Thread.send(t, "Now add the header")),
      Story.call(codex.startTurn, { threadId: t, text: capture }),
      Story.succeed(codex.startTurn),
      Story.projection(t, ({ turnItems, providerThreads }) => {
        const shown = turnItems.find((item) => item.type === "handoff");
        assert.isTrue(shown?.type === "handoff" && shown.map?.contextFull === true);
        assert.equal(shown?.type === "handoff" ? shown.map?.usedPercent : undefined, 85);
        assert.equal(`${shown?.summary}\n\nUser message:\nNow add the header`, sent);
        assert.match(providerThreads[0]!.nativeThreadRef!.nativeId!, /:fresh:1$/);
      }),
      Story.emit(Provider.turnRunning(t)),
      Story.emit(Provider.turnCompleted(t)),
      Story.when(Thread.send(t, "And the footer")),
      Story.turnStarts(t, /^And the footer$/),
      Story.emit(Provider.turnCompleted(t)),
    );
  });

  it.effect.each([
    { what: "takes the brief that is ready", ready: true },
    { what: "does not wait for a brief that is still being written", ready: false },
  ])("$what when the context is full", ({ ready }) => {
    const t = Thread.ref("full-with-brief");
    const asked = Deferred.makeUnsafe<void>();
    return Effect.gen(function* () {
      yield* Story.make({
        name: "full-with-brief",
        defaultModel: codexModel,
        providers: { codex: { driver: "codex" } },
        textGeneration: {
          generateHandoffBrief: () =>
            Deferred.done(asked, Exit.void).pipe(
              Effect.andThen(
                ready
                  ? Effect.succeed({
                      brief: {
                        rules: ["Amounts are in cents"],
                        decisions: [],
                        work: [],
                        done: [],
                        where: [],
                        how: [],
                      },
                      modelSelection: codexModel,
                    })
                  : Effect.never,
              ),
            ),
        },
      })(
        Story.runningTurn(t, "Export the invoices"),
        ...["May", "June", "July"].map((month) =>
          Story.emit(Provider.assistantMessage(t, `${month} has a file. `.repeat(1_000))),
        ),
        Story.emit(Provider.contextUsage(t, { usedTokens: 170_000, maxTokens: 200_000 })),
        Story.emit(Provider.turnCompleted(t)),
        ready ? Story.briefSaved() : [],
        Story.when(Thread.send(t, "Now add the header")),
        Story.turnStarts(
          t,
          ready
            ? /^# Handoff map[\s\S]*\n## Brief, written by [^\n]+ up to turn 1\n[\s\S]*- Amounts are in cents\n[\s\S]*Now add the header$/
            : /^# Handoff map(?![\s\S]*## Brief)[\s\S]*Now add the header$/,
        ),
        Story.emit(Provider.turnCompleted(t)),
      );
      yield* Deferred.await(asked);
    });
  });

  it.effect("keeps a nearly full session while the setting is off", () => {
    const t = Thread.ref("nearly-full-off");
    return Story.make({
      name: "nearly-full-off",
      defaultModel: codexModel,
      settings: { freshSessionWhenFull: false },
      providers: { codex: { driver: "codex" } },
    })(
      Story.runningTurn(t, "Fill the context"),
      Story.emit(Provider.contextUsage(t, { usedTokens: 170_000, maxTokens: 200_000 })),
      Story.emit(Provider.turnCompleted(t)),
      Story.when(Thread.send(t, "Go on")),
      Story.turnStarts(t, /^Go on$/),
      Story.emit(Provider.turnCompleted(t)),
    );
  });

  it.effect("leaves an almost full session even while a command still runs", () => {
    const t = Thread.ref("almost-full");
    return Story.make({
      name: "almost-full",
      defaultModel: codexModel,
      // A low start must not end the work any earlier.
      settings: { freshSessionPercent: 40 },
      providers: {
        codex: {
          driver: "codex",
          hasPendingBackgroundWork: Effect.succeed(true),
          freshThreadKeepsBackgroundWork: true,
        },
      },
    })(
      Story.runningTurn(t, "Read every log"),
      Story.emit(Provider.contextUsage(t, { usedTokens: 165_000, maxTokens: 200_000 })),
      Story.emit(Provider.turnCompleted(t)),
      Story.when(Thread.send(t, "Go on")),
      Story.turnStarts(t, /^Go on$/),
      Story.emit(Provider.contextUsage(t, { usedTokens: 190_000, maxTokens: 200_000 })),
      Story.emit(Provider.turnCompleted(t)),
      Story.when(Thread.send(t, "And now")),
      Story.turnStarts(t, /^# Handoff map[\s\S]*And now$/),
      Story.emit(Provider.turnCompleted(t)),
    );
  });

  it.effect(
    "keeps a session whose running work a fresh one would end, even when it is full",
    () => {
      const t = Thread.ref("full-while-working");
      return Story.make({
        name: "full-while-working",
        defaultModel: codexModel,
        providers: { codex: { driver: "codex", hasPendingBackgroundWork: Effect.succeed(true) } },
      })(
        Story.runningTurn(t, "Start the dev server"),
        Story.emit(Provider.contextUsage(t, { usedTokens: 190_000, maxTokens: 200_000 })),
        Story.emit(Provider.turnCompleted(t)),
        Story.when(Thread.send(t, "Go on")),
        Story.turnStarts(t, /^Go on$/),
        Story.emit(Provider.turnCompleted(t)),
      );
    },
  );

  it.effect("shows what a finished command woke before it leaves a full session", () => {
    const t = Thread.ref("full-when-woken");
    return Story.make({
      name: "full-when-woken",
      defaultModel: codexModel,
      providers: { codex: { driver: "codex" } },
    })(
      Story.runningTurn(t, "Wait for the build"),
      Story.emit(Provider.contextUsage(t, { usedTokens: 190_000, maxTokens: 200_000 })),
      Story.emit(Provider.turnCompleted(t)),
      Story.when(Thread.send(t, "The build is done", { creationSource: "provider" })),
      Story.turnStarts(t, /^The build is done$/),
      Story.emit(Provider.turnCompleted(t)),
      Story.when(Thread.send(t, "Go on")),
      Story.turnStarts(t, /^# Handoff map[\s\S]*Go on$/),
      Story.emit(Provider.turnCompleted(t)),
    );
  });

  const endableWork = Effect.map(Ref.make({ running: true, ended: 0 }), (work) => ({
    work,
    codex: {
      driver: "codex" as const,
      hasPendingBackgroundWork: Effect.map(Ref.get(work), ({ running }) => running),
      endBackgroundWork: Ref.update(work, ({ ended }) => ({ running: false, ended: ended + 1 })),
    },
  }));

  it.effect("ends a running command to leave an almost full session", () =>
    Effect.gen(function* () {
      const t = Thread.ref("almost-full-ends-command");
      const { work, codex } = yield* endableWork;
      yield* Story.make({
        name: "almost-full-ends-command",
        defaultModel: codexModel,
        providers: { codex },
      })(
        Story.runningTurn(t, "Watch the build"),
        Story.emit(Provider.contextUsage(t, { usedTokens: 165_000, maxTokens: 200_000 })),
        Story.emit(Provider.turnCompleted(t)),
        Story.when(Thread.send(t, "Go on")),
        Story.turnStarts(t, /^Go on$/),
        Story.emit(Provider.contextUsage(t, { usedTokens: 190_000, maxTokens: 200_000 })),
        Story.emit(Provider.turnCompleted(t)),
        Story.when(Thread.send(t, "And now")),
        Story.turnStarts(t, /^# Handoff map[\s\S]*ended with it[\s\S]*And now$/),
        Story.emit(Provider.turnCompleted(t)),
      );
      assert.equal((yield* Ref.get(work)).ended, 1);
    }),
  );

  it.effect("goes on in a fresh session after an overflow while a command still runs", () =>
    Effect.gen(function* () {
      const t = Thread.ref("overflowed-ends-command");
      const { work, codex } = yield* endableWork;
      yield* Story.make({
        name: "overflowed-ends-command",
        defaultModel: codexModel,
        providers: { codex },
      })(
        Story.runningTurn(t, "Watch the build"),
        Story.emit(Provider.turnFailed(t, { message: "Prompt is too long" })),
        Story.turnStarts(t, /^# Handoff map[\s\S]*ended with it[\s\S]*Watch the build$/),
        Story.emit(Provider.turnCompleted(t)),
      );
      assert.equal((yield* Ref.get(work)).ended, 1);
    }),
  );

  it.effect("asks to end running work a fresh session would end once a turn overflowed", () => {
    const t = Thread.ref("overflowed-while-working");
    return Story.make({
      name: "overflowed-while-working",
      defaultModel: codexModel,
      providers: { codex: { driver: "codex", hasPendingBackgroundWork: Effect.succeed(true) } },
    })(
      Story.runningTurn(t, "Start the dev server"),
      Story.emit(Provider.turnFailed(t, { message: "Prompt is too long" })),
      // The start is retried before it settles.
      ...Array.from({ length: 6 }, () => Story.advance("1 minute")),
      Story.runs(t, ["failed", "failed"]),
      Story.projection(t, ({ turnItems, providerThreads }) => {
        assert.isTrue(
          turnItems.some(
            (item) => item.type === "error" && /background work running/.test(item.failure.message),
          ),
        );
        assert.notEqual(providerThreads[0]?.status, "error");
      }),
    );
  });

  const removedLogs = {
    type: "command_execution" as const,
    id: "removed-logs",
    status: "completed" as const,
    input: "rm -r logs",
  };
  const overflowOutcomes = (turnItems: ReadonlyArray<OrchestrationV2TurnItem>) =>
    turnItems.flatMap((item) =>
      item.type === "system_notice" && item.contextOverflow ? [item.contextOverflow.outcome] : [],
    );

  it.effect("sends a message that no longer fit again in a fresh session, once", () => {
    const t = Thread.ref("overflowed-resent");
    return story(
      Story.runningTurn(t, "Use CSV"),
      Story.emit(Provider.turnCompleted(t)),
      Story.when(Thread.send(t, "Read every log")),
      Story.turnStarts(t, /^Read every log$/),
      Story.emit(
        Provider.turnItem(t, {
          type: "command_execution",
          id: "workspace",
          status: "completed",
          input: "Preparing workspace",
        }),
      ),
      Story.emit(
        Provider.turnItem(t, {
          type: "dynamic_tool",
          id: "read-log",
          status: "completed",
          toolName: "Read",
          input: { file_path: "a.log" },
        }),
      ),
      Story.when(Thread.queue(t, "Then sum them up")),
      Story.emit(Provider.turnFailed(t, { message: "Prompt is too long" })),
      Story.turnStarts(t, /^# Handoff map[\s\S]*User message:\nRead every log$/),
      Story.projection(t, ({ turnItems, providerThreads }) => {
        assert.deepEqual(overflowOutcomes(turnItems), ["resent"]);
        assert.match(providerThreads[0]!.nativeThreadRef!.nativeId!, /:fresh:1$/);
      }),
      Story.emit(Provider.turnFailed(t, { message: "Prompt is too long" })),
      Story.projection(t, ({ runs, turnItems }) => {
        assert.deepEqual(overflowOutcomes(turnItems), ["resent", "still_too_long"]);
        assert.equal(runs.filter((run) => run.status === "failed").length, 2);
        assert.isFalse(runs.some((run) => run.status === "running" || run.status === "starting"));
      }),
    );
  });

  it.effect("offers a message that no longer fit once the agent may have changed something", () => {
    const t = Thread.ref("overflowed-offered");
    return story(
      Story.runningTurn(t, "Tidy the logs"),
      Story.emit(Provider.turnItem(t, removedLogs)),
      Story.emit(Provider.turnFailed(t, { message: "Prompt is too long" })),
      Story.runs(t, ["failed"]),
      Story.projection(t, ({ turnItems }) =>
        assert.deepEqual(overflowOutcomes(turnItems), ["changes_started"]),
      ),
      Story.when(Thread.continue(t)),
      Story.turnStarts(t, /^# Handoff map[\s\S]*User message:\nTidy the logs$/),
      Story.emit(Provider.turnCompleted(t)),
    );
  });

  it.effect("starts a fresh session after an overflow even with another effort", () => {
    const t = Thread.ref("overflowed-other-effort");
    return story(
      Story.runningTurn(t, "Read every log"),
      Story.emit(Provider.turnItem(t, removedLogs)),
      Story.emit(Provider.turnFailed(t, { message: "Prompt is too long" })),
      Story.when(
        Thread.send(t, "Go on", {
          modelSelection: { ...codexModel, options: [{ id: "reasoningEffort", value: "low" }] },
        }),
      ),
      Story.turnStarts(t, /^# Handoff map[\s\S]*Go on$/),
      Story.emit(Provider.turnCompleted(t)),
    );
  });

  it.effect("measures a full context against the window of the model the turn runs on", () => {
    const t = Thread.ref("larger-model");
    return Story.make({
      name: "larger-model",
      defaultModel: codexModel,
      providers: {
        codex: {
          driver: "codex",
          getModelContextWindow: ({ model }) => (model === "large" ? 1_000_000 : 200_000),
        },
      },
    })(
      Story.runningTurn(t, "Read every log"),
      Story.emit(Provider.contextUsage(t, { usedTokens: 170_000, maxTokens: 200_000 })),
      Story.emit(Provider.turnCompleted(t)),
      Story.when(Thread.send(t, "Go on", { modelSelection: { ...codexModel, model: "large" } })),
      Story.turnStarts(t, /^Go on$/),
      Story.emit(Provider.turnCompleted(t)),
    );
  });

  describe("after a break", () => {
    const claude = { driver: "claudeAgent" as const };
    const quiet = (
      name: string,
      input: {
        readonly provider?: { readonly hasPendingBackgroundWork: Effect.Effect<boolean> };
        readonly settings?: Partial<ServerSettings>;
      } = {},
    ) =>
      Story.make({
        name,
        defaultModel: claudeModel,
        ...(input.settings === undefined ? {} : { settings: input.settings }),
        providers: { claude: { ...claude, ...input.provider } },
      });
    const large = { usedTokens: 240_000, maxTokens: 1_000_000 };

    it.effect.each([
      ["a person", { createdBy: "user", creationSource: "web" }],
      ["an agent", { createdBy: "agent", creationSource: "mcp" }],
      ["a schedule", { scheduledTaskId: ScheduledTaskId.make("nightly") }],
    ] as const)("starts one fresh session for the next message of %s", ([sender, options]) => {
      const t = Thread.ref("quiet");
      return quiet(`quiet-${sender}`)(
        Story.runningTurn(t, "Use CSV, the importer drops rows of XLSX"),
        Story.emit(Provider.contextUsage(t, large)),
        Story.emit(Provider.turnCompleted(t)),
        Story.advance("3 hours"),
        Story.when(Thread.send(t, "Now add the header", options)),
        Story.turnStarts(
          t,
          /^# Handoff map[\s\S]*quiet for 3 hours[\s\S]*drops rows of XLSX[\s\S]*Now add the header$/,
        ),
        Story.projection(t, ({ runs, turnItems, providerThreads }) => {
          const shown = turnItems.filter((item) => item.type === "handoff");
          assert.deepEqual(
            shown.map((item) => [item.map?.quietMinutes, item.map?.contextFull]),
            [[180, undefined]],
          );
          assert.equal(runs.length, 2);
          assert.match(providerThreads[0]!.nativeThreadRef!.nativeId!, /:fresh:1$/);
        }),
        Story.emit(Provider.turnCompleted(t)),
        Story.when(Thread.send(t, "And the footer")),
        Story.turnStarts(t, /^And the footer$/),
        Story.emit(Provider.turnCompleted(t)),
      );
    });

    it.effect("takes the brief that was written while the chat was quiet", () => {
      const t = Thread.ref("quiet-brief");
      return Story.make({
        name: "quiet-brief",
        defaultModel: claudeModel,
        providers: { claude },
        textGeneration: {
          generateHandoffBrief: () =>
            Effect.succeed({
              brief: {
                rules: ["Amounts are in cents"],
                decisions: [],
                work: [],
                done: [],
                where: [],
                how: [],
              },
              modelSelection: claudeModel,
            }),
        },
      })(
        Story.runningTurn(t, "Export the invoices"),
        ...["May", "June", "July"].map((month) =>
          Story.emit(Provider.assistantMessage(t, `${month} has a file. `.repeat(1_000))),
        ),
        Story.emit(Provider.contextUsage(t, large)),
        Story.emit(Provider.turnCompleted(t)),
        Story.advance("2 minutes"),
        Story.sweepLimits(),
        Story.advance("64 minutes"),
        Story.sweepLimits(),
        Story.briefSaved(),
        Story.advance("2 hours"),
        Story.when(Thread.send(t, "Now add the header")),
        Story.turnStarts(
          t,
          /quiet for 3 hours[\s\S]*\n## Brief, written by [^\n]+ up to turn 1\n[\s\S]*- Amounts are in cents\n/,
        ),
        Story.emit(Provider.turnCompleted(t)),
      );
    });

    it.effect.each([
      ["a small conversation", { usedTokens: 190_000 }],
      ["a warm cache", { after: "50 minutes" }],
      ["background work", { provider: { hasPendingBackgroundWork: Effect.succeed(true) } }],
      ["a message that keeps it", { send: { keepSession: true } }],
      ["idle chats set to never", { settings: { idleCompaction: "off" } }],
      ["fresh sessions turned off", { settings: { freshSessionWhenFull: false } }],
    ] as ReadonlyArray<
      [
        string,
        {
          readonly usedTokens?: number;
          readonly after?: "50 minutes";
          readonly send?: { readonly keepSession: true };
        } & NonNullable<Parameters<typeof quiet>[1]>,
      ]
    >)("goes on in the session with %s", ([name, input]) => {
      const t = Thread.ref("quiet-stays");
      return quiet(`quiet-stays-${name}`, input)(
        Story.runningTurn(t, "Fill the context"),
        Story.emit(
          Provider.contextUsage(t, { ...large, usedTokens: input.usedTokens ?? large.usedTokens }),
        ),
        Story.emit(Provider.turnCompleted(t)),
        Story.advance(input.after ?? "3 hours"),
        Story.when(Thread.send(t, "Go on", input.send)),
        Story.turnStarts(t, /^Go on$/),
        Story.emit(Provider.turnCompleted(t)),
      );
    });
  });
});
