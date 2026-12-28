import { assert, describe, it } from "@effect/vitest";
import type { FeedbackSendInput } from "@concordia/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as GitHubFeedback from "./GitHubFeedback.ts";
import * as GitHubRequestPolicy from "./GitHubRequestPolicy.ts";
import * as GitHubRest from "./GitHubRest.ts";

const HOST = "github.com";
const REPOSITORY = "owner/beta";
const input: FeedbackSendInput = {
  id: "11111111-2222-4333-8444-555555555555",
  text: "The board is empty. It was full before.",
  mentions: [],
  files: [
    { name: "picture-1.png", data: "cGljdHVyZQ==" },
    { name: "what-happened.txt", data: "bG9n" },
  ],
  visibility: "private",
};

interface Issue {
  readonly number: number;
  readonly html_url: string;
  title: string;
  body: string;
  readonly labels?: ReadonlyArray<string>;
}

interface TreeEntry {
  readonly path: string;
  readonly type: "blob" | "tree";
  readonly sha: string;
}

/** A repository that keeps what is written to it. `fail` breaks one request before or after it counts. */
function fakeRepository(options: { readonly push?: boolean; readonly private?: boolean } = {}) {
  const issues: Array<Issue> = [];
  const trees = new Map<string, ReadonlyArray<string>>();
  const commits: Array<{ readonly tree: string; readonly parents: ReadonlyArray<string> }> = [];
  let head: string | null = null;
  let empty = false;
  let broken: { readonly request: string; readonly after: boolean } | null = null;

  const answer = (method: string, path: string, body: any): unknown => {
    switch (`${method} ${path.split("?")[0]}`) {
      case "GET ":
        return {
          private: options.private ?? true,
          has_issues: true,
          permissions: { push: options.push ?? true },
        };
      case "PUT contents/README.md":
        empty = false;
        return {};
      case "POST git/blobs":
        return empty ? 409 : { sha: `blob-${body.content}` };
      case "GET git/ref/heads/feedback-files":
        return head === null ? 404 : { object: { sha: head } };
      case "POST git/trees": {
        const files = [
          ...(trees.get(body.base_tree) ?? []).filter(
            (file) => !body.tree.some((entry: TreeEntry) => file.startsWith(`${entry.path}/`)),
          ),
          ...body.tree.flatMap((entry: TreeEntry) =>
            entry.type === "tree"
              ? trees.get(entry.sha)!.map((file) => `${entry.path}/${file}`)
              : [`${entry.path}=${entry.sha}`],
          ),
        ].toSorted();
        const sha = `tree-${files.join()}`;
        trees.set(sha, files);
        return { sha };
      }
      case "POST git/commits":
        commits.push({ tree: body.tree, parents: body.parents });
        return { sha: `commit-${commits.length}` };
      case "POST git/refs":
      case "PATCH git/refs/heads/feedback-files":
        head = body.sha;
        return {};
      case "GET issues":
        return issues.toReversed();
      case "POST issues": {
        const issue = { ...body, number: issues.length + 1 };
        issue.html_url = `https://github.com/${REPOSITORY}/issues/${issue.number}`;
        issues.push(issue);
        return issue;
      }
      default: {
        const commit = /^git\/commits\/commit-(\d+)$/.exec(path)?.[1];
        if (commit !== undefined) return { tree: { sha: commits[Number(commit) - 1]!.tree } };
        const number = /^issues\/(\d+)$/.exec(path)?.[1];
        if (method === "PATCH" && number !== undefined) {
          return Object.assign(issues[Number(number) - 1]!, body);
        }
        return 404;
      }
    }
  };

  const rest: GitHubRest.GitHubRest["Service"]["rest"] = Effect.fnUntraced(function* ({
    host,
    operation,
    method = "GET",
    path,
    body,
  }) {
    const relative = path.replace(`repos/${REPOSITORY}`, "").replace(/^\//, "");
    const lost = broken?.request === `${method} ${relative}` ? broken : null;
    if (lost !== null) broken = null;
    const cause = new Error("connection lost");
    if (lost?.after === false) {
      return yield* new GitHubRequestPolicy.GitHubApiRequestError({ host, operation, cause });
    }
    const value = answer(method, relative, body);
    if (lost !== null) {
      return yield* new GitHubRequestPolicy.GitHubApiRequestError({ host, operation, cause });
    }
    if (value === 404) {
      return yield* new GitHubRequestPolicy.GitHubApiNotFoundError({ host, operation });
    }
    if (typeof value === "number") {
      return yield* new GitHubRequestPolicy.GitHubApiResponseError({
        host,
        operation,
        status: value,
      });
    }
    return {
      status: 200,
      headers: {},
      body: JSON.stringify(value),
      truncated: false,
      invalidUtf8: false,
    };
  });
  const api = Layer.succeed(
    GitHubRest.GitHubRest,
    GitHubRest.GitHubRest.of({
      rest,
      withRepositoryAccount: (_input, effect) => effect,
      credential: () => Effect.die("not read here"),
      appCredential: () => Effect.succeedNone,
    }),
  );
  return {
    api,
    issues,
    commits,
    files: () => (head === null ? [] : trees.get(commits.at(-1)!.tree)!),
    empty: () => void (empty = true),
    fail: (request: string, after = false) => void (broken = { request, after }),
  };
}

describe("GitHubFeedback", () => {
  it.effect(
    "stores the files on their own branch and opens a labelled issue that shows them",
    () => {
      const repository = fakeRepository();
      repository.empty();
      return Effect.gen(function* () {
        const feedback = yield* GitHubFeedback.make;
        const sent = yield* feedback.send(HOST, REPOSITORY, input);
        assert.strictEqual(sent.url, "https://github.com/owner/beta/issues/1");
        const [issue] = repository.issues;
        assert.strictEqual(issue?.title, "The board is empty");
        assert.deepStrictEqual(issue?.labels, ["feedback"]);
        assert.include(
          issue?.body,
          `/blob/feedback-files/feedback/${input.id}/picture-1.png?raw=true`,
        );
        assert.lengthOf(repository.files(), 2);
        assert.deepStrictEqual(repository.commits[0]?.parents, []);
      }).pipe(Effect.provide(repository.api));
    },
  );

  it.effect.each([
    ["POST git/blobs", "before"],
    ["POST git/trees", "before"],
    ["POST git/refs", "after"],
    ["POST issues", "before"],
    ["POST issues", "after"],
    ["PATCH issues/1", "before"],
  ] as const)("opens one issue when %s fails %s it counted", ([request, moment]) => {
    const repository = fakeRepository();
    repository.fail(request, moment === "after");
    return Effect.gen(function* () {
      const feedback = yield* GitHubFeedback.make;
      const failure = yield* Effect.flip(feedback.send(HOST, REPOSITORY, input));
      assert.strictEqual(failure.reason, "unreachable");
      if (request === "POST issues") assert.lengthOf(repository.files(), 0);
      const again = {
        ...input,
        text: "The board is still empty.",
        files: input.files.slice(1),
      };
      const sent = yield* feedback.send(HOST, REPOSITORY, again);
      assert.lengthOf(repository.issues, 1);
      assert.strictEqual(repository.issues[0]?.title, "The board is still empty");
      assert.strictEqual(sent.url, repository.issues[0]?.html_url);
      assert.deepStrictEqual(repository.files(), [
        `feedback/${input.id}/what-happened.txt=blob-bG9n`,
      ]);
    }).pipe(Effect.provide(repository.api));
  });

  it.effect("a stranger's feedback carries its log in the text, and no picture", () => {
    const repository = fakeRepository({ push: false, private: false });
    return Effect.gen(function* () {
      const feedback = yield* GitHubFeedback.make;
      assert.deepStrictEqual(yield* feedback.target(HOST, REPOSITORY), {
        status: "ready",
        visibility: "public",
        acceptsPictures: false,
      });
      const open = { ...input, visibility: "public" } as const;
      const refused = yield* Effect.flip(feedback.send(HOST, REPOSITORY, open));
      assert.strictEqual(refused.reason, "no-access");
      yield* feedback.send(HOST, REPOSITORY, { ...open, files: input.files.slice(1) });
      assert.include(repository.issues[0]?.body, "```text\nlog\n```");
      assert.lengthOf(repository.issues, 1);
      assert.lengthOf(repository.commits, 0);
    }).pipe(Effect.provide(repository.api));
  });

  it.effect("writes nothing without access, or when others can read it than was said", () => {
    const stranger = fakeRepository({ push: false });
    const opened = fakeRepository({ private: false });
    return Effect.gen(function* () {
      const asStranger = yield* GitHubFeedback.make.pipe(Effect.provide(stranger.api));
      assert.deepStrictEqual(yield* asStranger.target(HOST, REPOSITORY), {
        status: "no-access",
        visibility: "private",
        acceptsPictures: false,
      });
      const refused = yield* Effect.flip(asStranger.send(HOST, REPOSITORY, input));
      assert.strictEqual(refused.reason, "no-access");
      const asMember = yield* GitHubFeedback.make.pipe(Effect.provide(opened.api));
      const changed = yield* Effect.flip(asMember.send(HOST, REPOSITORY, input));
      assert.strictEqual(changed.reason, "visibility-changed");
      assert.lengthOf([...stranger.issues, ...stranger.commits], 0);
      assert.lengthOf([...opened.issues, ...opened.commits], 0);
    });
  });
});
