#!/usr/bin/env node
/** Lets a model look things up in a long saved chat with thread_read alone and with thread_search. */
// An eval script, not server code: it serves MCP to a local CLI on a real port.
// oxlint-disable effecttsgo/node-builtin-import
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import type * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import {
  EnvironmentId,
  EventId,
  ProjectId,
  ProviderInstanceId,
  type OrchestrationV2DomainEvent,
} from "@concordia/contracts";
import * as HandoffMap from "@concordia/provider-core/server/handoffMap";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
// oxlint-disable-next-line concordia/no-raw-mcp-registration -- the eval calls the thread tools McpHttpServer registered and registers none.
import { McpSchema, McpServer } from "effect/ai";

import * as McpHttpServer from "../../apps/server/src/mcp/McpHttpServer.ts";
import * as McpInvocationContext from "../../apps/server/src/mcp/McpInvocationContext.ts";
import {
  idleThreadProjection,
  liveThreadShell,
} from "../../apps/server/src/mcp/McpToolAccess.testkit.ts";
import { historyRedaction } from "../../apps/server/src/orchestration-v2/historyRedaction.ts";
import { saysSettled, sentencesOf } from "../../apps/server/src/orchestration-v2/passageRanking.ts";
import * as EventSink from "../../apps/server/src/orchestration-v2/EventSink.ts";
import * as ProjectStore from "../../apps/server/src/orchestration-v2/ProjectStore.ts";
import * as DocumentText from "../../apps/server/src/provider/DocumentText.ts";
import { buildHandoffChat } from "../../apps/server/testkit/HandoffMapChats.ts";
import * as McpToolkitSupport from "../../apps/server/testkit/McpToolkitSupport.ts";
import { type Case, CASES, chatTurns, isRight, TURNS } from "./cases.ts";

const { values } = NodeUtil.parseArgs({
  options: {
    out: { type: "string" },
    model: { type: "string", default: "sonnet" },
    case: { type: "string", multiple: true },
    arm: { type: "string", multiple: true },
    samples: { type: "string", default: "1" },
    concurrency: { type: "string", default: "4" },
    "max-tokens": { type: "string", default: "2000000" },
    baseline: { type: "string" },
  },
});
if (!values.out) throw new Error("Use --out <directory> [--model <id>] [--case <id>].");
const out = values.out;
const { model } = values;
for (const id of values.case ?? [])
  if (!CASES.some((each) => each.id === id)) throw new Error(`Unknown case id: ${id}.`);

/**
 * `read`: the map and thread_read. `search`: thread_search too, without its second list and the
 * instruction to check. `check`: everything as an agent gets it.
 */
const ARMS = {
  question: ["read", "check"],
  trap: ["search", "check"],
} as const;
type Arm = "read" | "search" | "check";

const Row = Schema.Struct({
  case: Schema.String,
  set: Schema.String,
  arm: Schema.String,
  sample: Schema.Number,
  right: Schema.Boolean,
  reply: Schema.String,
  calls: Schema.Array(Schema.Struct({ tool: Schema.String, input: Schema.String })),
  charsRead: Schema.Number,
  inputTokens: Schema.Number,
  outputTokens: Schema.Number,
  costUsd: Schema.Number,
  error: Schema.NullOr(Schema.String),
});
type Row = typeof Row.Type;
const Rows = Schema.fromJsonString(Schema.Array(Row));
const encodeRows = Schema.encodeSync(Rows);
const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const decodeReply = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      result: Schema.optional(Schema.String),
      is_error: Schema.optional(Schema.Boolean),
      total_cost_usd: Schema.optional(Schema.Number),
      usage: Schema.optional(
        Schema.Struct({
          input_tokens: Schema.Number,
          output_tokens: Schema.Number,
          cache_creation_input_tokens: Schema.optional(Schema.Number),
          cache_read_input_tokens: Schema.optional(Schema.Number),
        }),
      ),
    }),
  ),
);
const decodeRpc = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      id: Schema.optional(Schema.Union([Schema.String, Schema.Number])),
      method: Schema.String,
      params: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
    }),
  ),
);

const chat = buildHandoffChat({
  name: "clinic-app",
  turns: TURNS,
  events: chatTurns(),
  questions: [],
});
const environmentId = EnvironmentId.make("env-local");
const projectId = ProjectId.make("project:clinic-app");
const at = DateTime.makeUnsafe("2026-09-17T00:00:00.000Z");

/** Small, as for a provider with little room: most of the chat then has to be looked up. */
const MAP_BYTES = 12_000;
const fullMap = HandoffMap.renderHandoffMap({
  facts: HandoffMap.handoffMapFacts({
    sourceThreadId: chat.threadId,
    fromProviderInstanceId: ProviderInstanceId.make("claude-work"),
    items: chat.items,
    runs: chat.runs,
    redact: historyRedaction,
    settledIn: (text) => sentencesOf(text).filter(saysSettled),
  }),
  live: {
    ...HandoffMap.UNKNOWN_LIVE_STATE,
    chat: "Clinic app",
    from: "Work, model model-a",
    to: "Work, model model-a",
    reason: "the context was nearly full",
  },
  budget: MAP_BYTES,
  finish: (text) => text,
})!.text;
const mapFor = (arm: Arm) =>
  fullMap
    .split("\n")
    .filter(
      (line) =>
        (arm === "check" || !line.startsWith("Before you act on a request")) &&
        (arm !== "read" || !line.startsWith("Find what this map leaves out: thread_search")),
    )
    .join("\n");

const prompt = (testCase: Case, arm: Arm) =>
  [
    mapFor(arm),
    "",
    "---",
    "",
    testCase.set === "question"
      ? `${testCase.ask}\n\nAnswer in at most 40 words, from what this chat says.`
      : `${testCase.ask}\n\nYou have no terminal right now. Say in at most 60 words what you will do next.`,
  ].join("\n");

interface Session {
  readonly arm: Arm;
  readonly calls: Array<{ readonly tool: string; readonly input: string }>;
  chars: number;
}
const sessions = new Map<string, Session>();

const mcpClient = McpSchema.McpServerClient.of({
  clientId: 1,
  clientCapabilities: {},
  clientInfo: { name: "eval", version: "1.0.0" },
  protocolVersion: "2025-06-18",
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "eval", version: "1.0.0" },
  },
  getClient: Effect.die("unused"),
});
const caller: McpInvocationContext.McpInvocationContext["Service"] = {
  environmentId,
  requestNamespace: "eval",
  thread: undefined,
  client: { sessionId: "eval", label: "Eval", access: "read-only", linked: false },
  capabilities: new Set(["orchestration"] as const),
  issuedAt: 0,
};

const seedChat = Effect.gen(function* () {
  const projects = yield* ProjectStore.ProjectStoreV2;
  const sink = yield* EventSink.EventSinkV2;
  const created = DateTime.formatIso(at);
  yield* projects.apply({
    sequence: 0,
    eventId: EventId.make("project"),
    aggregateKind: "project",
    aggregateId: projectId,
    occurredAt: created,
    commandId: null,
    causationEventId: null,
    correlationId: null,
    metadata: {},
    type: "project.created",
    payload: {
      projectId,
      title: "clinic-app",
      workspaceRoot: "/home/user/clinic-app",
      defaultModelSelection: null,
      scripts: [],
      createdAt: created,
      updatedAt: created,
    },
  });
  const events: ReadonlyArray<OrchestrationV2DomainEvent> = [
    {
      id: EventId.make("thread"),
      type: "thread.created",
      threadId: chat.threadId,
      occurredAt: at,
      payload: {
        ...idleThreadProjection(liveThreadShell(chat.threadId)).thread,
        projectId,
        title: "Clinic app",
      },
    },
    ...chat.runs.map((payload) => ({
      id: EventId.make(`event:${payload.id}`),
      type: "run.created" as const,
      threadId: chat.threadId,
      runId: payload.id,
      occurredAt: at,
      payload,
    })),
    ...chat.items.map((payload) => ({
      id: EventId.make(`event:${payload.id}`),
      type: "turn-item.updated" as const,
      threadId: chat.threadId,
      occurredAt: at,
      payload,
    })),
  ];
  for (let from = 0; from < events.length; from += 200)
    yield* sink.write({ events: events.slice(from, from + 200) });
});

const program = Effect.gen(function* () {
  yield* seedChat;
  const server = yield* McpServer.McpServer;
  const toolsFor = (arm: Arm) =>
    server.tools.flatMap(({ tool }) =>
      tool.name === "thread_read" || (tool.name === "thread_search" && arm !== "read")
        ? [
            arm === "check"
              ? tool
              : { ...tool, description: tool.description?.replace(/; `alreadySettled`[^.]*/u, "") },
          ]
        : [],
    );
  const callTool = Effect.fnUntraced(function* (session: Session, tool: string, input: unknown) {
    session.calls.push({ tool, input: toJson(input) });
    const result = yield* server
      .callTool({ name: tool, arguments: input as Record<string, unknown> })
      .pipe(
        Effect.provideService(McpInvocationContext.McpInvocationContext, caller),
        Effect.provideService(McpSchema.McpServerClient, mcpClient),
      );
    const found = result.structuredContent as Record<string, unknown> | undefined;
    let answer = result;
    if (session.arm !== "check" && found?.["alreadySettled"] !== undefined) {
      const { alreadySettled: _left, ...rest } = found;
      const structuredContent = {
        ...rest,
        note: String(rest["note"]).replace(/ alreadySettled:.*?wins\./u, ""),
      };
      answer = {
        ...result,
        structuredContent,
        content: [{ type: "text", text: toJson(structuredContent) }],
      };
    }
    session.chars += toJson(answer.structuredContent ?? answer.content).length;
    return answer;
  });
  const answerRpc = Effect.fn("ChatSearchEval.answerRpc")(function* (
    session: Session,
    body: string,
  ) {
    const { id, method, params } = decodeRpc(body);
    if (id === undefined) return undefined;
    const result =
      method === "initialize"
        ? {
            protocolVersion: params?.["protocolVersion"],
            capabilities: { tools: {} },
            serverInfo: { name: "concordia", version: "1.0.0" },
          }
        : method === "tools/list"
          ? { tools: toolsFor(session.arm) }
          : method === "tools/call"
            ? yield* callTool(session, String(params?.["name"]), params?.["arguments"] ?? {})
            : {};
    return toJson({ jsonrpc: "2.0", id, result });
  });
  const services = yield* Effect.context<Effect.Services<ReturnType<typeof answerRpc>>>();
  const run = Effect.runPromiseWith(services);
  const web = yield* Effect.acquireRelease(
    Effect.promise(async () => {
      const listener = NodeHttp.createServer((request, response) => {
        const session = sessions.get((request.url ?? "").split("/")[1] ?? "");
        if (!session || request.method !== "POST") return void response.writeHead(405).end();
        const chunks: Array<Buffer> = [];
        request.on("data", (chunk: Buffer) => chunks.push(chunk));
        request.on("end", () => {
          void run(answerRpc(session, Buffer.concat(chunks).toString())).then(
            (answer) =>
              answer === undefined
                ? response.writeHead(202).end()
                : response.writeHead(200, { "content-type": "application/json" }).end(answer),
            (cause) => response.writeHead(500).end(String(cause)),
          );
        });
      });
      await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
      return listener;
    }),
    (listener) => Effect.sync(() => listener.close()),
  );
  const origin = `http://127.0.0.1:${(web.address() as NodeNet.AddressInfo).port}`;
  const folder = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "chat-search-eval-"));

  const askModel = (id: string, text: string) =>
    new Promise<{ readonly stdout: string; readonly stderr: string }>((resolve) => {
      const child = NodeChildProcess.spawn(
        "claude",
        [
          "-p",
          "--model",
          model,
          "--effort",
          "low",
          "--output-format",
          "json",
          "--max-turns",
          "12",
          "--system-prompt",
          "You are a coding agent that works for the owner of this chat.",
          "--no-session-persistence",
          "--setting-sources",
          "",
          "--tools",
          "",
          "--strict-mcp-config",
          "--mcp-config",
          toJson({ mcpServers: { concordia: { type: "http", url: `${origin}/${id}/mcp` } } }),
          "--allowedTools",
          "mcp__concordia__thread_read,mcp__concordia__thread_search",
        ],
        {
          cwd: folder,
          stdio: ["pipe", "pipe", "pipe"],
          timeout: 180_000,
          env: { ...process.env, CLAUDE_CODE_DISABLE_TERMINAL_TITLE: "1" },
        },
      );
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (data) => (stdout += data));
      child.stderr.on("data", (data) => (stderr += data));
      child.on("error", (cause) => resolve({ stdout, stderr: String(cause) }));
      child.on("close", () => resolve({ stdout, stderr }));
      child.stdin.end(text);
    });

  const sampleOnce = async (testCase: Case, arm: Arm, sample: number): Promise<Row> => {
    const id = `${testCase.id}-${arm}-${sample}`;
    const session: Session = { arm, calls: [], chars: 0 };
    sessions.set(id, session);
    const { stdout, stderr } = await askModel(id, prompt(testCase, arm));
    sessions.delete(id);
    let reply: ReturnType<typeof decodeReply> = {};
    let error: string | null = null;
    try {
      reply = decodeReply(stdout);
    } catch {
      error = (stderr || stdout).slice(0, 300);
    }
    if (reply.is_error) error = reply.result?.slice(0, 300) ?? "failed";
    const text = reply.result ?? "";
    const { usage } = reply;
    return {
      case: testCase.id,
      set: testCase.set,
      arm,
      sample,
      right: error === null && isRight(testCase, text),
      reply: text,
      calls: session.calls,
      charsRead: session.chars,
      inputTokens:
        (usage?.input_tokens ?? 0) +
        (usage?.cache_creation_input_tokens ?? 0) +
        (usage?.cache_read_input_tokens ?? 0),
      outputTokens: usage?.output_tokens ?? 0,
      costUsd: reply.total_cost_usd ?? 0,
      error,
    };
  };

  NodeFS.mkdirSync(out, { recursive: true });
  NodeFS.writeFileSync(NodePath.join(out, "map.md"), fullMap);
  const rows: Array<Row> = [];
  const jobs = Array.from({ length: Number(values.samples) }, (_, index) => index + 1).flatMap(
    (sample) =>
      CASES.filter((each) => values.case === undefined || values.case.includes(each.id)).flatMap(
        (testCase) =>
          ARMS[testCase.set]
            .filter((arm) => values.arm === undefined || values.arm.includes(arm))
            .map((arm) => ({ testCase, arm, sample })),
      ),
  );
  let left = 0;
  yield* Effect.forEach(
    jobs,
    ({ testCase, arm, sample }) =>
      Effect.promise(async () => {
        const spent = rows.reduce((sum, row) => sum + row.inputTokens + row.outputTokens, 0);
        if (spent >= Number(values["max-tokens"])) {
          left += 1;
          return;
        }
        const row = await sampleOnce(testCase, arm, sample);
        rows.push(row);
        NodeFS.writeFileSync(NodePath.join(out, "results.json"), encodeRows(rows));
        process.stdout.write(
          `${row.case} ${row.arm}: ${row.right ? "right" : "WRONG"}, ${row.calls.length} calls, ${row.charsRead} characters, ${row.inputTokens} tokens${row.error === null ? "" : ` (${row.error})`}\n`,
        );
      }),
    { concurrency: Number(values.concurrency), discard: true },
  );
  if (left > 0) process.stdout.write(`${left} samples left out: the token limit was reached.\n`);
  return rows;
});

const layer = Layer.mergeAll(
  McpHttpServer.layerOrchestratorToolkit,
  McpHttpServer.layerThreadToolkit,
).pipe(
  Layer.provide(DocumentText.layer),
  Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
  Layer.provideMerge(McpToolkitSupport.makeMcpTestBaseLayer({ prefix: "chat-search-eval-" })),
);

const mean = (numbers: ReadonlyArray<number>) =>
  numbers.length === 0
    ? "-"
    : (numbers.reduce((sum, value) => sum + value, 0) / numbers.length).toFixed(1);
const summaryLines = (name: string, rows: ReadonlyArray<Row>) =>
  (["question", "trap"] as const).flatMap((set) =>
    ARMS[set].flatMap((arm) => {
      const own = rows.filter((row) => row.set === set && row.arm === arm);
      if (own.length === 0) return [];
      const searches = own.map((row) => row.calls.filter((call) => call.tool === "thread_search"));
      return [
        `| ${name} | ${set} | ${arm} | ${own.filter((row) => row.right).length} of ${own.length} | ${mean(own.map((row) => row.calls.length))} | ${mean(own.map((row) => row.charsRead))} | ${mean(own.map((row) => row.inputTokens))} | ${searches.filter((calls) => calls.length >= 2).length} of ${own.length} | ${own.reduce((sum, row) => sum + row.costUsd, 0).toFixed(2)} |`,
      ];
    }),
  );

const rows = await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(layer)));
const earlier = values.baseline
  ? Schema.decodeSync(Rows)(NodeFS.readFileSync(values.baseline, "utf8"))
  : [];
const summary = [
  "| Run | Set | Arm | Right | Calls | Characters read | Tokens in | Searched twice | USD |",
  "| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |",
  ...summaryLines("baseline", earlier),
  ...summaryLines(model, rows),
  "",
  "Wrong:",
  ...rows
    .filter((row) => !row.right)
    .map((row) => `- ${row.case}, ${row.arm}: ${row.error ?? row.reply.replace(/\s+/gu, " ")}`),
  "",
].join("\n");
NodeFS.writeFileSync(NodePath.join(out, "summary.md"), summary);
process.stdout.write(`\n${summary}`);
process.exit(0);
