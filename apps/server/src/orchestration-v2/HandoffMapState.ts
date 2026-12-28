import type {
  OrchestrationV2AppThread,
  OrchestrationV2Run,
  OrchestrationV2TurnItem,
} from "@concordia/contracts";
import type { HandoffMapPart } from "@concordia/provider-core/server/handoffMap";
import { pendingBackgroundTurnItems } from "@concordia/shared/orchestrationV2PendingBackgroundWork";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as PortScanner from "../preview/PortScanner.ts";
import { withoutWebhookUrlToken } from "../scheduledTasks/webhookUrlToken.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import { BOARD_TOOL_NAME } from "./threadBoard.ts";

const PART_TIME_LIMIT = Duration.millis(200);
const GIT_OUTPUT_BYTES = 64 * 1024;

const oneLine = (text: string, max = 200) => {
  const flat = withoutWebhookUrlToken(text).replace(/\s+/gu, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 3).toWellFormed()}...` : flat;
};

/** A part that fails or is slow leaves a gap the map names; it never holds up or fails the turn. */
const part = <E, R>(
  lines: Effect.Effect<ReadonlyArray<string>, E, R>,
): Effect.Effect<HandoffMapPart, never, R> =>
  lines.pipe(
    Effect.timeoutOption(PART_TIME_LIMIT),
    Effect.map(
      Option.match({
        onNone: (): HandoffMapPart => ({ missing: "it took too long to read" }),
        onSome: (value): HandoffMapPart => ({ lines: value }),
      }),
    ),
    Effect.catchDefect(() => Effect.succeed({ missing: "it could not be read" })),
    Effect.orElseSucceed(() => ({ missing: "it could not be read" })),
  );

const requestText = (item: OrchestrationV2TurnItem | undefined): string => {
  if (item?.type === "user_input_request")
    return item.questions.map((question) => question.question).join(" / ");
  if (item?.type === "approval_request") return item.prompt ?? item.reason ?? item.requestKind;
  return "";
};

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
      Effect.timeoutOption(Duration.millis(150)),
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
          `${item.status}: ${oneLine(item.type === "command_execution" ? item.input : (item.title ?? "background task"))}`,
      ),
      ...reported
        .filter((task) => task.kind !== "subagent")
        .map((task) => `${task.kind}: ${oneLine(task.description ?? task.taskId)}`),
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
        : yield* projections.getThreadBoard({ threadId: thread.id, limit: 1 });
    return [
      ...runtimeRequests.map((request) => {
        const item = turnItems.find(
          (candidate) => "requestId" in candidate && candidate.requestId === request.id,
        );
        return `${request.kind === "user_input" ? "question" : "approval"} waiting for the owner: ${oneLine(requestText(item) || request.kind, 400)}`;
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
      ...(thread.board === undefined || thread.board.answered + thread.board.decided === 0
        ? []
        : [
            `on the chat's board: ${thread.board.answered} answered, ${thread.board.decided} decided; read them with ${BOARD_TOOL_NAME}({})`,
          ]),
    ];
  });

  return {
    readRunning: (thread: OrchestrationV2AppThread) => part(readRunning(thread)),
    read: Effect.fn("HandoffMapState.read")(
      (input: {
        readonly thread: OrchestrationV2AppThread;
        readonly runs: ReadonlyArray<OrchestrationV2Run>;
        readonly cwd: string | null;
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
          },
          { concurrency: "unbounded" },
        ),
    ),
  };
});
