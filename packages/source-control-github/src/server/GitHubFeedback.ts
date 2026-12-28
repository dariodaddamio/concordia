import {
  FeedbackSendError,
  type FeedbackSendInput,
  type FeedbackSendResult,
  type FeedbackTarget,
} from "@concordia/contracts";
import {
  FEEDBACK_FILES_BRANCH,
  feedbackBody,
  feedbackFileUrl,
  feedbackFolder,
  feedbackMarker,
  feedbackTitle,
  isFeedbackPicture,
} from "@concordia/shared/feedback";
import type { SourceControlDriverInstance } from "@concordia/source-control-core/server/driver";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import type { GitHubApiError } from "./GitHubRequestPolicy.ts";
import * as GitHubRest from "./GitHubRest.ts";

const LABEL = "feedback";
const RECENT_ISSUES = 30;

const decodeRepository = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      private: Schema.Boolean,
      has_issues: Schema.Boolean,
      permissions: Schema.optional(Schema.Struct({ push: Schema.Boolean })),
    }),
  ),
);
const decodeObject = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ sha: Schema.String })),
);
const decodeRef = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ object: Schema.Struct({ sha: Schema.String }) })),
);
const decodeCommit = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ tree: Schema.Struct({ sha: Schema.String }) })),
);
const Issue = Schema.Struct({
  number: Schema.Int,
  html_url: Schema.String,
  title: Schema.String,
  body: Schema.NullOr(Schema.String),
});
const decodeIssue = Schema.decodeUnknownEffect(Schema.fromJsonString(Issue));
const decodeIssues = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Array(Issue)));

function targetStatus(error: GitHubApiError): FeedbackTarget["status"] {
  switch (error._tag) {
    case "GitHubCliMissingError":
    case "GitHubNotSignedInError":
    case "GitHubHostDisabledError":
    case "GitHubApiAuthenticationError":
      return "signed-out";
    case "GitHubApiNotFoundError":
      return "no-access";
    case "GitHubApiResponseError":
      return error.status === 403 || error.status === 451 ? "no-access" : "unreachable";
    default:
      return "unreachable";
  }
}

function sendFailure(error: GitHubApiError | Schema.SchemaError): FeedbackSendError {
  if (error._tag === "SchemaError")
    return new FeedbackSendError({ reason: "refused", cause: error });
  if (
    error._tag === "GitHubApiRateLimitError" ||
    error._tag === "SourceControlRateLimitPausedError"
  ) {
    return new FeedbackSendError({ reason: "rate-limited", cause: error });
  }
  const status = targetStatus(error);
  return new FeedbackSendError({
    reason:
      status !== "unreachable" && status !== "ready"
        ? status
        : error._tag === "GitHubApiResponseError" && error.status < 500
          ? "refused"
          : "unreachable",
    cause: error,
  });
}

const isStatus = (error: GitHubApiError | Schema.SchemaError, ...statuses: ReadonlyArray<number>) =>
  error._tag === "GitHubApiResponseError" && statuses.includes(error.status);

export const make = Effect.gen(function* () {
  const api = yield* GitHubRest.GitHubRest;
  // Two sends of one draft must see each other's issue, and commits to one branch follow in turn.
  const oneAtATime = yield* Semaphore.make(1);

  const readRepository = Effect.fn("GitHubFeedback.readRepository")(function* (
    host: string,
    repository: string,
  ) {
    const answer = yield* api
      .rest({ host, operation: "feedbackRepository", path: `repos/${repository}` })
      .pipe(Effect.flatMap(({ body }) => decodeRepository(body)));
    const isMember = answer.permissions?.push === true;
    return {
      visibility: answer.private ? "private" : "public",
      acceptsIssues: answer.has_issues && (isMember || !answer.private),
      acceptsPictures: isMember,
    } as const;
  });

  const send = Effect.fn("GitHubFeedback.send")(function* (
    host: string,
    repository: string,
    input: FeedbackSendInput,
  ): Effect.fn.Return<FeedbackSendResult, FeedbackSendError | GitHubApiError | Schema.SchemaError> {
    const root = `repos/${repository}`;
    const call = (
      operation: string,
      method: "GET" | "POST" | "PATCH" | "PUT",
      path: string,
      body?: unknown,
    ) =>
      api
        .rest({
          host,
          operation,
          method,
          path: `${root}/${path}`,
          ...(body === undefined ? {} : { body }),
        })
        .pipe(Effect.map((response) => response.body));

    const { visibility, acceptsIssues, acceptsPictures } = yield* readRepository(host, repository);
    const hasPictures = input.files.some(({ name }) => isFeedbackPicture(name));
    if (!acceptsIssues || (hasPictures && !acceptsPictures))
      return yield* new FeedbackSendError({ reason: "no-access" });
    if (visibility !== input.visibility) {
      return yield* new FeedbackSendError({ reason: "visibility-changed" });
    }

    const uploadBlob = (data: string) =>
      call("feedbackFile", "POST", "git/blobs", { content: data, encoding: "base64" }).pipe(
        Effect.flatMap(decodeObject),
      );

    /** One commit with every file. The branch shares no history with the others. */
    const storeFiles = Effect.gen(function* () {
      const entries = yield* Effect.forEach(
        input.files,
        (file) =>
          uploadBlob(file.data).pipe(
            // Git objects need a first commit, which only the contents API can make.
            Effect.catchIf(
              (error) => isStatus(error, 409),
              () =>
                call("feedbackFirstCommit", "PUT", "contents/README.md", {
                  message: "Start the repository",
                  content: "IyBGZWVkYmFjawo=",
                }).pipe(Effect.andThen(uploadBlob(file.data))),
            ),
            Effect.map(({ sha }) => ({
              path: file.name,
              mode: "100644",
              type: "blob",
              sha,
            })),
          ),
        { concurrency: 1 },
      );
      // The folder as a whole, so a picture taken out after a failed try does not stay in it.
      const folder = yield* call("feedbackFolder", "POST", "git/trees", { tree: entries }).pipe(
        Effect.flatMap(decodeObject),
      );
      const tree = [
        { path: feedbackFolder(input.id), mode: "040000", type: "tree", sha: folder.sha },
      ];
      const commitFiles = Effect.gen(function* () {
        const parent = yield* call(
          "feedbackBranch",
          "GET",
          `git/ref/heads/${FEEDBACK_FILES_BRANCH}`,
        ).pipe(
          Effect.flatMap(decodeRef),
          Effect.map(({ object }) => object.sha),
          Effect.catchTags({ GitHubApiNotFoundError: () => Effect.succeed(null) }),
        );
        const base =
          parent === null
            ? null
            : (yield* call("feedbackCommit", "GET", `git/commits/${parent}`).pipe(
                Effect.flatMap(decodeCommit),
              )).tree.sha;
        const next = yield* call("feedbackTree", "POST", "git/trees", {
          tree,
          ...(base === null ? {} : { base_tree: base }),
        }).pipe(Effect.flatMap(decodeObject));
        // An earlier try stored these same files.
        if (next.sha === base) return;
        const commit = yield* call("feedbackCommit", "POST", "git/commits", {
          message: `Files for feedback ${input.id}`,
          tree: next.sha,
          parents: parent === null ? [] : [parent],
        }).pipe(Effect.flatMap(decodeObject));
        yield* parent === null
          ? call("feedbackBranch", "POST", "git/refs", {
              ref: `refs/heads/${FEEDBACK_FILES_BRANCH}`,
              sha: commit.sha,
            })
          : call("feedbackBranch", "PATCH", `git/refs/heads/${FEEDBACK_FILES_BRANCH}`, {
              sha: commit.sha,
            });
      });
      // Someone else's feedback moved the branch in between.
      yield* commitFiles.pipe(
        Effect.retry({ while: (error) => isStatus(error, 409, 422), schedule: Schedule.recurs(3) }),
      );
    });
    const title = feedbackTitle(input.text);
    const withoutFiles = { ...input, files: [] };
    const body = acceptsPictures
      ? feedbackBody(
          input,
          (name) => feedbackFileUrl({ host, repository }, input.id, name),
          input.id,
        )
      : feedbackBody(
          withoutFiles,
          (name) => name,
          input.id,
          input.files.map(({ data }) => Buffer.from(data, "base64").toString("utf8")),
        );
    const marker = feedbackMarker(input.id);
    const earlier = (yield* call(
      "feedbackEarlierIssue",
      "GET",
      `issues?state=all&sort=created&direction=desc&per_page=${RECENT_ISSUES}`,
    ).pipe(Effect.flatMap(decodeIssues))).find((issue) => issue.body?.includes(marker) === true);
    // The issue first, without its files: no picture stays behind in public for feedback that was
    // never sent. Its links follow once the files are there.
    const issue =
      earlier ??
      (yield* call("feedbackIssue", "POST", "issues", {
        title,
        body: acceptsPictures ? feedbackBody(withoutFiles, (name) => name, input.id) : body,
        labels: [LABEL],
      }).pipe(Effect.flatMap(decodeIssue)));
    if (acceptsPictures && input.files.length > 0) yield* storeFiles;
    // An earlier try may have been written differently, too.
    if (issue.body !== body || issue.title !== title) {
      yield* call("feedbackIssue", "PATCH", `issues/${issue.number}`, { title, body });
    }
    return { url: issue.html_url };
  });

  return {
    target: Effect.fn("GitHubFeedback.target")((host: string, repository: string) =>
      api.withRepositoryAccount({ host, repository }, readRepository(host, repository)).pipe(
        Effect.map(({ acceptsIssues, ...target }): Omit<FeedbackTarget, "repository"> => ({
          status: acceptsIssues ? "ready" : "no-access",
          ...target,
        })),
        Effect.catch((error) =>
          Effect.succeed({
            status: error._tag === "SchemaError" ? ("unreachable" as const) : targetStatus(error),
            visibility: null,
          }),
        ),
      ),
    ),
    send: (host, repository, input) =>
      api.withRepositoryAccount({ host, repository }, send(host, repository, input)).pipe(
        Effect.mapError((error) =>
          error._tag === "FeedbackSendError" ? error : sendFailure(error),
        ),
        oneAtATime.withPermit,
      ),
  } satisfies NonNullable<SourceControlDriverInstance["feedback"]>;
});
