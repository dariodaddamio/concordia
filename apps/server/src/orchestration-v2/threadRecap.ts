import {
  idleCompactionOf,
  MessageId,
  type OrchestrationV2AppThread,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadRecap,
  RunId,
} from "@concordia/contracts";
import { latestExecutedRun, runRanAfter } from "@concordia/shared/orchestrationV2ThreadError";
import { replaceComposerContextReferences } from "@concordia/shared/composerContextReferences";
import { questionReply } from "@concordia/shared/questionAnswers";
import { visibleThreadPullRequests } from "@concordia/shared/threadPullRequests";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

import { shortLine } from "./attention.ts";

const itemBase = {
  runId: RunId,
  ordinal: Schema.Finite,
  updatedAt: Schema.String,
};

/** The parts of a recorded item a recap reads; bodies stay in the database. */
export const ThreadRecapItem = Schema.Union([
  Schema.Struct({
    ...itemBase,
    type: Schema.Literal("assistant_message"),
    messageId: MessageId,
    opening: Schema.String,
  }),
  Schema.Struct({
    ...itemBase,
    type: Schema.Literal("command_execution"),
    input: Schema.String,
    output: Schema.String,
  }),
  Schema.Struct({
    ...itemBase,
    type: Schema.Literal("checkpoint"),
    files: Schema.Array(Schema.Struct({ path: Schema.String })),
  }),
  Schema.Struct({
    ...itemBase,
    type: Schema.Literal("todo_list"),
    steps: Schema.Array(Schema.Struct({ status: Schema.String })),
  }),
  Schema.Struct({ ...itemBase, type: Schema.Literal("error"), message: Schema.String }),
]);
export type ThreadRecapItem = typeof ThreadRecapItem.Type;

const MAX_RESULTS = 50;
const ASKED_LIMIT = 200;
const MAX_NAMED_COMMITS = 3;

/** The user's own words for a turn; what an agent, a schedule or Concordia sent is not theirs. */
function askedText(
  prompt: OrchestrationV2ConversationMessage | undefined,
  requests: Parameters<typeof questionReply>[1],
): string {
  if (prompt?.createdBy !== "user" || prompt.scheduledTaskId !== undefined) return "";
  const text =
    questionReply({ messageId: prompt.id, text: prompt.text }, requests)?.text ?? prompt.text;
  return replaceComposerContextReferences(text, () => " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, ASKED_LIMIT);
}

type RecapRun = Pick<OrchestrationV2Run, "id" | "status" | "ordinal" | "startedAt" | "completedAt">;

/** `git commit` at the start of a shell command, past git's own options such as `-C dir`. */
const GIT_COMMIT =
  /(?:^|[\n;&|(]|\$\()\s*(?:\w+=\S*\s+)*git(?:\s+-\S+(?:\s+[^-\s]\S*)?)*?\s+commit(?=\s|$)/;
/** The line git prints for each commit: `[branch 1a2b3c4] Subject`. */
const COMMIT_LINE = /^\[[^\]\n]+ ([0-9a-f]{7,40})\] (.+)$/gm;

interface RecordedCommit {
  readonly sha: string | null;
  readonly subject: string | null;
  /** It replaced the commit before it. */
  readonly amends: boolean;
}

/** The options of the first `git commit` in a command, without quoted text or what follows it. */
function commitOptions(input: string): string | null {
  const match = GIT_COMMIT.exec(input);
  if (match === null) return null;
  const rest = input.slice(match.index + match[0].length);
  return rest.replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, '""').split(/[\n;&|<>)]/, 1)[0]!;
}

/** The first line of a message given with `-m`, unless the shell had to work it out. */
function givenSubject(input: string): string | null {
  const match = GIT_COMMIT.exec(input);
  if (match === null) return null;
  const rest = input.slice(match.index + match[0].length);
  const flag = /^[^\n;&|"']*?\s(?:-[a-z]*m\s*|--message[=\s]\s*)/.exec(rest);
  if (flag === null) return null;
  const message = rest.slice(flag[0].length);
  const heredoc = /^"\$\(cat <<-?\s*'(\w+)'\n([^\n]+)\n/.exec(message);
  if (heredoc) return heredoc[2]!.trim() || null;
  // `'\''` is how a shell writes an apostrophe inside single quotes.
  const given = /^(?:'((?:[^']|'\\'')*)'|"((?:\\[^]|[^"\\])*)")(?=[\s;&|)]|$)/.exec(message);
  const [, single, double] = given ?? [];
  if (double !== undefined && /[$`]/.test(double.replace(/\\[^]/g, ""))) return null;
  const text = single?.replaceAll("'\\''", "'") ?? double?.replace(/\\(["\\$`])/g, "$1");
  return text?.split("\n", 1)[0]!.trim() || null;
}

/** The commits a finished command made; without a hash where git was told to be quiet. */
export function recordedCommits(input: string, output: string): ReadonlyArray<RecordedCommit> {
  const options = commitOptions(input);
  if (options === null) return [];
  const amends = /\s--amend(?=\s|$)/.test(options);
  const printed = [...output.matchAll(COMMIT_LINE)].map((match) => ({
    sha: match[1]!,
    subject: match[2]!.trim(),
    amends,
  }));
  if (printed.length > 0) return printed;
  return /\s(?:-[a-z]*q[a-z]*|--quiet)(?=\s|$)/.test(options)
    ? [{ sha: null, subject: givenSubject(input), amends }]
    : [];
}

/** Runs that ended after `since`, or still run. */
export function runsSince<Run extends RecapRun>(
  runs: ReadonlyArray<Run>,
  since: number,
): ReadonlyArray<Run> {
  return runs.filter(
    (run) =>
      run.startedAt !== null &&
      (run.completedAt === null || DateTime.toEpochMillis(run.completedAt) > since),
  );
}

export function deriveThreadRecap(input: {
  readonly thread: Pick<OrchestrationV2AppThread, "pullRequests">;
  readonly runs: ReadonlyArray<OrchestrationV2Run>;
  /** The prompts of the runs since; Concordia's own idle compactions are no news. */
  readonly prompts: ReadonlyMap<MessageId, OrchestrationV2ConversationMessage>;
  /** The question cards those prompts can answer. */
  readonly requests: Parameters<typeof questionReply>[1];
  readonly items: ReadonlyArray<ThreadRecapItem>;
  readonly since: number;
}): OrchestrationV2ThreadRecap {
  const { runs, since } = input;
  const items = input.items.toSorted((left, right) => left.ordinal - right.ordinal);
  const recent = items.filter((item) => Date.parse(item.updatedAt) > since);
  const messages = items.flatMap((item) => (item.type === "assistant_message" ? [item] : []));
  const lastReplies = new Map(messages.map((message) => [message.runId, message]));
  const lastMessageOf = (runId: RunId) => lastReplies.get(runId)?.messageId ?? null;
  /** The reply an item sits under, or the first one after it. */
  const messageNear = (item: Pick<ThreadRecapItem, "runId" | "ordinal">) => {
    const own = messages.filter((message) => message.runId === item.runId);
    return (own.findLast((message) => message.ordinal < item.ordinal) ?? own[0])?.messageId ?? null;
  };

  const finished = runsSince(runs, since)
    .filter((run) => {
      const prompt = input.prompts.get(run.userMessageId);
      return (
        run.status === "completed" &&
        (prompt === undefined || idleCompactionOf(prompt) === undefined)
      );
    })
    .toSorted((left, right) => (runRanAfter(left, right) ? 1 : -1));
  const lastFinished = finished.at(-1);

  const latest = latestExecutedRun(runs);
  const failedRun =
    latest?.status === "failed" &&
    latest.completedAt !== null &&
    DateTime.toEpochMillis(latest.completedAt) > since
      ? latest
      : null;
  const failure = items.findLast((item) => item.type === "error" && item.runId === failedRun?.id);

  const commits: Array<RecordedCommit & { readonly item: ThreadRecapItem }> = [];
  for (const item of recent) {
    if (item.type !== "command_execution") continue;
    for (const commit of recordedCommits(item.input, item.output)) {
      const amended = commit.amends ? commits.pop() : undefined;
      const kept = /\s--no-edit(?=\s|$)/.test(item.input) ? amended?.subject : undefined;
      commits.push({ ...commit, subject: commit.subject ?? kept ?? null, item });
    }
  }
  const lastCommit = commits.at(-1);

  const named = commits
    .flatMap(({ subject, sha, item }) => {
      const line = subject === null ? undefined : shortLine(subject);
      return line === undefined ? [] : [{ subject: line, sha, messageId: messageNear(item) }];
    })
    .slice(-MAX_NAMED_COMMITS);
  const running = runs.findLast((run) => run.startedAt !== null && run.completedAt === null);
  const lastWord = recent.findLast(
    (item) => item.type === "assistant_message" && item.runId === running?.id,
  );

  const todo = recent.findLast((item) => item.type === "todo_list");
  const done =
    todo?.type === "todo_list"
      ? todo.steps.filter((step) => step.status === "completed").length
      : 0;

  const changes = recent.filter((item) => item.type === "checkpoint" && item.files.length > 0);

  return {
    finished: {
      count: finished.length,
      messageId: lastFinished === undefined ? null : lastMessageOf(lastFinished.id),
      results: finished.slice(-MAX_RESULTS).flatMap((run) => {
        const reply = lastReplies.get(run.id);
        if (reply === undefined) return [];
        const asked = askedText(input.prompts.get(run.userMessageId), input.requests);
        return [
          {
            messageId: reply.messageId,
            opening: reply.opening,
            ...(asked === "" ? {} : { asked }),
          },
        ];
      }),
    },
    ...(lastWord?.type === "assistant_message" && lastWord.opening.trim() !== ""
      ? { working: { messageId: lastWord.messageId, opening: lastWord.opening } }
      : {}),
    tasks:
      todo?.type === "todo_list" && done > 0
        ? { done, total: todo.steps.length, messageId: messageNear(todo) }
        : null,
    failed:
      failedRun === null
        ? null
        : {
            message: failure?.type === "error" ? (shortLine(failure.message) ?? null) : null,
            messageId: lastMessageOf(failedRun.id),
          },
    commits: {
      count: commits.length,
      subject:
        lastCommit === undefined || lastCommit.subject === null
          ? null
          : (shortLine(lastCommit.subject) ?? null),
      sha: lastCommit?.sha ?? null,
      messageId: lastCommit === undefined ? null : messageNear(lastCommit.item),
      ...(named.length === 0 ? {} : { named }),
    },
    pullRequests: visibleThreadPullRequests(input.thread.pullRequests ?? [])
      .filter((link) => Date.parse(link.linkedAt) > since)
      .map((link) => ({
        number: link.number,
        url: link.url,
        title: link.snapshot?.title ?? null,
      })),
    files: {
      count: new Set(
        changes.flatMap((item) =>
          item.type === "checkpoint" ? item.files.map((file) => file.path) : [],
        ),
      ).size,
      runId: changes.at(-1)?.runId ?? null,
    },
  };
}
