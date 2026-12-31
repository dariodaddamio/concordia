import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { ProviderInstanceId, type ThreadId } from "@concordia/contracts";
import * as ProviderAdapter from "@concordia/provider-core/server/ProviderAdapter";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../src/config.ts";
import * as GitVcsDriver from "../src/vcs/GitVcsDriver.ts";
import * as TaskFolders from "../src/workspace/TaskFolders.ts";
import {
  layerTaskFoldersWithGit,
  taskFoldersTestProjectId,
  type TaskFoldersTestState,
} from "../src/workspace/TaskFolders.testkit.ts";
import { Provider, Story, Thread } from "../testkit/story/Story.ts";

describe("Spec: Provider turn startup", () => {
  const story = Story.make({
    name: "provider-turn-start",
    providers: { codex: { supportsResumeTurn: true } },
  });

  it.effect.each([true, false])(
    "continues the original request with native acceptance = %s",
    (accepted) => {
      const thread = Thread.ref("manual-continuation");
      return story(
        Story.when(Thread.create(thread)),
        Story.when(Thread.send(thread, "Original request")),
        Story.call(Provider.startTurn, { threadId: thread, text: "Original request" }),
        Story.succeed(Provider.startTurn),
        Story.emit(Provider.turnRunning(thread)),
        Story.emit(Provider.turnInterrupted(thread, accepted ? {} : { promptDropped: true })),
        Story.runs(thread, ["interrupted"]),

        Story.when(Thread.continue(thread)),
        accepted
          ? [
              Story.call(Provider.resumeTurn, { threadId: thread }),
              Story.succeed(Provider.resumeTurn),
              Story.emit(Provider.turnRunning(thread)),
            ]
          : Story.turnStarts(thread, /Original request$/),
        Story.runs(thread, ["interrupted", "running"]),
      );
    },
  );

  it.effect("counts a run from before its provider session opened", () => {
    const thread = Thread.ref("slow-open");
    return Story.make({ name: "slow-open", providers: { codex: { scriptOpenSession: true } } })(
      Story.when(Thread.create(thread)),
      Story.when(Thread.send(thread, "Original request")),
      Story.call(Provider.openSession, { threadId: thread }),
      Story.advance("28 seconds"),
      Story.succeed(Provider.openSession),
      Story.turnStarts(thread, "Original request"),
      Story.projection(thread, ({ runs, attempts, providerTurns }) => {
        const sent = providerTurns[0]!.startedAt!.epochMilliseconds;
        assert.equal(sent - attempts[0]!.startedAt!.epochMilliseconds, 28_000);
        assert.equal(sent - runs[0]!.startedAt!.epochMilliseconds, 28_000);
      }),
    );
  });

  it.effect("gives actionable guidance when native resume needs a new message", () => {
    const thread = Thread.ref("resume-unsupported");
    return Story.make({ name: "resume-unsupported" })(
      Story.runningTurn(thread, "Original request"),
      Story.emit(Provider.turnInterrupted(thread)),
      Story.when(Thread.continue(thread)),
      Story.runs(thread, ["interrupted", "failed"]),
      Story.projection(thread, ({ turnItems }) => {
        const error = turnItems.findLast((item) => item.type === "error");
        assert.equal(
          error?.failure?.message,
          "This provider cannot resume without a new message. Send a message to continue.",
        );
      }),
    );
  });

  it.effect("uses the new steering instruction when a manual continuation is restarted", () => {
    const thread = Thread.ref("steered-continuation");
    return story(
      Story.runningTurn(thread, "Original request"),
      Story.emit(Provider.turnInterrupted(thread)),
      Story.when(Thread.continue(thread)),
      Story.call(Provider.resumeTurn, { threadId: thread }),
      Story.succeed(Provider.resumeTurn),
      Story.emit(Provider.turnRunning(thread)),

      Story.when(Thread.restart(thread, "New steering instruction")),
      Story.turnInterrupts(thread),
      Story.turnStarts(thread, "New steering instruction"),
      Story.projection(thread, ({ attempts }) => {
        assert.equal(attempts.at(-1)?.reason, "steering_restart");
      }),
    );
  });

  it.effect("carries side-chat context past a rejected prompt and delivers it once", () => {
    const parent = Thread.ref("parent");
    const side = Thread.ref("side");
    return story(
      Story.runningTurn(parent, "Investigate the workspace"),
      Story.emit(Provider.assistantMessage(parent, "SIDE_CHAT_FINDING")),
      Story.when(Thread.fork(parent, side, { sideChat: true })),

      Story.when(Thread.send(side, "First question")),
      Story.call(Provider.startTurn, {
        threadId: side,
        text: /SIDE_CHAT_FINDING[\s\S]*First question/,
      }),
      Story.fail(
        Provider.startTurn,
        Provider.startError("Prompt refused", { refusedBeforePrompt: true }),
      ),
      Story.runs(side, ["failed"]),
      Story.projection(side, ({ contextHandoffs }) => {
        assert.lengthOf(contextHandoffs, 1);
        assert.isUndefined(contextHandoffs[0]?.delivery);
      }),

      Story.when(Thread.send(side, "Second question")),
      Story.turnStarts(side, /SIDE_CHAT_FINDING[\s\S]*Second question/),
      Story.emit(Provider.turnCompleted(side)),
      Story.projection(side, ({ contextHandoffs, runs }) => {
        assert.equal(contextHandoffs[0]?.delivery?.status, "inline");
        assert.equal(contextHandoffs[0]?.delivery?.runId, runs[1]?.id);
      }),

      Story.when(Thread.send(side, "Follow-up without copied context")),
      Story.turnStarts(side, "Follow-up without copied context"),
    );
  });

  it.effect("tells the person and the agent once which repositories a resumed chat lost", () => {
    const thread = Thread.ref("lost-branches");
    const branch = "feature/lost";
    const state: TaskFoldersTestState = {
      workspaceRoot: "/unset",
      trackedFolders: [],
      thread: null,
    };
    const layerGit = GitVcsDriver.layer.pipe(
      Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "lost-branches-" })),
      Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    );
    return Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const git = yield* GitVcsDriver.GitVcsDriver;
      const taskFolders = yield* TaskFolders.TaskFolders;
      const run = (cwd: string, ...args: ReadonlyArray<string>) =>
        git.execute({ operation: "lost-branches", cwd, args });
      const tmp = yield* fs.realPath(
        yield* fs.makeTempDirectoryScoped({ prefix: "lost-branches-" }),
      );
      const shop = path.join(tmp, "shop");
      const names = ["deleted", "renamed", "untouched", "worked"];
      for (const name of names) {
        const folder = path.join(shop, name);
        yield* fs.makeDirectory(folder, { recursive: true });
        yield* run(folder, "init", "-b", "main");
        yield* run(folder, "config", "user.email", "story@example.test");
        yield* run(folder, "config", "user.name", "Story");
        yield* run(folder, "commit", "--allow-empty", "-m", "initial");
      }
      state.workspaceRoot = shop;
      state.trackedFolders = names.map((name) => ({ name, path: path.join(shop, name) }));
      const plan = yield* taskFolders.plan({ projectId: taskFoldersTestProjectId });
      const { taskFolder } = yield* taskFolders.create({
        plan: plan!,
        branch,
        projectStart: { refName: "main", baseRefName: "main" },
        startFromOrigin: false,
        projectCommands: "permitted",
      });
      const { root } = taskFolder;
      yield* run(path.join(root, "worked"), "commit", "--allow-empty", "-m", "work");
      yield* taskFolders.remove({
        root,
        force: false,
        forget: false,
        projectCommands: "permitted",
      });
      yield* run(path.join(shop, "renamed"), "branch", "-m", branch, "feature/found");
      yield* run(path.join(shop, "deleted"), "branch", "-D", branch);

      const original = path.join(shop, "deleted");
      const text = [
        `This repository was not put back, because the branch ${branch} no longer exists. The original project folder:`,
        `- deleted: ${original}`,
        `This repository is back, but on a new branch with the old name ${branch}. The earlier work is on the renamed branch:`,
        "- renamed: feature/found",
      ].join("\n");
      const rows = Story.projection(thread, ({ runs, turnItems }) => {
        const shown = turnItems.filter((item) => item.type === "system_notice");
        assert.deepEqual(
          shown.map((item) => ({
            message: item.message,
            onTurn: runs.findIndex((candidate) => candidate.id === item.runId),
            notices: item.branchNotices,
          })),
          [
            {
              message: text,
              // The failed turn showed it first; the retry took the row along.
              onTurn: 1,
              notices: [
                { name: "deleted", repositoryPath: original, branch, state: "left_out" },
                {
                  name: "renamed",
                  repositoryPath: path.join(shop, "renamed"),
                  branch,
                  state: "renamed",
                  renamedTo: "feature/found",
                },
              ],
            },
          ],
        );
      });
      const literal = (value: string) => value.replaceAll(/[^\w\s]/g, "\\$&");
      const told = (message: string) => new RegExp(`${literal(text)}[\\s\\S]*${literal(message)}$`);
      yield* Story.make({
        name: "lost-branches",
        taskFolders: Layer.succeed(TaskFolders.TaskFolders, taskFolders),
      })(
        Story.when(Thread.create(thread, { branch, worktreePath: root })),
        Story.when(Thread.send(thread, "Go on")),
        Story.call(Provider.startTurn, { threadId: thread, text: told("Go on") }),
        Story.fail(
          Provider.startTurn,
          Provider.startError("Prompt refused", { refusedBeforePrompt: true }),
        ),
        Story.runs(thread, ["failed"]),
        Story.when(Thread.send(thread, "Try again")),
        Story.turnStarts(thread, told("Try again")),
        rows,
        Story.emit(Provider.turnCompleted(thread)),
        Story.when(Thread.send(thread, "And now this")),
        Story.turnStarts(thread, "And now this"),
        rows,
      );
      assert.deepEqual((yield* fs.readDirectory(root)).toSorted(), ["renamed", "worked"]);
      assert.equal(
        (yield* run(path.join(root, "renamed"), "branch", "--show-current")).stdout.trim(),
        branch,
      );
    }).pipe(
      Effect.provide(
        layerTaskFoldersWithGit(state).pipe(Layer.provideMerge(layerGit), Layer.orDie),
      ),
      Effect.scoped,
    );
  });

  it.effect.each([true, false])(
    "uses the last kept fork boundary while the parent is busy (native capability = %s)",
    (canForkWhileSourceRunning) => {
      const forkStory = Story.make({
        name: "busy-parent-fork",
        providers: {
          codex: { capabilities: { threads: { canForkWhileSourceRunning } } },
        },
      });
      const parent = Thread.ref("fork-parent");
      const child = Thread.ref("fork-child");
      return forkStory(
        Story.runningTurn(parent, "KEPT_PROMPT"),
        Story.emit(Provider.assistantMessage(parent, "KEPT_HISTORY")),
        Story.emit(Provider.turnCompleted(parent)),
        Story.when(Thread.send(parent, "DISCARDED_PROMPT")),
        Story.turnStarts(parent, "DISCARDED_PROMPT"),
        Story.emit(Provider.assistantMessage(parent, "DISCARDED_HISTORY")),
        Story.emit(Provider.turnCompleted(parent)),
        Story.when(Thread.rollback(parent, 1, { restoreFiles: false })),
        Story.call(Provider.rollbackThread, { threadId: parent }),
        Story.succeed(Provider.rollbackThread),

        Story.when(Thread.fork(parent, child)),
        Story.when(
          Thread.send(child, "Continue from the fork"),
          Thread.send(parent, "CURRENT_PARENT_WORK"),
        ),
        canForkWhileSourceRunning
          ? [
              Story.call(Provider.forkThread, {
                threadId: child,
                sourceTurnOrdinal: 1,
                sourceTurnOrdinals: [1],
              }),
              Story.succeed(Provider.forkThread),
              ...Story.turnStarts(child, "Continue from the fork"),
            ]
          : Story.turnStarts(
              child,
              /^(?![\s\S]*(?:DISCARDED_HISTORY|CURRENT_PARENT_WORK))[\s\S]*KEPT_HISTORY[\s\S]*Continue from the fork$/,
            ),
        Story.turnStarts(parent, "CURRENT_PARENT_WORK"),
        Story.projection(child, ({ contextTransfers, contextHandoffs }) => {
          assert.deepEqual(
            contextHandoffs[0]?.coveredRunOrdinals,
            canForkWhileSourceRunning ? undefined : { from: 1, to: 1 },
          );
          assert.equal(
            contextTransfers[0]?.resolution?.strategy,
            canForkWhileSourceRunning ? "native_fork" : "portable_context",
          );
        }),
      );
    },
  );

  it.effect("retries session-open failures across backoff delays before failing the run", () => {
    const scripted = Story.make({
      name: "provider-turn-start-open-retry",
      providers: { codex: { scriptOpenSession: true } },
    });
    const retryDelays = [100, 200, 400, 800].map(Duration.millis);
    const openError = Story.fail(
      Provider.openSession,
      ({ driver, providerSessionId }) =>
        new ProviderAdapter.ProviderAdapterOpenSessionError({
          driver,
          providerSessionId,
          cause: new Error("Session initialization failed"),
        }),
    );
    const thread = Thread.ref("session-open-retry");
    return scripted(
      Story.when(Thread.create(thread)),
      Story.when(Thread.send(thread, "Start my work")),
      Story.call(Provider.openSession, { threadId: thread }),
      openError,
      ...retryDelays.flatMap((delay) => [
        Story.runs(thread, ["starting"]),
        Story.advance(delay),
        Story.call(Provider.openSession, { threadId: thread }),
        openError,
      ]),
      Story.projection(thread, ({ attempts, nodes, runs, turnItems }) => {
        assert.equal(runs.at(-1)?.status, "failed");
        assert.isNull(runs.at(-1)?.startedAt);
        assert.equal(attempts.at(-1)?.status, "failed");
        assert.isNull(attempts.at(-1)?.startedAt);
        assert.equal(nodes.find((node) => node.id === runs.at(-1)?.rootNodeId)?.status, "failed");
        assert.equal(
          turnItems.findLast((item) => item.type === "error")?.title,
          "Provider session failed to open",
        );
      }),
    );
  });

  it.effect(
    "allows an independent provider to start while a turn in the same checkout is running",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "concordia-turn-start-shared-" });
        const concurrent = Story.make({
          name: "shared-checkout-start",
          providers: { codex: { driver: "codex" }, claude: { driver: "claudeAgent" } },
        });
        const first = Thread.ref("first");
        const second = Thread.ref("second");
        const { codex, claude } = concurrent.providers;
        yield* concurrent(
          Story.when(Thread.create(first, { worktreePath: cwd })),
          Story.when(Thread.send(first, "First provider")),
          Story.call(codex.startTurn, { threadId: first, text: "First provider" }),
          Story.runs(first, ["running"]),

          Story.when(
            Thread.create(second, {
              worktreePath: cwd,
              modelSelection: {
                instanceId: ProviderInstanceId.make("claude"),
                model: "claude-test",
              },
            }),
          ),
          Story.when(Thread.send(second, "Second provider")),
          Story.turnStarts(second, "Second provider", { provider: claude }),
          Story.succeed(codex.startTurn),
          Story.runs(second, ["running"]),
        );
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

const scripted = Story.make({
  name: "provider-turn-start-errors",
  providers: { codex: { scriptOpenSession: true, scriptResumeThread: true } },
});
const retryDelays = [100, 200, 400, 800].map(Duration.millis);

const openError = (requiresSignIn = false) =>
  Story.fail(
    Provider.openSession,
    ({ driver, providerSessionId }) =>
      new ProviderAdapter.ProviderAdapterOpenSessionError({
        driver,
        providerSessionId,
        ...(requiresSignIn ? { requiresSignIn: true } : {}),
        cause: new Error("Session initialization failed"),
      }),
  );

const assertStartupFailure = (thread: ThreadId, title: string) =>
  Story.projection(thread, ({ attempts, nodes, runs, turnItems }) => {
    assert.equal(runs.at(-1)?.status, "failed");
    assert.isNull(runs.at(-1)?.startedAt);
    assert.equal(attempts.at(-1)?.status, "failed");
    assert.isNull(attempts.at(-1)?.startedAt);
    assert.equal(nodes.find((node) => node.id === runs.at(-1)?.rootNodeId)?.status, "failed");
    assert.equal(turnItems.findLast((item) => item.type === "error")?.title, title);
  });

describe("Regressions: Provider turn startup", () => {
  it.effect(
    "[#16367] fails immediately without retrying when opening a session requires sign-in",
    () => {
      const thread = Thread.ref("session-open-sign-in");
      return scripted(
        Story.when(Thread.create(thread)),
        Story.when(Thread.send(thread, "Start my work")),
        Story.call(Provider.openSession, { threadId: thread }),
        openError(true),
        Story.advance("2 seconds"),
        assertStartupFailure(thread, "Provider session failed to open"),
      );
    },
  );

  it.effect("[PR #21045] does not replace a native conversation held by another client", () => {
    const thread = Thread.ref("native-in-use");
    const detail = "This conversation is open in another Codex client.";
    const held = [
      Story.call(Provider.resumeThread, {
        threadId: thread,
        nativeThreadId: `native:codex:${thread}`,
      }),
      Story.fail(
        Provider.resumeThread,
        ({ driver, providerThreadId }) =>
          new ProviderAdapter.ProviderAdapterThreadInUseError({
            driver,
            providerThreadId,
            detail,
            cause: new Error("Native conversation already has a writer"),
          }),
      ),
    ];
    return scripted(
      Story.when(Thread.create(thread)),
      Story.when(Thread.send(thread, "Establish conversation")),
      Story.call(Provider.openSession, { threadId: thread }),
      Story.succeed(Provider.openSession),
      Story.turnStarts(thread, "Establish conversation"),
      Story.emit(Provider.turnCompleted(thread)),
      Story.emit(Provider.streamEnded(thread)),

      Story.when(Thread.send(thread, "Continue here")),
      Story.call(Provider.openSession, { threadId: thread }),
      Story.succeed(Provider.openSession),
      held,
      ...retryDelays.map((delay) => [Story.advance(delay), ...held]),
      Story.runs(thread, ["completed", "failed"]),
      Story.projection(thread, ({ contextHandoffs, providerThreads, turnItems }) => {
        assert.deepEqual(
          providerThreads.map((item) => item.nativeThreadRef?.nativeId),
          [`native:codex:${thread}`],
        );
        assert.isEmpty(contextHandoffs);
        assert.equal(turnItems.findLast((item) => item.type === "error")?.failure?.message, detail);
      }),
    );
  });

  it.effect("[PR #15784] drops stale startup work after stop", () => {
    const thread = Thread.ref("stale-start-stop");
    return scripted(
      Story.when(Thread.create(thread)),
      Story.when(Thread.send(thread, "Original")),
      Story.call(Provider.openSession, { threadId: thread }),
      Story.when(Thread.stop(thread)),
      Story.projection(thread, ({ runs, providerThreads, providerTurns }) => {
        assert.equal(runs[0]?.status, "interrupted");
        assert.isNull(providerThreads[0]?.nativeThreadRef);
        assert.isEmpty(providerTurns);
      }),
    );
  });

  // Codex keeps a rejected input in its native thread, so every later turn on it fails too.
  it.effect.each([
    {
      name: "encrypted history",
      code: "invalid_encrypted_content",
      message: "Encrypted content could not be verified",
    },
    {
      name: "[#56619] audio input too long",
      code: "badRequest",
      message:
        "The audio input is too long. Please remove or replace the affected audio attachment and try again.",
    },
  ])("leaves the native thread after Codex rejects its stored input ($name)", (row) => {
    const thread = Thread.ref("rejected-native-input");
    return Story.make({ name: "rejected-native-input" })(
      Story.runningTurn(thread, "Baseline"),
      Story.emit(Provider.turnCompleted(thread)),
      Story.when(Thread.send(thread, "Summarize the attached recordings")),
      Story.turnStarts(thread, "Summarize the attached recordings"),
      Story.emit(Provider.turnFailed(thread, { code: row.code, message: row.message })),
      Story.runs(thread, ["completed", "failed"]),

      Story.when(Thread.send(thread, "Text only follow-up")),
      Story.turnStarts(thread, /^# Handoff map[\s\S]*Text only follow-up$/),
      Story.projection(thread, ({ providerThreads }) => {
        assert.match(
          providerThreads[0]?.nativeThreadRef?.nativeId ?? "",
          /:fresh:1$/,
          "the follow-up must leave the native thread that holds the rejected input",
        );
      }),
    );
  });

  it.effect("[#59206] Codex does not get another thread's full message as user input", () => {
    const thread = Thread.ref("inter-thread-receiver");
    const body = `MARKER_UPDATE_BODY ${"recognizable update text ".repeat(80)}`;
    return Story.make({
      name: "inter-thread-receiver",
      providers: { codex: { prefersMessageReferences: true } },
    })(
      Story.runningTurn(thread, "Baseline"),
      Story.emit(Provider.turnCompleted(thread)),
      Story.when(
        Thread.send(thread, body, {
          createdBy: "agent",
          creationSource: "mcp",
          senderThreadId: Thread.ref("inter-thread-sender"),
        }),
      ),
      // Codex keeps every user message verbatim across compactions, so the body must not be one.
      Story.turnStarts(
        thread,
        /^(?![\s\S]*MARKER_UPDATE_BODY)[\s\S]*thread_read .*"itemId":"turn-item:message:/,
      ),
    );
  });

  it.effect("tells the agent when a message was sent, in the prompt and nowhere else", () => {
    const thread = Thread.ref("message-times");
    const day = String.raw`Thursday, 1 Jan 1970, \d\d:\d\d [\w/+-]+`;
    const quiet = "7 h 12 min after the last activity in this chat";
    return Story.make({ name: "message-times", settings: { tellAgentsTime: true } })(
      Story.when(Thread.create(thread)),
      Story.when(Thread.send(thread, "At midnight")),
      Story.turnStarts(thread, new RegExp(String.raw`^\[Sent ${day}\]\n\nAt midnight$`)),
      Story.emit(Provider.turnCompleted(thread)),

      Story.advance("432 minutes"),
      Story.when(Thread.send(thread, "Good morning")),
      Story.turnStarts(thread, new RegExp(String.raw`^\[Sent ${day}, ${quiet}\]\n\nGood morning$`)),

      Story.advance("1 minute"),
      // A steer that comes too late is sent again as a turn, with the time it was written.
      Story.when(Thread.steer(thread, "One more thing")),
      Story.call(Provider.steerTurn, {
        threadId: thread,
        text: new RegExp(String.raw`^\[Sent ${day}\]\n\nOne more thing$`),
      }),
      Story.when(Thread.queue(thread, "Then this")),
      Story.advance("5 minutes"),
      Story.emit(Provider.turnCompleted(thread)),
      Story.fail(Provider.steerTurn, Provider.steerError("turn already completed")),
      Story.turnStarts(
        thread,
        new RegExp(String.raw`^\[Sent ${day}, delivered \d\d:\d\d\]\n\nOne more thing$`),
      ),
      Story.emit(Provider.turnCompleted(thread)),
      Story.turnStarts(
        thread,
        new RegExp(String.raw`^\[Sent ${day}, delivered \d\d:\d\d\]\n\nThen this$`),
      ),
      Story.emit(Provider.turnCompleted(thread)),

      Story.when(Thread.send(thread, "/review the diff")),
      Story.turnStarts(thread, "/review the diff"),
      Story.projection(thread, ({ messages, turnItems }) => {
        assert.notMatch(JSON.stringify([messages, turnItems]), /\[Sent /);
      }),
    );
  });
});
