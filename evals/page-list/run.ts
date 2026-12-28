#!/usr/bin/env node
// An eval script, not server code: it serves pages and MCP to a local CLI on a real port.
// oxlint-disable effecttsgo/node-builtin-import
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import type * as NodeNet from "node:net";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  EnvironmentId,
  PREVIEW_AUTOMATION_SERVER_OPERATIONS,
  ProviderInstanceId,
  ThreadId,
} from "@concordia/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
// oxlint-disable-next-line concordia/no-raw-mcp-registration -- the eval calls the preview tools McpHttpServer registered and registers none.
import { McpSchema, McpServer } from "effect/ai";

import * as ServerConfig from "../../apps/server/src/config.ts";
import * as McpHttpServer from "../../apps/server/src/mcp/McpHttpServer.ts";
import type * as McpInvocationContext from "../../apps/server/src/mcp/McpInvocationContext.ts";
import { McpInvocationContext as Invocation } from "../../apps/server/src/mcp/McpInvocationContext.ts";
import * as McpToolAccessTestkit from "../../apps/server/src/mcp/McpToolAccess.testkit.ts";
import * as PreviewAutomationBroker from "../../apps/server/src/mcp/PreviewAutomationBroker.ts";
import { registerPageListEngines } from "../../apps/server/src/preview/PageList.ts";
import * as ServerBrowserPage from "../../apps/server/src/preview/ServerBrowserPage.ts";
import { cases, isRight, pageHtml, type PageCase, trackerFrame } from "./cases.ts";

const { values } = NodeUtil.parseArgs({
  options: {
    out: { type: "string" },
    model: { type: "string", default: "haiku" },
    case: { type: "string", multiple: true },
    samples: { type: "string", default: "3" },
    concurrency: { type: "string", default: "3" },
    baseline: { type: "string" },
  },
});
if (!values.out) throw new Error("Use --out <directory> [--model <id>] [--case <id>].");
const out = values.out;
const model = values.model;
for (const id of values.case ?? []) {
  if (!cases.some((each) => each.id === id)) throw new Error(`Unknown case id: ${id}.`);
}
const selected = values.case ? cases.filter((each) => values.case!.includes(each.id)) : cases;

const Row = Schema.Struct({
  case: Schema.String,
  sample: Schema.Number,
  model: Schema.String,
  right: Schema.Boolean,
  answer: Schema.NullOr(Schema.String),
  steps: Schema.Number,
  snapshots: Schema.Number,
  browserBytes: Schema.Number,
  pictures: Schema.Number,
  asked: Schema.Array(Schema.String),
  inputTokens: Schema.Number,
  costUsd: Schema.Number,
  seconds: Schema.Number,
  error: Schema.NullOr(Schema.String),
});
type Row = typeof Row.Type;
const encodeRows = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Row)));
const decodeRows = Schema.decodeSync(Schema.fromJsonString(Schema.Array(Row)));
const decodeReply = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      result: Schema.optional(Schema.String),
      is_error: Schema.optional(Schema.Boolean),
      total_cost_usd: Schema.optional(Schema.Number),
      usage: Schema.optional(
        Schema.Struct({
          input_tokens: Schema.Number,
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
const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const environmentId = EnvironmentId.make("eval-environment");
const clientId = "eval-browser";
const TOOLS = new Set(["preview_snapshot", "preview_act", "preview_wait_for"]);
type BrowserPage = Parameters<typeof ServerBrowserPage.click>[0];
type Browser = NonNullable<ReturnType<ReturnType<BrowserPage["context"]>["browser"]>>;
const { chromium, selectors } = NodeModule.createRequire(
  new URL("../../apps/server/package.json", import.meta.url),
)("playwright-core") as {
  readonly chromium: { readonly launch: () => Promise<Browser> };
  readonly selectors: Parameters<typeof registerPageListEngines>[0];
};
type Cdp = Parameters<typeof ServerBrowserPage.captureViewport>[0];

interface Session {
  readonly testCase: PageCase;
  readonly page: BrowserPage;
  readonly cdp: Cdp;
  readonly threadId: ThreadId;
  steps: number;
  snapshots: number;
  bytes: number;
  pictures: number;
  readonly asked: Array<string>;
}

const prompt = (testCase: PageCase) =>
  [
    "Complete the task on the page that is already open in the Concordia browser tab.",
    "Use only the preview tools, and only what the page shows. If the page does not answer the question, say cannot determine instead of guessing.",
    "End with one line: ANSWER: <short value>. For a task that only asks for an action, the value is done.",
    `Task: ${testCase.prompt}`,
  ].join("\n");

/** The browser side of the broker: what ServerBrowser does with an operation, without its tabs. */
const perform = (session: Session, operation: string, input: unknown): Promise<unknown> => {
  const { page, cdp } = session;
  const actions = ServerBrowserPage as unknown as Record<
    string,
    (page: BrowserPage, input: unknown) => Promise<unknown>
  >;
  if (operation === "status") {
    return Promise.resolve({ url: page.url(), tabId: "tab-eval", title: "", loading: false });
  }
  if (operation !== "snapshot") return actions[operation]!(page, input).then((done) => done ?? {});
  const options = input as { readonly list?: boolean; readonly pixelsRequired?: boolean };
  const source = {
    page,
    cdp,
    renderScale: 1,
    consoleEntries: [],
    networkEntries: [],
    actionTimeline: [],
  } as const;
  if (options.list) return ServerBrowserPage.pageList(source, options.pixelsRequired !== false);
  return options.pixelsRequired === false
    ? ServerBrowserPage.snapshotMetadata(source)
    : ServerBrowserPage.snapshot(source);
};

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
const invocationFor = (session: Session): McpInvocationContext.McpInvocationContext["Service"] => ({
  environmentId,
  requestNamespace: session.threadId,
  thread: {
    threadId: session.threadId,
    providerSessionId: session.threadId,
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
  client: undefined,
  capabilities: new Set(["preview"] as const),
  issuedAt: 1,
});

const program = Effect.gen(function* () {
  const server = yield* McpServer.McpServer;
  const broker = yield* PreviewAutomationBroker.PreviewAutomationBroker;
  const connected = yield* Deferred.make<void>();
  const events = yield* broker.connect({
    clientId,
    environmentId,
    supportedOperations: [...PREVIEW_AUTOMATION_SERVER_OPERATIONS],
  });
  yield* events.pipe(
    Stream.runForEach((event) => {
      if (event.type === "connected")
        return Deferred.succeed(connected, undefined).pipe(Effect.asVoid);
      const { request, connectionId } = event;
      const session = [...sessions.values()].find((each) => each.threadId === request.threadId)!;
      const reply = { clientId, connectionId, requestId: request.requestId };
      return Effect.tryPromise({
        try: () => perform(session, request.operation, request.input),
        catch: (cause) => ServerBrowserPage.toOperationError(cause),
      }).pipe(
        Effect.matchEffect({
          onSuccess: (result) => broker.respond({ ...reply, ok: true, result }),
          onFailure: ({ tag, message, detail }) =>
            broker.respond({ ...reply, ok: false, error: { _tag: tag, message, detail } }),
        }),
        Effect.forkScoped,
        Effect.asVoid,
      );
    }),
    Effect.forkScoped,
  );
  yield* Deferred.await(connected);

  const callTool = Effect.fnUntraced(function* (session: Session, name: string, input: object) {
    session.steps += 1;
    const args = input as Record<string, unknown>;
    if (name === "preview_snapshot") {
      session.snapshots += 1;
      for (const key of ["full", "includeImage", "fromLine"])
        if (args[key]) session.asked.push(key);
    }
    const result = yield* server
      .callTool({ name, arguments: args })
      .pipe(
        Effect.provideService(Invocation, invocationFor(session)),
        Effect.provideService(McpSchema.McpServerClient, mcpClient),
      );
    session.bytes += Buffer.byteLength(toJson(result.structuredContent ?? {}));
    const content = result.content.map((part) => {
      if (part.type !== "image") return part;
      session.pictures += 1;
      return { ...part, data: Buffer.from(part.data).toString("base64") };
    });
    return { ...result, content };
  });
  const answerRpc = Effect.fn("PageListEval.answerRpc")(function* (session: Session, body: string) {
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
          ? { tools: server.tools.map(({ tool }) => tool).filter(({ name }) => TOOLS.has(name)) }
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
        const [, id = "", route] = (request.url ?? "").split("/");
        const session = sessions.get(id);
        if (route !== "mcp") {
          const testCase = cases.find((each) => each.id === id);
          response.setHeader("content-type", "text/html; charset=utf-8");
          response.end(
            route === "tracker-frame"
              ? pageHtml("Partner tracker", trackerFrame)
              : testCase && pageHtml(testCase.name, testCase.body),
          );
          return;
        }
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

  registerPageListEngines(selectors);
  const browser = yield* Effect.acquireRelease(
    Effect.promise(() => chromium.launch()),
    (launched) => Effect.promise(() => launched.close()),
  );
  const workspace = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "page-list-eval-"));

  const askModel = (id: string, testCase: PageCase) =>
    new Promise<{ readonly stdout: string; readonly stderr: string }>((resolve) => {
      const config = { mcpServers: { concordia: { type: "http", url: `${origin}/${id}/mcp` } } };
      const child = NodeChildProcess.spawn(
        "claude",
        [
          "-p",
          "--model",
          model,
          "--output-format",
          "json",
          "--no-session-persistence",
          "--setting-sources",
          "",
          "--tools",
          "",
          "--strict-mcp-config",
          "--mcp-config",
          toJson(config),
          "--allowedTools",
          [...TOOLS].map((name) => `mcp__concordia__${name}`).join(","),
        ],
        { cwd: workspace, stdio: ["pipe", "pipe", "pipe"], timeout: 240_000 },
      );
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (data) => (stdout += data));
      child.stderr.on("data", (data) => (stderr += data));
      child.on("error", (cause) => resolve({ stdout, stderr: String(cause) }));
      child.on("close", () => resolve({ stdout, stderr }));
      child.stdin.end(prompt(testCase));
    });

  const sampleOnce = async (testCase: PageCase, sample: number): Promise<Row> => {
    const id = `${testCase.id}-${sample}`;
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    const session: Session = {
      testCase,
      page,
      cdp: await context.newCDPSession(page),
      threadId: ThreadId.make(`eval-${id}`),
      steps: 0,
      snapshots: 0,
      bytes: 0,
      pictures: 0,
      asked: [],
    };
    sessions.set(id, session);
    try {
      await page.goto(`${origin}/${testCase.id}/page`);
      const started = performance.now();
      const { stdout, stderr } = await askModel(id, testCase);
      const seconds = (performance.now() - started) / 1000;
      let reply: ReturnType<typeof decodeReply> = {};
      let error: string | null = null;
      try {
        reply = decodeReply(stdout);
      } catch {
        error = (stderr || stdout).slice(0, 300);
      }
      if (reply.is_error) error = reply.result?.slice(0, 300) ?? "failed";
      const answer = /ANSWER:\s*(.+)\s*$/i.exec(reply.result ?? "")?.[1]?.trim() ?? null;
      const end = testCase.end;
      const target = end && (end.frame ? page.frameLocator("iframe") : page).locator(end.selector);
      const reading = end?.attribute
        ? target?.getAttribute(end.attribute, { timeout: 2_000 })
        : target?.textContent({ timeout: 2_000 });
      const endState = (await reading?.catch(() => null)) ?? null;
      const { usage } = reply;
      return {
        case: testCase.id,
        sample,
        model,
        right: error === null && session.steps > 0 && isRight(testCase, answer, endState),
        answer,
        steps: session.steps,
        snapshots: session.snapshots,
        browserBytes: session.bytes,
        pictures: session.pictures,
        asked: session.asked,
        inputTokens:
          (usage?.input_tokens ?? 0) +
          (usage?.cache_creation_input_tokens ?? 0) +
          (usage?.cache_read_input_tokens ?? 0),
        costUsd: reply.total_cost_usd ?? 0,
        seconds,
        error,
      };
    } finally {
      sessions.delete(id);
      await context.close();
    }
  };

  const samples = Array.from({ length: Number(values.samples) }, (_, index) => index + 1);
  const rows: Array<Row> = [];
  NodeFS.mkdirSync(out, { recursive: true });
  yield* Effect.forEach(
    samples.flatMap((sample) => selected.map((testCase) => ({ testCase, sample }))),
    ({ testCase, sample }) =>
      Effect.promise(() => sampleOnce(testCase, sample)).pipe(
        Effect.map((row) => {
          rows.push(row);
          NodeFS.writeFileSync(NodePath.join(out, "results.json"), encodeRows(rows));
          process.stdout.write(
            `${row.case} ${row.sample}: ${row.right ? "right" : "WRONG"} (${row.answer ?? row.error}), ${row.steps} steps, ${row.browserBytes} bytes\n`,
          );
        }),
      ),
    { concurrency: Number(values.concurrency), discard: true },
  );
  return rows;
});

const layer = McpHttpServer.layerPreviewToolkit.pipe(
  Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
  Layer.provideMerge(McpToolAccessTestkit.liveThreadsLayer),
  Layer.provideMerge(PreviewAutomationBroker.layer),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "page-list-eval-" })),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

const median = (numbers: ReadonlyArray<number>) =>
  numbers.toSorted((a, b) => a - b)[Math.floor(numbers.length / 2)] ?? 0;
const summary = (name: string, rows: ReadonlyArray<Row>) =>
  `| ${name} | ${rows.filter((row) => row.right).length}/${rows.length} | ${median(rows.map((row) => row.steps))} | ${median(rows.map((row) => row.browserBytes))} | ${rows.reduce((sum, row) => sum + row.browserBytes, 0)} | ${median(rows.map((row) => row.inputTokens))} | ${rows.reduce((sum, row) => sum + row.costUsd, 0).toFixed(2)} |`;

const rows = await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(layer)));
const earlier = values.baseline ? decodeRows(NodeFS.readFileSync(values.baseline, "utf8")) : [];
const comparable = earlier.filter((row) => rows.some((each) => each.case === row.case));
const text = [
  "| Run | Right | Steps (median) | Browser bytes (median) | Browser bytes (all) | Input tokens (median) | Cost in USD |",
  "| --- | --- | --- | --- | --- | --- | --- |",
  ...(comparable.length > 0 ? [summary("baseline", comparable)] : []),
  summary(model, rows),
  "",
  "| Case | Baseline | Now |",
  "| --- | --- | --- |",
  ...selected.map(({ id }) => {
    const score = (from: ReadonlyArray<Row>) => {
      const own = from.filter((row) => row.case === id);
      return own.length === 0 ? "" : `${own.filter((row) => row.right).length}/${own.length}`;
    };
    return `| ${id} | ${score(comparable)} | ${score(rows)} |`;
  }),
  "",
].join("\n");
NodeFS.writeFileSync(NodePath.join(out, "summary.md"), text);
process.stdout.write(`\n${text}`);
