import {
  BOARD_PAGE_SIZE,
  type OrchestrationV2AppThread,
  type OrchestrationV2HandoffMapFacts,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
  type RunId,
  type ThreadId,
} from "@concordia/contracts";
import type { HandoffMapPart } from "@concordia/provider-core/server/handoffMap";
import { pendingBackgroundTurnItems } from "@concordia/shared/orchestrationV2PendingBackgroundWork";
import { questionAnswerEntries } from "@concordia/shared/questionAnswers";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as PortScanner from "../preview/PortScanner.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import { historyRedaction } from "./historyRedaction.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import { BOARD_TOOL_NAME } from "./threadBoard.ts";

/** All parts start at once and share the database, so this covers waiting for the others too. */
const PART_TIME_LIMIT = Duration.seconds(3);
/** Comparing thousands of files takes Git seconds on Windows, and the rest does without it. */
const DIFF_TIME_LIMIT = Duration.seconds(1);
const BOARD_DECISIONS = 10;
const GIT_OUTPUT_BYTES = 64 * 1024;

const shorten = (safe: string, max: number) => {
  const flat = safe.replace(/\s+/gu, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 3).toWellFormed()}...` : flat;
};
const oneLine = (text: string, max = 200) => shorten(historyRedaction.text(text), max);
/** For a command, or a text that may quote one. */
const commandLine = (text: string, max = 200) => shorten(historyRedaction.command(text), max);

/** A part that fails or is slow leaves a gap the map names; it never holds up or fails the turn. */
const orMissing = <A, E, R>(
  read: Effect.Effect<A, E, R>,
): Effect.Effect<A | { readonly missing: string }, never, R> =>
  read.pipe(
    Effect.timeoutOption(PART_TIME_LIMIT),
    Effect.map(Option.getOrElse(() => ({ missing: "it took too long to read" }))),
    Effect.catchDefect(() => Effect.succeed({ missing: "it could not be read" })),
    Effect.orElseSucceed(() => ({ missing: "it could not be read" })),
  );
const part = <E, R>(
  lines: Effect.Effect<ReadonlyArray<string>, E, R>,
): Effect.Effect<HandoffMapPart, never, R> =>
  orMissing(lines.pipe(Effect.map((value) => ({ lines: value }))));

const ANSWER_CHARS = 600;
const TOOL_READS =
  /(?:^|_)(?:read|get|list|search|find|view|fetch|query|plan|todo|preview|device)|^task_/u;
const TOOL_ACTS =
  /(?:^|_)(?:send|post|publish|deploy|create|merge|delete|remove|update|set|comment|reply|respond|review|submit|upload|push|rerun|schedule|close|clone|delegate)(?:_|$)/u;

/** Whether a tool's name says that it changes something elsewhere. An agent's own to-do list does not. */
export const toolActsOutside = (toolName: string) => {
  const words = (toolName.split(/__|[./]/u).at(-1) ?? "")
    .replace(/([a-z\d])([A-Z])/gu, "$1_$2")
    .replace(/[-\s]+/gu, "_")
    .toLowerCase();
  return TOOL_ACTS.test(words) && !TOOL_READS.test(words);
};

const requestText = (item: OrchestrationV2TurnItem | undefined): string => {
  if (item?.type === "user_input_request")
    return item.questions.map((question) => question.question).join(" / ");
  if (item?.type === "approval_request") return item.prompt ?? item.reason ?? item.requestKind;
  return "";
};

const questionLines = (item: Extract<OrchestrationV2TurnItem, { type: "user_input_request" }>) => {
  if (item.questionAnswer === undefined)
    // One that still waits stands under the open items.
    return item.status === "pending" || item.status === "running" || item.status === "waiting"
      ? []
      : [`asked, not answered: ${oneLine(requestText(item), 400)}`];
  return questionAnswerEntries(item.questionAnswer, item.questions).map((entry) => {
    const files = entry.attachments.map((attachment) => attachment.name).join(", ");
    const answer = entry.skipped
      ? "left open on purpose"
      : entry.text.trim() || files || "none of the options";
    const cutAt =
      answer.length > ANSWER_CHARS
        ? ` [cut; read it with thread_read(${JSON.stringify({ threadId: item.threadId, view: "activity", itemId: item.id, maxCharsPerItem: 20_000 })})]`
        : "";
    return `asked: ${oneLine(entry.question ?? "a question", 400)} -> ${oneLine(answer, ANSWER_CHARS)}${cutAt}`;
  });
};

/** What was asked and answered in some turns, by their run, from the threads they ran in. */
export const readAnswers = Effect.fn("HandoffMapState.readAnswers")(function* (
  projections: Pick<ProjectionStore.ProjectionStoreV2Shape, "getThreadRecords" | "getThreadBoard">,
  turns: ReadonlyArray<{ readonly threadId: ThreadId; readonly runId: RunId | null }>,
) {
  const lines = new Map<RunId, string[]>();
  const runs = new Set(turns.map((turn) => turn.runId));
  const add = (runId: RunId | null | undefined, line: string) => {
    if (runId == null || !runs.has(runId)) return;
    const known = lines.get(runId);
    if (known === undefined) lines.set(runId, [line]);
    else known.push(line);
  };
  yield* Effect.forEach(
    new Set(turns.map((turn) => turn.threadId)),
    Effect.fnUntraced(function* (threadId) {
      const { turnItems } = yield* projections.getThreadRecords(threadId, ["turnItems"], {
        turnItemTypes: ["user_input_request"],
      });
      for (const item of turnItems) {
        if (item.type !== "user_input_request") continue;
        for (const line of questionLines(item)) add(item.runId, line);
      }
      const { entries } = yield* projections.getThreadBoard({
        threadId,
        limit: BOARD_PAGE_SIZE,
      });
      for (const entry of entries) {
        // An answered card is on the board too, and stands above as a question.
        if (entry.card !== undefined || entry.removedAt !== undefined) continue;
        if (entry.answer === undefined) continue;
        add(
          entry.answer.runId,
          `${entry.kind === "decision" ? "decided" : "answered the owner"} (${BOARD_TOOL_NAME} id ${entry.id}): ${oneLine(entry.text, 400)}${entry.answer.text === undefined ? "" : ` -> ${oneLine(entry.answer.text, ANSWER_CHARS)}`}`,
        );
      }
    }),
  );
  return lines as ReadonlyMap<RunId, ReadonlyArray<string>>;
});

/** Reads what is true now, beside the conversation: tasks, Git, processes and open items. */
export const make = Effect.gen(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const git = yield* GitVcsDriver.GitVcsDriver;
  // Optional so the orchestration core keeps running without the preview services in tests.
  const ports = yield* Effect.serviceOption(PortScanner.PortDiscovery);

  const readTasks = Effect.fn("HandoffMapState.readTasks")(function* (
    thread: OrchestrationV2AppThread,
  ) {
    const { plans } = yield* projections.getThreadRecords(thread.id, ["plans"]);
    const plan = plans.findLast(
      (candidate) => candidate.kind === "todo_list" && candidate.status !== "superseded",
    );
    return plan?.kind === "todo_list"
      ? plan.steps.map((step) => `[${step.status}] ${oneLine(step.text)}`)
      : [];
  });

  const readGit = Effect.fn("HandoffMapState.readGit")(function* (
    thread: OrchestrationV2AppThread,
    cwd: string,
  ) {
    const run = (operation: string, args: ReadonlyArray<string>) =>
      git
        .execute({
          operation: `HandoffMapState.${operation}`,
          cwd,
          args: ["--no-optional-locks", ...args],
          maxOutputBytes: GIT_OUTPUT_BYTES,
          appendTruncationMarker: true,
          stopAtOutputLimit: true,
        })
        .pipe(Effect.map((result) => result.stdout));
    const since = DateTime.formatIso(thread.createdAt);
    const changes = Effect.gen(function* () {
      const base = (yield* run("base", ["rev-list", "-1", `--before=${since}`, "HEAD"])).trim();
      if (base === "") return ["Changes since the chat started: the branch has no older commit"];
      const stat = yield* run("diff", [
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        "--stat=100",
        "--stat-count=15",
        base,
      ]);
      const lines = stat.split("\n").filter((line) => line.trim() !== "");
      return lines.length === 0
        ? [`Changes since the chat started (commit ${base.slice(0, 10)}): none`]
        : [
            `Changes since the chat started (commit ${base.slice(0, 10)}), also by others on this branch: ${lines.at(-1)!.trim()}`,
            ...lines.slice(0, -1).map((line) => line.trim()),
          ];
    }).pipe(
      Effect.timeoutOption(DIFF_TIME_LIMIT),
      Effect.map(Option.getOrElse(() => ["Changes since the chat started: missing, too slow"])),
      Effect.orElseSucceed(() => ["Changes since the chat started: missing, could not be read"]),
    );
    const [status, diff] = yield* Effect.all(
      [run("status", ["status", "--porcelain=v2", "--branch"]), changes],
      { concurrency: 2 },
    );
    const header = (name: string) =>
      status
        .split("\n")
        .find((line) => line.startsWith(`# branch.${name} `))
        ?.slice(`# branch.${name} `.length);
    const dirty = status.split("\n").filter((line) => line !== "" && !line.startsWith("#"));
    const upstream = header("upstream");
    return [
      `Branch ${header("head") ?? "unknown"}, commit ${header("oid")?.slice(0, 10) ?? "unknown"}${upstream === undefined ? ", no upstream" : `, upstream ${upstream} (${header("ab") ?? "not compared"})`}`,
      thread.worktreePath === null ? `Project folder: ${cwd}` : `Worktree: ${cwd}`,
      dirty.length === 0
        ? "Status: clean"
        : `Status: ${dirty.length} uncommitted ${dirty.length === 1 ? "file" : "files"}`,
      ...diff,
    ];
  });

  const readRunning = Effect.fn("HandoffMapState.readRunning")(function* (
    thread: OrchestrationV2AppThread,
  ) {
    const records = yield* projections.getThreadRecords(
      thread.id,
      ["turnItems", "subagents", "providerThreads"],
      {
        turnItemStatuses: ["pending", "running", "waiting"],
        turnItemTypes: ["command_execution", "dynamic_tool"],
        subagentStatuses: ["pending", "running", "waiting"],
      },
    );
    const reported = records.providerThreads.flatMap((owner) => owner.pendingBackgroundTasks ?? []);
    return [
      ...records.subagents.map(
        (agent) =>
          `child agent, ${agent.status}: ${oneLine(agent.title ?? agent.prompt)}${agent.childThreadId === null ? "" : ` (chat ${agent.childThreadId})`}`,
      ),
      ...pendingBackgroundTurnItems({ turnItems: records.turnItems }).map(
        (item) =>
          `${item.status}: ${item.type === "command_execution" ? commandLine(item.input) : oneLine(item.title ?? "background task")}`,
      ),
      ...reported
        .filter((task) => task.kind !== "subagent")
        .map((task) => `${task.kind}: ${commandLine(task.description ?? task.taskId)}`),
    ];
  });

  const readPorts = Effect.fn("HandoffMapState.readPorts")(function* (
    thread: OrchestrationV2AppThread,
  ) {
    if (Option.isNone(ports)) return yield* Effect.fail("unavailable" as const);
    const servers = yield* ports.value.scan();
    return servers
      .filter(
        (server) => server.agent?.threadId === thread.id || server.terminal?.threadId === thread.id,
      )
      .map(
        (server) =>
          `port ${server.port}: ${server.processName ?? "unknown process"}, ${server.url}`,
      );
  });

  const readOpenItems = Effect.fn("HandoffMapState.readOpenItems")(function* (
    thread: OrchestrationV2AppThread,
    runs: ReadonlyArray<OrchestrationV2Run>,
  ) {
    const queued = runs.filter((run) => run.status === "queued");
    const { runtimeRequests } = yield* projections.getThreadRecords(
      thread.id,
      ["runtimeRequests"],
      { runtimeRequestStatuses: ["pending"] },
    );
    const { turnItems } =
      runtimeRequests.length === 0
        ? { turnItems: [] }
        : yield* projections.getThreadRecords(thread.id, ["turnItems"], {
            turnItemRequestIds: runtimeRequests.map((request) => request.id),
          });
    const { messages } =
      queued.length === 0
        ? { messages: [] }
        : yield* projections.getThreadRecords(thread.id, ["messages"], {
            messageIds: queued.map((run) => run.userMessageId),
          });
    const board =
      thread.board === undefined
        ? undefined
        : yield* projections.getThreadBoard({ threadId: thread.id, limit: BOARD_DECISIONS });
    return [
      ...runtimeRequests.map((request) => {
        const item = turnItems.find(
          (candidate) => "requestId" in candidate && candidate.requestId === request.id,
        );
        return `${request.kind === "user_input" ? "question" : "approval"} waiting for the owner: ${(request.kind === "user_input" ? oneLine : commandLine)(requestText(item) || request.kind, 400)}`;
      }),
      ...messages.map((message) => `queued message: ${oneLine(message.text, 400)}`),
      ...(thread.pullRequests ?? [])
        .filter(
          (link) => link.snapshot?.state === "open" && link.snapshot.checksState === "failing",
        )
        .map((link) => `failing checks: ${link.url}`),
      ...(board?.entries ?? []).flatMap((entry) =>
        entry.kind === "question" && entry.answer === undefined && entry.removedAt === undefined
          ? [
              `owner's question without an answer (${BOARD_TOOL_NAME} id ${entry.id}): ${oneLine(entry.text, 400)}`,
            ]
          : [],
      ),
      ...(board?.entries ?? [])
        .flatMap((entry) =>
          entry.kind === "decision" && entry.removedAt === undefined
            ? [
                `decided, on the chat's board: ${oneLine(entry.text, 240)}${entry.answer?.text === undefined ? "" : ` -> ${oneLine(entry.answer.text, 240)}`}`,
              ]
            : [],
        )
        .slice(0, BOARD_DECISIONS),
      ...(thread.board === undefined || thread.board.answered + thread.board.decided === 0
        ? []
        : [
            `on the chat's board: ${thread.board.answered} answered, ${thread.board.decided} decided; read them with ${BOARD_TOOL_NAME}({})`,
          ]),
    ];
  });

  /** What each of the last turns asked, decided and did through tools, from the thread it ran in. */
  const readRecent = Effect.fn("HandoffMapState.readRecent")(function* (
    thread: OrchestrationV2AppThread,
    turns: NonNullable<OrchestrationV2HandoffMapFacts["recentTurns"]>,
  ) {
    const { plans } = yield* projections.getThreadRecords(thread.id, ["plans"]);
    const current = plans.findLast(
      (plan) => plan.kind === "todo_list" && plan.status !== "superseded",
    );
    const listed = new Set(
      current?.kind === "todo_list" ? current.steps.map((step) => step.text) : [],
    );
    const boards = new Map(
      yield* Effect.forEach(new Set(turns.map((turn) => turn.threadId)), (threadId) =>
        projections
          .getThreadBoard({ threadId, limit: BOARD_PAGE_SIZE })
          .pipe(Effect.map(({ entries }) => [threadId, entries] as const)),
      ),
    );
    return yield* Effect.forEach(
      turns,
      Effect.fnUntraced(function* ({ threadId, runId }) {
        if (runId === null) return [];
        const { turnItems } = yield* projections.getThreadRecords(threadId, ["turnItems"], {
          turnItemRunId: runId,
          turnItemTypes: ["user_input_request", "dynamic_tool", "todo_list"],
        });
        const acted = new Map<string, number>();
        for (const item of turnItems)
          if (item.type === "dynamic_tool" && item.toolName && toolActsOutside(item.toolName)) {
            const line = `tool ${oneLine(item.toolName)}${item.status === "completed" ? "" : `, ${item.status}`}`;
            acted.set(line, (acted.get(line) ?? 0) + 1);
          }
        const questions = turnItems.flatMap((item) =>
          item.type === "user_input_request" ? questionLines(item) : [],
        );
        const board = boards.get(threadId)!.flatMap((entry) =>
          // An answered card is on the board too, and stands above as a question.
          entry.card !== undefined || entry.removedAt !== undefined || entry.answer?.runId !== runId
            ? []
            : [
                `${entry.kind === "decision" ? "decided" : "answered the owner"} (${BOARD_TOOL_NAME} id ${entry.id}): ${oneLine(entry.text, 400)}${entry.answer.text === undefined ? "" : ` -> ${oneLine(entry.answer.text, ANSWER_CHARS)}`}`,
              ],
        );
        const steps = turnItems.findLast((item) => item.type === "todo_list");
        return [
          ...[...acted].map(([line, times]) => (times === 1 ? line : `${line}, ${times} times`)),
          ...questions,
          ...board,
          ...(steps?.type === "todo_list"
            ? steps.steps
                .filter((step) => step.status !== "completed" && !listed.has(step.text))
                .map((step) => `still open at its end: ${oneLine(step.text)}`)
            : []),
        ];
      }),
    );
  });

  return {
    readRunning: (thread: OrchestrationV2AppThread) => part(readRunning(thread)),
    read: Effect.fn("HandoffMapState.read")(
      (input: {
        readonly thread: OrchestrationV2AppThread;
        readonly runs: ReadonlyArray<OrchestrationV2Run>;
        readonly cwd: string | null;
        readonly recentTurns: NonNullable<OrchestrationV2HandoffMapFacts["recentTurns"]>;
      }) =>
        Effect.all(
          {
            tasks: part(readTasks(input.thread)),
            git:
              input.cwd === null
                ? Effect.succeed<HandoffMapPart>({ missing: "the chat has no folder" })
                : part(readGit(input.thread, input.cwd)),
            running: part(readRunning(input.thread)),
            ports: part(readPorts(input.thread)),
            openItems: part(readOpenItems(input.thread, input.runs)),
            recent: orMissing(
              readRecent(input.thread, input.recentTurns).pipe(Effect.map((turns) => ({ turns }))),
            ),
          },
          { concurrency: "unbounded" },
        ),
    ),
  };
});
