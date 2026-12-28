// oxlint-disable-next-line effecttsgo/node-builtin-import -- Runs Git beside the service under test.
import * as NodeChildProcess from "node:child_process";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as HostProcess from "@concordia/shared/HostProcess";
import * as GitAnswers from "./GitAnswers.ts";

const makeRepository = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const answers = yield* GitAnswers.GitAnswers;
  const root = yield* fileSystem.makeTempDirectoryScoped({ prefix: "git-answers-" });
  const cwd = path.join(root, "repository");
  yield* fileSystem.makeDirectory(cwd);
  const env = {
    PATH: (yield* HostProcess.Environment).PATH,
    HOME: root,
    GIT_TRACE_BARE: "0",
    USERPROFILE: root,
    GIT_AUTHOR_NAME: "Test",
    GIT_AUTHOR_EMAIL: "test@example.com",
    GIT_COMMITTER_NAME: "Test",
    GIT_COMMITTER_EMAIL: "test@example.com",
  };
  const git = (...args: ReadonlyArray<string>) => {
    const { status, stdout, stderr } = NodeChildProcess.spawnSync("git", args, {
      cwd,
      env,
      encoding: "utf8",
    });
    return { exitCode: status ?? -1, stdout, stderr, stdoutTruncated: false };
  };
  git("init", "-q", "-b", "main");
  git("commit", "-q", "--allow-empty", "-m", "first");
  git("remote", "add", "origin", "https://example.com/a.git");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
  git("branch", "-q", "--set-upstream-to", "origin/main");
  let processes = 0;
  const ask = (args: ReadonlyArray<string>) =>
    answers.answer({ cwd, args, env, maxOutputBytes: 1_000_000 }, (asked) =>
      Effect.sync(() => {
        processes += 1;
        return git(...asked);
      }),
    );
  const writeHome = (contents: string) =>
    Effect.orDie(fileSystem.writeFileString(path.join(root, ".gitconfig"), contents));
  return { git, ask, writeHome, processes: () => processes };
});

const QUESTIONS: ReadonlyArray<ReadonlyArray<string>> = [
  ["config", "--get", "remote.origin.url"],
  ["config", "--null", "--get-regexp", "^(core\\.(eol|autocrlf)|filter\\..*)$"],
  ["remote", "-v"],
  ["symbolic-ref", "--quiet", "HEAD"],
  ["rev-parse", "--path-format=absolute", "--show-toplevel", "--verify", "--quiet", "HEAD"],
  ["rev-parse", "--symbolic-full-name", "main@{upstream}", "refs/remotes/origin/HEAD"],
  ["rev-list", "--left-right", "--count", "refs/heads/main...main@{upstream}"],
  ["show-ref", "--verify", "--hash", "refs/heads/main"],
  // Made by one of the changes below.
  ["show-ref", "--verify", "--hash", "refs/heads/other"],
  ["merge-base", "--end-of-options", "refs/remotes/origin/main", "HEAD"],
  ["for-each-ref", "--format=%(refname)%00%(upstream:short)%00%(objectname)", "refs/heads/main"],
  [
    "for-each-ref",
    "--format=%(refname)%00%(upstream:short)%00%(upstream:remotename)%00%(objectname)",
    "refs/heads",
  ],
  ["for-each-ref", "--format=%(objectname) %(refname)", "HEAD", "refs/"],
  ["show-ref", "--head"],
  ["log", "--walk-reflogs", "-n", "9", "--date=unix", "--format=%H %gd %gs", "HEAD", "--"],
];

it.layer(GitAnswers.layer.pipe(Layer.provideMerge(NodeServices.layer)))("GitAnswers", (it) => {
  it.effect("answers what Git would say now, whatever changed since it was asked", () =>
    Effect.gen(function* () {
      const { git, ask, writeHome } = yield* makeRepository;
      const changes = (
        [
          ["a commit", ["commit", "-q", "--allow-empty", "-m", "second"]],
          ["a fetched ref", ["update-ref", "refs/remotes/origin/main", "HEAD"]],
          ["packed refs", ["pack-refs", "--all"]],
          ["a commit over a packed ref", ["commit", "-q", "--allow-empty", "-m", "third"]],
          ["a tag that shares the upstream's name", ["tag", "origin/main"]],
          ["another remote address", ["remote", "set-url", "origin", "https://example.com/b.git"]],
          ["another branch", ["switch", "-q", "-c", "other"]],
          ["a branch in a folder", ["branch", "-q", "team/task"]],
          ["a branch less", ["branch", "-q", "-D", "team/task"]],
          ["no upstream", ["branch", "-q", "--unset-upstream", "main"]],
          ["a replaced commit", ["replace", "HEAD", "HEAD~1"]],
          ["a detached HEAD", ["checkout", "-q", "--detach"]],
        ] as const
      ).map(([name, args]) => [name, () => Effect.sync(() => git(...args))] as const);
      const homeChanges = [
        [
          "an address rewritten in the user's config",
          '[url "https://m/"]\n\tinsteadOf = https://\n',
        ],
        ["an include of a file that is not there", "[include]\n\tpath = ~/more\n"],
        ["a setting in the user's config", "[core]\n\teol = lf\n"],
      ].map(([name, contents]) => [name!, () => writeHome(contents!)] as const);
      for (const [name, change] of [
        ["nothing", () => Effect.void] as const,
        ...changes,
        ...homeChanges,
      ]) {
        yield* change();
        for (const args of QUESTIONS) {
          assert.deepStrictEqual(yield* ask(args), git(...args), `${args.join(" ")} after ${name}`);
        }
      }
    }),
  );

  it.effect("starts no process for a question asked again, and one more after a commit", () =>
    Effect.gen(function* () {
      const { git, ask, processes } = yield* makeRepository;
      for (const args of QUESTIONS) yield* ask(args);
      const asked = processes();
      for (const args of QUESTIONS) yield* ask(args);
      assert.strictEqual(processes(), asked);
      git("commit", "-q", "--allow-empty", "-m", "second");
      yield* ask(["remote", "-v"]);
      yield* ask(["symbolic-ref", "--quiet", "HEAD"]);
      assert.strictEqual(processes(), asked);
      yield* ask(["merge-base", "--end-of-options", "refs/remotes/origin/main", "HEAD"]);
      assert.strictEqual(processes(), asked + 1);
    }),
  );
});
