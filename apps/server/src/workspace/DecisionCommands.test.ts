// oxlint-disable effecttsgo/node-builtin-import -- makes a Windows junction, which Effect cannot
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  NodeId,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
  EventId,
  type DecisionCommandRunResult,
  AuthSessionId,
  WS_METHODS,
} from "@concordia/contracts";
import { decisionCommandVersion } from "@concordia/shared/decisionCommand";
import * as HostProcess from "@concordia/shared/HostProcess";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as TestClock from "effect/testing/TestClock";

import { RPC_REQUIRED_SCOPES } from "../auth/RpcAuthorization.ts";
import * as ServerConfig from "../config.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import { makePersistenceLayers, makeThread } from "../../testkit/PersistenceFixtures.ts";
import * as DecisionCommands from "./DecisionCommands.ts";
import { snapshotRepository, snapshotSearch } from "./DecisionCommandSnapshot.ts";
import * as ProgramProtection from "./ProgramProtection.ts";

const ref = {
  threadId: ThreadId.make("thread:commands"),
  requestId: RuntimeRequestId.make("request:commands"),
  questionId: "release",
  blockIndex: 0,
};
const projectId = ProjectId.make("project:commands");
const nodeId = NodeId.make("node:commands");
const session = AuthSessionId.make("session:owner");
const HOST_PATH = "/usr/local/bin:/usr/bin:/bin";

// Windows' own rule for paths, on paths of this machine: it takes no notice of case.
const windowsPath = Layer.effect(
  Path.Path,
  Effect.map(Path.Path, (path) =>
    Path.Path.of({
      ...path,
      relative: (from, to) => NodePath.win32.relative(from, to).replaceAll("\\", "/"),
    }),
  ),
);

/** A chat whose open question holds one command, in real folders with the real programs. */
const setup = Effect.fn(function* (
  options: {
    readonly path?: string;
    readonly platform?: NodeJS.Platform;
    readonly status?: "pending" | "resolved";
    /** Which programs count as safe from the agent. The ones a test makes never really are. */
    readonly protects?: ((program: string) => boolean) | "for real";
  } = {},
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const base = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
  const root = path.join(base, "project");
  const state = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
  yield* fs.makeDirectory(root);
  const printed = yield* Deferred.make<string>();
  const started: string[] = [];
  // Tells a test that the program has printed, so it can act on a running one.
  const watchedSpawner = Layer.effect(
    ChildProcessSpawner.ChildProcessSpawner,
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      return ChildProcessSpawner.make((command) => {
        if (command._tag === "StandardCommand") started.push(command.command);
        return spawner.spawn(command).pipe(
          Effect.map((handle) =>
            ChildProcessSpawner.makeHandle({
              ...handle,
              stdout: handle.stdout.pipe(
                Stream.tap((chunk) => Deferred.succeed(printed, new TextDecoder().decode(chunk))),
              ),
            }),
          ),
        );
      });
    }),
  );
  const { protects = () => true } = options;
  const context = yield* Layer.build(
    DecisionCommands.layer.pipe(
      Layer.provideMerge(
        ProjectStore.layer.pipe(Layer.provideMerge(makePersistenceLayers().layerAll)),
      ),
      Layer.provide(watchedSpawner),
      Layer.provide(NodeCrypto.layer),
      Layer.provide(options.platform === "win32" ? windowsPath : Layer.empty),
      Layer.provide(ServerConfig.layerTest(root, state)),
      Layer.provide(Layer.succeed(HostProcess.Platform, options.platform ?? "linux")),
      Layer.provide(
        protects === "for real"
          ? Layer.empty
          : Layer.succeed(ProgramProtection.ProgramProtection, ({ program }) =>
              Effect.succeed(protects(program)),
            ),
      ),
      Layer.provide(
        Layer.succeed(HostProcess.Environment, {
          PATH: options.path ?? HOST_PATH,
          GIT_EXTERNAL_DIFF: "/bin/false",
        }),
      ),
      Layer.fresh,
    ),
  );
  const service = Context.get(context, DecisionCommands.DecisionCommands);
  const projections = Context.get(context, ProjectionStore.ProjectionStoreV2);
  const now = DateTime.makeUnsafe("2026-12-22T00:00:00.000Z");
  const at = DateTime.formatIso(now);
  yield* Context.get(context, ProjectStore.ProjectStoreV2).apply({
    sequence: 1,
    eventId: EventId.make("event:project"),
    aggregateKind: "project",
    aggregateId: projectId,
    occurredAt: at,
    commandId: null,
    causationEventId: null,
    correlationId: null,
    metadata: {},
    type: "project.created",
    payload: {
      projectId,
      title: "Commands",
      workspaceRoot: root,
      defaultModelSelection: null,
      scripts: [],
      createdAt: at,
      updatedAt: at,
    },
  });
  const event = { threadId: ref.threadId, occurredAt: now };
  const sink = Context.get(context, EventSink.EventSinkV2);
  const thread = makeThread(ref.threadId, now, { projectId, worktreePath: null });
  const request = {
    id: ref.requestId,
    nodeId,
    providerTurnId: null,
    nativeRequestRef: null,
    kind: "user_input",
    status: options.status ?? "pending",
    responseCapability: { type: "message" },
    createdAt: now,
    resolvedAt: options.status === "resolved" ? now : null,
  } as const;
  const closeQuestion = sink.write({
    events: [
      {
        ...event,
        id: EventId.make("event:closed"),
        type: "runtime-request.updated",
        payload: { ...request, status: "resolved", resolvedAt: now },
      },
    ],
  });
  const archiveChat = sink.write({
    events: [
      {
        ...event,
        id: EventId.make("event:archived"),
        type: "thread.archived",
        payload: { ...thread, archivedAt: now },
      },
    ],
  });
  const useFolder = (worktreePath: string | null) =>
    projections.apply({
      ...event,
      id: EventId.make("event:thread"),
      type: "thread.created",
      payload: makeThread(ref.threadId, now, { projectId, worktreePath }),
    });
  yield* useFolder(null);
  yield* projections.apply({
    ...event,
    id: EventId.make("event:request"),
    type: "runtime-request.updated",
    payload: request,
  });
  const write = (name: string, content: string, mode = 0o644) =>
    fs
      .makeDirectory(path.dirname(path.resolve(root, name)), { recursive: true })
      .pipe(
        Effect.andThen(fs.writeFileString(path.resolve(root, name), content)),
        Effect.andThen(fs.chmod(path.resolve(root, name), mode)),
      );
  const git = Effect.fn(function* (...args: ReadonlyArray<string>) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    return yield* spawner.string(
      ChildProcess.make(
        "git",
        ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args],
        { cwd: root, env: { GIT_CONFIG_GLOBAL: "/dev/null" }, extendEnv: true },
      ),
    );
  });
  const record = (command: string) =>
    projections.apply({
      ...event,
      id: EventId.make("event:question"),
      type: "turn-item.updated",
      payload: {
        id: TurnItemId.make("item:commands"),
        threadId: ref.threadId,
        runId: null,
        nodeId,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 1,
        status: "waiting",
        title: null,
        startedAt: now,
        completedAt: null,
        updatedAt: now,
        type: "user_input_request",
        requestId: ref.requestId,
        responseMode: "message",
        questions: [
          {
            id: ref.questionId,
            header: "Release",
            question: "Release now?",
            options: [],
            evidence: { blocks: [{ _tag: "command", command, output: "" }] },
          },
        ],
      },
    });
  let runs = 0;
  const inputFor = (command: string, runId = `run:${(runs += 1)}`) => ({
    ...ref,
    version: decisionCommandVersion(command),
    runId,
  });
  const run = (command: string, runId?: string) =>
    record(command).pipe(Effect.andThen(service.run(session, inputFor(command, runId))));
  /** Every file below the project with its size and time, Git's own included. */
  const snapshot = Effect.gen(function* () {
    const names = yield* fs.readDirectory(root, { recursive: true });
    const entries = yield* Effect.forEach(names.toSorted(), (name) =>
      fs.stat(path.join(root, name)).pipe(
        Effect.map((info) => [name, String(info.size), Option.getOrNull(info.mtime)?.getTime()]),
        Effect.orElseSucceed(() => [name]),
      ),
    );
    return JSON.stringify(entries);
  });
  return {
    base,
    state,
    root,
    useFolder,
    service,
    printed,
    started,
    pids: Deferred.await(printed),
    run,
    record,
    inputFor,
    write,
    git,
    snapshot,
    closeQuestion,
    archiveChat,
    fs,
    path,
  };
});

const outputOf = (result: DecisionCommandRunResult) => {
  assert.strictEqual(result._tag, "ran", JSON.stringify(result));
  return result._tag === "ran" ? result.output : "";
};
it.effect("searches the folder without secret files, however the command names them", () =>
  Effect.gen(function* () {
    const { run, write, fs, path, root, base, snapshot } = yield* setup();
    yield* write("src/a.ts", "const token = 1;\n");
    yield* write(".env", "token=secret-env\n");
    yield* write("certs/site.pem", "token secret-pem\n");
    yield* write("secrets/db.txt", "token secret-db\n");
    yield* write(".git/config", "token secret-git\n");
    yield* write("../outside.txt", "token outside\n");
    yield* fs.symlink(path.join(root, ".env"), path.join(root, "notes.txt"));
    yield* fs.symlink(path.join(base, "outside.txt"), path.join(root, "out.txt"));
    yield* fs.symlink(base, path.join(root, "up"));
    yield* fs.link(path.join(base, "outside.txt"), path.join(root, "hard.txt"));
    // An ignore file would hide this match from the person who checks the claim.
    yield* write(".gitignore", "src/hidden.ts\n");
    yield* write(".ignore", "src/hidden.ts\n");
    yield* write("src/hidden.ts", "token found\n");
    const before = yield* snapshot;

    const found = yield* run("rg -n token");
    assert.deepInclude(found, { outcome: "done", exitCode: 0 });
    assert.strictEqual(
      outputOf(found).trim(),
      "src/a.ts:1:const token = 1;\nsrc/hidden.ts:1:token found",
    );
    for (const glob of [".env", "**/.env", "*.pem", ".git/**", "secrets/**", "*"]) {
      const output = outputOf(yield* run(`rg -n -g '${glob}' token`));
      assert.notInclude(output, "secret", glob);
      assert.notInclude(output, "outside", glob);
    }
    assert.deepEqual(yield* run("rg token notes.txt"), {
      _tag: "refused",
      reason: "secret",
      detail: "notes.txt",
    });
    for (const link of ["out.txt", "up", "up/outside.txt", "missing", "hard.txt"]) {
      assert.deepInclude(yield* run(`rg token ${link}`), { reason: "path", detail: link });
    }
    assert.deepInclude(yield* run("rg nothing-like-this"), { outcome: "noOutput" });
    assert.deepInclude(yield* run("rg '('"), { outcome: "failed", exitCode: 2 });
    assert.strictEqual(yield* snapshot, before);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("reads Git history without starting anything a hostile repository names", () =>
  Effect.gen(function* () {
    const { run, write, git, fs, path, root, base, snapshot } = yield* setup();
    const marker = path.join(base, "marker");
    const evil = path.join(root, "evil.sh");
    yield* git("init", "-q", "-b", "main");
    yield* write("evil.sh", `#!/bin/sh\necho "$0 $*" >> ${marker}\n`, 0o755);
    yield* write(".gitattributes", "* diff=evil filter=evil\n");
    yield* write("a.txt", "one\n");
    yield* write("z.txt", "one\n");
    yield* write("config/.env", "KEY=secret-one\n");
    yield* git("add", "-A");
    yield* git("commit", "-qm", "first");
    yield* write("a.txt", "two\n");
    yield* write("z.txt", "two\n");
    yield* write("config/.env", "KEY=secret-two\n");
    yield* git("commit", "-qam", "second");
    yield* write("config/.env", "KEY=secret-three\n");
    yield* git("commit", "-qam", "only the secret");
    // A signed commit makes a signature check start gpg.program.
    const tree = (yield* git("rev-parse", "HEAD^{tree}")).trim();
    const parent = (yield* git("rev-parse", "HEAD")).trim();
    yield* write(
      "commit.txt",
      `tree ${tree}\nparent ${parent}\nauthor T <t@e> 1 +0000\ncommitter T <t@e> 1 +0000\ngpgsig -----BEGIN PGP SIGNATURE-----\n x\n -----END PGP SIGNATURE-----\n\nsigned\n`,
    );
    const signed = (yield* git("hash-object", "-t", "commit", "-w", "commit.txt")).trim();
    yield* git("update-ref", "refs/heads/main", signed);
    for (const [key, value] of [
      ["core.fsmonitor", evil],
      ["core.pager", evil],
      ["pager.log", "true"],
      ["pager.show", evil],
      ["core.hooksPath", root],
      ["core.sshCommand", evil],
      ["core.worktree", "/tmp"],
      ["diff.external", evil],
      ["diff.evil.command", evil],
      ["diff.evil.textconv", evil],
      ["filter.evil.smudge", evil],
      ["filter.evil.clean", evil],
      ["diff.submodule", "diff"],
      ["gpg.program", evil],
      ["gpg.openpgp.program", evil],
      ["log.showSignature", "true"],
      ["format.pretty", "%G? %GS %s"],
      ["alias.log", `!${evil}`],
      ["trace2.eventTarget", marker],
      ["trace2.normalTarget", marker],
      ["remote.origin.url", `ext::${evil}`],
      ["remote.origin.promisor", "true"],
      ["extensions.partialClone", "origin"],
      ["protocol.ext.allow", "always"],
    ]) {
      yield* git("config", key!, value!);
    }
    // Git would open both of these files from outside the project.
    yield* write("../order.txt", "z.txt\na.txt\n");
    yield* write("../include.cfg", `[diff]\n\torderFile = ${base}/order.txt\n`);
    yield* git("config", "include.path", path.join(base, "include.cfg"));
    yield* write(".git/info/attributes", "* diff=evil filter=evil\n");
    // The trap works: Git as a terminal would run it does start the script.
    yield* git("-c", "core.worktree=.", "show", "--ext-diff", "HEAD~1").pipe(Effect.ignore);
    assert.isTrue(yield* fs.exists(marker));
    yield* fs.remove(marker);
    const before = yield* snapshot;

    const outputs = yield* Effect.forEach(
      [
        "git log",
        "git log -p",
        "git log -p --stat -n 9 main",
        "git log --oneline -n 2",
        "git log --name-only --since 1970-01-01",
        "git show",
        "git show HEAD~1",
        "git show --stat HEAD~2",
        "git show HEAD:a.txt",
        "git diff HEAD~3 HEAD",
        "git diff --stat HEAD~3..HEAD",
        "git diff HEAD~3...HEAD -- a.txt config",
        "git log -p -- config",
        "git show HEAD:config",
      ],
      (command) => run(command).pipe(Effect.map(outputOf)),
    );
    for (const output of outputs) {
      assert.notInclude(output, "secret-");
      assert.notInclude(output, ".env");
    }
    assert.include(outputs[0]!, "signed");
    assert.include(outputs[1]!, "+two");
    // A commit that touched only a secret file still shows, without the file.
    assert.include(outputs[1]!, "only the secret");
    assert.include(outputs[6]!, "only the secret");
    assert.strictEqual(outputs[8], "two\n");
    assert.include(outputs[9]!, "-one\n+two");
    assert.isBelow(outputs[9]!.indexOf("a/a.txt"), outputs[9]!.indexOf("a/z.txt"));

    assert.deepInclude(yield* run("git show HEAD:missing.txt"), {
      reason: "notInCommit",
      detail: "missing.txt",
    });
    // An id of a file, a missing object that a partial clone would fetch, and an option.
    const blob = (yield* git("rev-parse", "HEAD:config/.env")).trim();
    for (const name of [blob, "0123456789012345678901234567890123456789", "nope"]) {
      assert.deepInclude(yield* run(`git show ${name}`), { reason: "revision", detail: name });
    }
    assert.isFalse(yield* fs.exists(marker));
    assert.strictEqual(yield* snapshot, before);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("keeps secret files out of a patch by one rule, whatever Git thinks of the name", () =>
  Effect.gen(function* () {
    const { run, write, git } = yield* setup();
    yield* git("init", "-q", "-b", "main");
    // A long s is an s without case for Unicode, but not for Git. The rest are odd in other ways.
    const names = ["\u017fecrets.yml", "deep/\u017fecret/a.txt", "\u212aubeconfig", "secrets.a\nb"];
    yield* write("a.txt", "one\n");
    yield* git("add", "-A");
    yield* git("commit", "-qm", "first");
    for (const name of names) yield* write(name, "KEY=hidden-one\n");
    yield* write("a.txt", "two\n");
    yield* git("add", "-A");
    yield* git("commit", "-qm", "adds them");
    yield* git("checkout", "-qb", "side", "HEAD~1");
    for (const name of names) yield* write(name, "KEY=hidden-side\n");
    yield* write("side.txt", "side\n");
    yield* git("add", "-A");
    yield* git("commit", "-qm", "on the side");
    yield* git("checkout", "-q", "main");
    yield* git("merge", "-q", "-s", "ours", "-m", "merges them", "side");
    for (const command of [
      "git log -p",
      "git log --stat",
      "git log --name-only --oneline",
      "git log -p -- deep a.txt",
      "git show",
      "git show --stat",
      "git show HEAD~1",
      "git show --name-only HEAD~1 side",
      "git diff HEAD~2 HEAD",
      "git diff --name-only HEAD~2..side",
    ]) {
      const output = outputOf(yield* run(command));
      assert.notMatch(output, /hidden|ecret|ubeconfig|\\305|\\342/, command);
    }
    const shown = outputOf(yield* run("git log -p"));
    for (const kept of ["merges them", "on the side", "adds them", "first", "+two", "+side"]) {
      assert.include(shown, kept);
    }
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("draws no patch with a secret file whose name Git cannot be told", () =>
  Effect.gen(function* () {
    const { run, root, git } = yield* setup();
    yield* git("init", "-q", "-b", "main");
    // The first byte is no text, so the name does not survive being read as text.
    const name = Buffer.concat([
      Buffer.from(`${root}/`),
      Buffer.from([0xff]),
      Buffer.from("\u017fecrets.yml"),
    ]);
    yield* Effect.promise(() => NodeFSP.writeFile(name, "KEY=hidden\n"));
    yield* git("add", "-A");
    yield* git("commit", "-qm", "first");
    assert.deepInclude(yield* run("git show"), { _tag: "refused", reason: "secret" });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("checks the commits that move up when a secret file leaves one out", () =>
  Effect.gen(function* () {
    const { run, write, git } = yield* setup();
    yield* git("init", "-q", "-b", "main");
    const commit = Effect.fnUntraced(function* (names: ReadonlyArray<string>, title: string) {
      for (const name of names) yield* write(name, "KEY=hidden\n");
      yield* git("add", "-A");
      yield* git("commit", "-qm", title);
    });
    yield* write("deep/b.txt", "plain\n");
    yield* commit(["deep/\u017fecrets.one"], "first");
    yield* commit(["deep/\u017fecrets.two"], "second");
    yield* commit(["deep/\u017fecrets.three"], "third");
    const output = outputOf(yield* run("git log -p -n 1 -- deep"));
    assert.include(output, "+plain");
    assert.notMatch(output, /hidden|ecrets/);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("shows no commit of a long history whose files it has not checked", () =>
  Effect.gen(function* () {
    const { run, write, git } = yield* setup();
    yield* git("init", "-q", "-b", "main");
    yield* write("\u017fecrets.yml", "KEY=hidden\n");
    for (let index = 0; index < 4; index += 1) {
      yield* Effect.forEach(
        Array.from({ length: 300 }, (_, file) => `${file}-${"long".repeat(60)}`),
        (name) => write(name, `${index}\n`),
        { concurrency: 16 },
      );
      yield* git("add", "-A");
      yield* git("commit", "-qm", `commit ${index}`);
    }
    // Git shortens the names here, so only their list is longer than the limit.
    const stat = yield* run("git log --stat --oneline");
    assert.deepInclude(stat, { outcome: "partial", limit: "size" });
    const commits = Array.from(outputOf(stat).matchAll(/^[0-9a-f]+ (commit \d)$/gm), ([, m]) => m);
    assert.deepEqual(commits, ["commit 3", "commit 2", "commit 1"]);
    assert.deepInclude(yield* run("git log --stat -n 2"), { outcome: "done" });
    assert.deepInclude(yield* run("git log"), { outcome: "done" });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("reads only the chat's own repository", () =>
  Effect.gen(function* () {
    const { run, write, git, fs, path, root, base, useFolder } = yield* setup();
    assert.deepInclude(yield* run("git log"), { reason: "repository" });
    yield* git("init", "-q", "-b", "main");
    yield* write("a.txt", "one\n");
    yield* git("add", "-A");
    yield* git("commit", "-qm", "first");
    const worktree = path.join(base, "worktree");
    yield* git("worktree", "add", "-q", "-b", "chat", worktree);
    yield* git("worktree", "add", "-q", "-b", "other", path.join(base, "other"));

    yield* useFolder(worktree);
    assert.include(outputOf(yield* run("git log --oneline")), "first");
    const link = yield* fs.readFileString(path.join(worktree, ".git"));
    for (const target of [
      link.replace("worktrees/worktree", "worktrees/other"),
      `gitdir: ${path.join(root, ".git")}\n`,
      "gitdir: ../project/.git/worktrees/missing\n",
    ]) {
      yield* fs.writeFileString(path.join(worktree, ".git"), target);
      assert.deepInclude(yield* run("git log"), { reason: "repository" }, target);
    }

    yield* useFolder(null);
    const alternates = path.join(root, ".git/objects/info/alternates");
    yield* fs.writeFileString(alternates, path.join(base, "elsewhere/.git/objects"));
    assert.deepInclude(yield* run("git log"), { reason: "repository" });
    yield* fs.remove(alternates);
    // Git's errors quote lines of these files, and a linked object is another repository's.
    yield* write("../outside.txt", "outside line\n");
    for (const name of [
      "packed-refs",
      "shallow",
      `objects/ab/${"0".repeat(38)}`,
      "refs/heads/deep/er",
      "refs/linked",
    ]) {
      const link = path.join(root, ".git", name);
      yield* fs.makeDirectory(path.dirname(link), { recursive: true });
      yield* fs.symlink(path.join(base, "outside.txt"), link);
      assert.deepInclude(yield* run("git log"), { reason: "repository" }, name);
      yield* fs.remove(link);
    }
    yield* write(".git/shallow", "SECRET line\n");
    assert.deepInclude(yield* run("git log"), { reason: "repository" });
    yield* fs.remove(path.join(root, ".git/shallow"));
    assert.include(outputOf(yield* run("git log --oneline main@{0}")), "first");
    assert.include(outputOf(yield* run("git log --oneline")), "first");
    yield* fs.rename(path.join(root, ".git"), path.join(base, "moved.git"));
    yield* fs.symlink(path.join(base, "moved.git"), path.join(root, ".git"));
    assert.deepInclude(yield* run("git log"), { reason: "repository" });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("never starts a program from the project", () =>
  Effect.gen(function* () {
    const { fs, path, base } = yield* setup();
    const root = path.join(base, "unused");
    yield* fs.makeDirectory(root);
    const chat = yield* setup({ path: `:.:bin:${base}` });
    const bin = path.join(chat.root, "bin");
    for (const name of ["rg", "git", "git.exe", "rg.cmd"]) {
      yield* chat.write(`bin/${name}`, `#!/bin/sh\ntouch ${chat.base}/marker\n`, 0o755);
    }
    yield* chat.write("a.txt", "one\n");
    yield* chat.git("init", "-q");
    const linked = path.join(chat.base, "linked");
    yield* fs.symlink(bin, linked);
    assert.deepInclude(yield* chat.run("rg one"), { reason: "programMissing", detail: "rg" });
    for (const search of [bin, linked, `${bin}:${linked}`]) {
      const again = yield* setup({ path: search });
      // The same folder, now the project of this chat too.
      yield* again.useFolder(chat.root);
      assert.deepInclude(yield* again.run("rg one"), { reason: "programMissing" }, search);
      assert.deepInclude(yield* again.run("git log"), { reason: "programMissing" }, search);
    }
    assert.isFalse(yield* fs.exists(path.join(chat.base, "marker")));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect.skipIf(HostProcess.Platform.defaultValue() !== "linux")(
  "uses the git of the system, unless this server could change it",
  () =>
    Effect.gen(function* () {
      const chat = yield* setup({ protects: "for real" });
      yield* chat.git("init", "-q", "-b", "main");
      yield* chat.git("commit", "-qm", "first", "--allow-empty");
      const runAs = (userId: number) =>
        chat.run("git log").pipe(Effect.provideService(HostProcess.UserId, userId));
      assert.deepEqual(yield* runAs(0), {
        _tag: "refused",
        reason: "programUnsafe",
        detail: "git",
      });
      assert.include(outputOf(yield* runAs(1000)), "first");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("on Windows starts only an .exe, and none from the project", () =>
  Effect.gen(function* () {
    const tools = yield* setup();
    yield* tools.write("rg.cmd", "#!/bin/sh\necho batch\n", 0o755);
    yield* tools.write("rg.bat", "#!/bin/sh\necho batch\n", 0o755);
    yield* tools.write("rg", "#!/bin/sh\necho no extension\n", 0o755);
    const without = yield* setup({ platform: "win32", path: `"${tools.root}"` });
    assert.deepInclude(yield* without.run("rg one"), { reason: "programMissing" });

    yield* tools.write("rg.exe", "#!/bin/sh\necho real\n", 0o755);
    const chat = yield* setup({ platform: "win32", path: `.;${tools.root}` });
    yield* chat.write("rg.exe", "#!/bin/sh\necho planted\n", 0o755);
    assert.strictEqual(outputOf(yield* chat.run("rg one")), "real\n");

    // The Git on PATH is a launcher. The Git behind it starts, and nothing else.
    yield* tools.write("Git/cmd/git.exe", "#!/bin/sh\nexit 1\n", 0o755);
    yield* tools.write("Git/mingw64/bin/git.exe", "#!/bin/sh\nexit 1\n", 0o755);
    const real = tools.path.join(tools.root, "Git/mingw64/bin/git.exe");
    for (const directory of ["Git/cmd", "Git/mingw64/bin"]) {
      const git = yield* setup({
        platform: "win32",
        path: tools.path.join(tools.root, directory),
      });
      yield* git.write("a.txt", "one\n");
      yield* git.git("init", "-q", "-b", "main");
      assert.deepInclude(yield* git.run("git show main"), { reason: "revision" });
      assert.deepEqual(git.started, [real], directory);
    }
    // Nobody knows which Git a launcher without a known one behind it starts.
    yield* tools.write("Other/cmd/git.exe", "#!/bin/sh\nexit 1\n", 0o755);
    const unknown = yield* setup({
      platform: "win32",
      path: tools.path.join(tools.root, "Other/cmd"),
    });
    assert.deepInclude(yield* unknown.run("git log"), { reason: "programMissing" });
    assert.deepEqual(unknown.started, []);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("starts only a program the agent cannot change, wherever it is on PATH", () =>
  Effect.gen(function* () {
    const tools = yield* setup();
    yield* tools.write("shared/rg", "#!/bin/sh\necho planted\n", 0o755);
    yield* tools.write("system/rg", "#!/bin/sh\necho real\n", 0o755);
    const shared = tools.path.join(tools.root, "shared");
    const system = tools.path.join(tools.root, "system");
    const real = tools.path.join(system, "rg");
    const both = yield* setup({
      path: `${shared}:${system}`,
      protects: (program) => program === real,
    });
    assert.strictEqual(outputOf(yield* both.run("rg one")), "real\n");
    assert.deepEqual(both.started, [real]);
    // Outside the project, and still a folder that an agent can write to.
    const only = yield* setup({ path: shared, protects: "for real" });
    assert.deepEqual(yield* only.run("rg one"), {
      _tag: "refused",
      reason: "programUnsafe",
      detail: "rg",
    });
    assert.deepEqual(only.started, []);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// Starts nothing, so this also runs on Windows, where a junction needs no rights.
it.effect("refuses a Git launcher on PATH whose real Git lies in the project", () =>
  Effect.gen(function* () {
    const tools = yield* setup();
    const install = tools.path.join(tools.root, "Git");
    yield* tools.write("Git/cmd/git.exe", "launcher", 0o755);
    const chat = yield* setup({ platform: "win32", path: tools.path.join(install, "cmd") });
    yield* chat.write("bin/git.exe", "planted", 0o755);
    yield* Effect.promise(() =>
      NodeFSP.symlink(chat.root, tools.path.join(install, "mingw64"), "junction"),
    );
    assert.deepEqual(yield* chat.run("git log"), {
      _tag: "refused",
      reason: "programMissing",
      detail: "git",
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("runs nothing for a question that is closed or a command it does not allow", () =>
  Effect.gen(function* () {
    const closed = yield* setup({ status: "resolved" });
    yield* closed.write("a.txt", "one\n");
    assert.deepEqual(yield* closed.run("rg one"), { _tag: "refused", reason: "closed" });
    const open = yield* setup();
    yield* open.write("a.txt", "one\n");
    yield* open.write("pre.sh", `#!/bin/sh\ntouch ${open.base}/marker\n`, 0o755);
    assert.deepInclude(yield* open.run("rg --pre ./pre.sh one"), { reason: "flag" });
    assert.deepInclude(yield* open.run("git log --output=a.txt"), { reason: "flag" });
    assert.deepEqual(yield* open.service.run(session, { ...open.inputFor("x"), blockIndex: 1 }), {
      _tag: "refused",
      reason: "closed",
    });
    assert.isFalse(yield* open.fs.exists(open.path.join(open.base, "marker")));
    assert.strictEqual(yield* open.fs.readFileString(open.path.join(open.root, "a.txt")), "one\n");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it("needs the scope of a terminal", () => {
  for (const method of [WS_METHODS.decisionCommandRun, WS_METHODS.decisionCommandStop]) {
    assert.strictEqual(RPC_REQUIRED_SCOPES[method], "terminal:operate");
  }
});

it.effect("works in the server's own folder, where no sandboxed agent writes", () =>
  Effect.gen(function* () {
    const tools = yield* setup();
    yield* tools.write("rg", "#!/bin/sh\npwd\n", 0o755);
    const chat = yield* setup({ path: tools.root });
    const copy = outputOf(yield* chat.run("rg one")).trim();
    assert.strictEqual(chat.path.basename(chat.path.dirname(copy)), "command-runs");
    assert.isTrue(copy.startsWith(chat.state), copy);
    assert.isFalse(yield* chat.fs.exists(copy));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("starts only the text the person read", () =>
  Effect.gen(function* () {
    const chat = yield* setup();
    yield* chat.write("a.txt", "one\n");
    yield* chat.record("rg one");
    assert.deepEqual(yield* chat.service.run(session, chat.inputFor("rg two")), {
      _tag: "refused",
      reason: "changed",
    });
    assert.deepInclude(yield* chat.service.run(session, chat.inputFor("rg one")), {
      outcome: "done",
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// Both ways to check an open file, and no shell script, so this also runs on Windows.
it.effect("copies only files that lie in the folder", () =>
  Effect.gen(function* () {
    const host = yield* HostProcess.Platform;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const base = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
    const folder = path.join(base, "project");
    const outside = path.join(base, "outside");
    yield* fs.makeDirectory(path.join(folder, "src"), { recursive: true });
    yield* fs.makeDirectory(outside);
    yield* fs.writeFileString(path.join(folder, "src/a.ts"), "inside");
    yield* fs.writeFileString(path.join(folder, ".env"), "secret");
    yield* fs.writeFileString(path.join(outside, "b.ts"), "outside");
    yield* fs.link(path.join(outside, "b.ts"), path.join(folder, "src/hard.ts"));
    // A junction needs no rights on Windows, and is a plain link elsewhere.
    yield* Effect.promise(() => NodeFSP.symlink(outside, path.join(folder, "link"), "junction"));
    const copy = Effect.fnUntraced(function* (
      platform: NodeJS.Platform,
      paths: ReadonlyArray<string>,
      limits = {},
    ) {
      const destination = yield* fs.makeTempDirectoryScoped();
      yield* snapshotSearch({
        folder,
        paths,
        includeHidden: true,
        destination,
        platform,
        limits: { files: 10, bytes: 1_000, ...limits },
      });
      const names = yield* fs.readDirectory(destination, { recursive: true });
      return names.map((name) => name.replaceAll("\\", "/")).toSorted();
    });
    for (const platform of host === "linux" ? (["linux", "win32"] as const) : [host]) {
      assert.deepEqual(yield* copy(platform, ["."]), ["src", "src/a.ts"]);
      // As if a folder were swapped for a link after its path was checked.
      for (const name of ["link/b.ts", "src/hard.ts"]) {
        const error = yield* Effect.flip(copy(platform, [name]));
        assert.strictEqual(error.reason, "elsewhere", name);
      }
      // Windows also loads libraries from the folder that a program starts in.
      yield* fs.writeFileString(path.join(folder, "version.dll"), "MZ planted");
      yield* fs.writeFileString(path.join(folder, "src/deeper.dll"), "MZ planted");
      assert.strictEqual(
        (yield* copy(platform, ["."])).includes("version.dll"),
        platform !== "win32",
        platform,
      );
      yield* fs.remove(path.join(folder, "version.dll"));
      yield* fs.remove(path.join(folder, "src/deeper.dll"));
      for (const limits of [{ files: 1 }, { bytes: 3 }]) {
        const error = yield* Effect.flip(copy(platform, ["."], limits));
        assert.strictEqual(error.reason, "tooLarge");
      }
    }
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("on Windows takes a folder that differs only in case for another folder", () =>
  Effect.gen(function* () {
    const tools = yield* setup();
    yield* tools.write("rg.exe", `#!/bin/sh\nexec /usr/bin/rg "$@"\n`, 0o755);
    yield* tools.write("mingw64/bin/git.exe", `#!/bin/sh\nexec /usr/bin/git "$@"\n`, 0o755);
    const chat = yield* setup({
      platform: "win32",
      path: `${tools.root};${tools.path.join(tools.root, "mingw64/bin")}`,
    });
    const { fs, path, base, root, run, write } = chat;
    yield* write("src/a.ts", "token inside\n");
    yield* write("../PROJECT/src/b.ts", "token outside\n");
    yield* write("../PROJECT/b.ts", "token outside\n");
    const twin = path.join(base, "PROJECT");
    yield* fs.symlink(path.join(twin, "src"), path.join(root, "SRC"));
    yield* fs.symlink(twin, path.join(root, "twin"));
    assert.strictEqual(outputOf(yield* run("rg token")), "src/a.ts:token inside\n");
    assert.strictEqual(outputOf(yield* run("rg token src")), "src/a.ts:token inside\n");
    for (const named of ["SRC", "SRC/b.ts", "twin", "twin/b.ts"]) {
      assert.deepInclude(yield* run(`rg token ${named}`), { reason: "path", detail: named });
    }

    yield* chat.git("init", "-q", "-b", "main", twin);
    yield* chat.git("-C", twin, "add", "-A");
    yield* chat.git("-C", twin, "commit", "-qm", "of the other project");
    yield* fs.symlink(path.join(twin, ".git"), path.join(root, ".git"));
    assert.deepInclude(yield* run("git log"), { reason: "repository" });
    // As if a folder were swapped for such a link after its path was checked.
    const destination = yield* fs.makeTempDirectoryScoped();
    const error = yield* snapshotSearch({
      folder: root,
      paths: ["SRC/b.ts"],
      includeHidden: true,
      destination,
      platform: "win32",
    }).pipe(Effect.flip);
    assert.strictEqual(error.reason, "elsewhere");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("counts refs, reflogs and folders toward the limits of the copy", () =>
  Effect.gen(function* () {
    const { fs, path, root, write, git } = yield* setup();
    yield* git("init", "-q", "-b", "main");
    yield* write("a.txt", "one\n");
    yield* git("add", "-A");
    yield* git("commit", "-qm", "first");
    const id = (yield* git("rev-parse", "HEAD")).trim();
    const gitDirectory = path.join(root, ".git");
    const copy = Effect.fnUntraced(function* (limits: { files?: number; bytes?: number }) {
      const destination = yield* fs.makeTempDirectoryScoped();
      const error = yield* snapshotRepository({
        gitDirectory,
        commonDirectory: gitDirectory,
        includeReflogs: true,
        destination,
        platform: "linux",
        limits: { files: 1_000, bytes: 3_000, ...limits },
      }).pipe(Effect.flip, Effect.option);
      const names = yield* fs.readDirectory(destination, { recursive: true });
      const infos = yield* Effect.forEach(names, (name) => fs.stat(path.join(destination, name)));
      const files = infos.filter(({ type }) => type === "File");
      return {
        reason: Option.getOrNull(error)?.reason ?? null,
        bytes: files.reduce((sum, { size }) => sum + Number(size), 0),
      };
    });
    assert.strictEqual((yield* copy({})).reason, null);
    const large = {
      "packed-refs": Array.from({ length: 80 }, (_, at) => `${id} refs/tags/v${at}\n`).join(""),
      "logs/HEAD": `${id} ${id} T <t@e> 1 +0000\t${"x".repeat(4_000)}\n`,
      "logs/refs/heads/main": `${id} ${id} T <t@e> 1 +0000\t${"x".repeat(4_000)}\n`,
    };
    for (const [name, content] of Object.entries(large)) {
      const target = path.join(gitDirectory, name);
      const before = yield* fs.readFileString(target).pipe(Effect.option);
      yield* fs.writeFileString(target, content);
      const { reason, bytes } = yield* copy({});
      assert.strictEqual(reason, "tooLarge", name);
      assert.isAtMost(bytes, 3_000, name);
      yield* Option.match(before, {
        onNone: () => fs.remove(target),
        onSome: (old) => fs.writeFileString(target, old),
      });
    }
    // Empty folders take time too, although nothing of them is copied.
    for (let index = 0; index < 60; index += 1) {
      yield* fs.makeDirectory(path.join(gitDirectory, `refs/heads/empty-${index}`));
      yield* fs.makeDirectory(path.join(root, `src/empty-${index}`), { recursive: true });
    }
    assert.strictEqual((yield* copy({ files: 50 })).reason, "tooLarge");
    const search = yield* snapshotSearch({
      folder: root,
      paths: ["src"],
      includeHidden: false,
      destination: yield* fs.makeTempDirectoryScoped(),
      platform: "linux",
      limits: { files: 50, bytes: 3_000 },
    }).pipe(Effect.flip);
    assert.strictEqual(search.reason, "tooLarge");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

const slowProgram = Effect.fn(function* (script: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const bin = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
  yield* fs.writeFileString(path.join(bin, "rg"), `#!/bin/sh\n${script}\nexec sleep 60\n`);
  yield* fs.chmod(path.join(bin, "rg"), 0o755);
  return yield* setup({ path: bin });
});

it.effect("stops at the time limit with what was printed, and runs one at a time", () =>
  Effect.gen(function* () {
    const chat = yield* slowProgram("echo first line");
    const running = yield* Effect.forkChild(chat.run("rg one"));
    yield* Deferred.await(chat.printed);
    assert.deepInclude(yield* chat.service.run(session, chat.inputFor("rg one")), {
      reason: "busy",
    });
    yield* TestClock.adjust("10 seconds");
    assert.deepEqual(yield* Fiber.join(running), {
      _tag: "ran",
      outcome: "partial",
      limit: "time",
      output: "first line\n",
      exitCode: null,
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("counts everything a run prints toward one size limit", () =>
  Effect.gen(function* () {
    const flood = (bytes: number) => `head -c ${bytes} /dev/zero | tr '\\0' 'a'`;
    const large = yield* slowProgram(flood(300_000));
    const partial = yield* large.run("rg one");
    assert.deepInclude(partial, { outcome: "partial", limit: "size" });
    assert.strictEqual(outputOf(partial).length, 200_000);
    // Half on each stream, and what the error stream printed is not shown.
    const both = yield* slowProgram(`${flood(150_000)}\n${flood(150_000)} >&2`);
    assert.deepInclude(yield* both.run("rg one"), { outcome: "partial", limit: "size" });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("stops only for the session and run that started it", () =>
  Effect.gen(function* () {
    const chat = yield* slowProgram("echo first line");
    const running = yield* Effect.forkChild(chat.run("rg one", "mine"));
    yield* Deferred.await(chat.printed);
    yield* chat.service.stop(AuthSessionId.make("session:other"), { runId: "mine" });
    yield* chat.service.stop(session, { runId: "earlier" });
    assert.deepInclude(yield* chat.service.run(session, chat.inputFor("rg one")), {
      reason: "busy",
    });
    yield* chat.service.stop(session, { runId: "mine" });
    assert.deepInclude(yield* Fiber.join(running), {
      outcome: "stopped",
      output: "first line\n",
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    if (!NodeFS.existsSync(`/proc/${pid}/stat`)) return true;
    // A dead process keeps its number until its new parent collects it, which a container's may not.
    const stat = NodeFS.readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2, stat.lastIndexOf(")") + 3) !== "Z";
  } catch {
    return false;
  }
};

it.effect.each(["closeQuestion", "archiveChat"] as const)(
  "%s ends the run with every program it started, and frees the slot only then",
  (action) =>
    Effect.gen(function* () {
      // Neither ends on the first signal.
      const chat = yield* slowProgram(
        "trap '' TERM\nsleep 60 &\necho $! $$\nwhile :; do sleep 1; done",
      );
      const running = yield* Effect.forkChild(chat.run("rg one", "mine"));
      yield* Deferred.await(chat.printed);
      const pids = (yield* chat.pids).trim().split(" ").map(Number);
      assert.strictEqual(pids.length, 2);
      assert.isTrue(pids.every(isAlive));
      yield* chat[action];
      const busy = yield* chat.service.run(session, chat.inputFor("rg one"));
      assert.deepInclude(busy, { reason: "busy" });
      assert.isTrue(isAlive(pids[1]!));
      assert.deepEqual(yield* Fiber.join(running), { _tag: "refused", reason: "closed" });
      assert.deepEqual(pids.map(isAlive), [false, false]);
      const after = yield* chat.service.run(session, chat.inputFor("rg one"));
      assert.deepInclude(after, { reason: "closed" });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
