// A stand-in for `codex app-server` in the `showcase` state: it plays the chats in chats.json.
// Shapes follow the recorded transcripts in apps/server/testkit/fixtures. No model, no network.
import * as NodeCrypto from "node:crypto";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";

import {
  account,
  callTool,
  inHours,
  showInput,
  sleep,
  STEP_MS,
  stepsFor,
  writeEdit,
} from "./agent.mjs";

const VERSION = "0.159.0";
const MODEL = "gpt-6.3-astra";
if (process.argv.includes("--version")) {
  process.stdout.write(`codex-cli ${VERSION}\n`);
  process.exit(0);
}
if (process.argv[2] === "login") {
  process.stdout.write("Logged in using ChatGPT\n");
  process.exit(0);
}
if (!process.argv.includes("app-server")) process.exit(0);

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const notify = (method, params) => send({ method, params, emittedAtMs: Date.now() });
const seconds = (hours = 0) => Math.floor(inHours(hours) / 1_000);
const threads = new Map();

const limits = () => {
  const own = account();
  return {
    limitId: "codex",
    limitName: null,
    primary: {
      usedPercent: own.session,
      windowDurationMins: 300,
      resetsAt: seconds(own.resetsInHours),
    },
    secondary: {
      usedPercent: own.week,
      windowDurationMins: 10_080,
      resetsAt: seconds(own.weekResetsInHours),
    },
    credits: null,
    planType: "pro",
    rateLimitReachedType: null,
  };
};

const threadOf = (id, cwd) => ({
  id,
  sessionId: id,
  environments: [],
  extra: null,
  forkedFromId: null,
  parentThreadId: null,
  preview: "",
  ephemeral: false,
  section: null,
  sectionEnteredAt: null,
  projectId: null,
  historyMode: "paginated",
  modelProvider: "openai",
  model: MODEL,
  reasoningEffort: null,
  createdAt: seconds(),
  updatedAt: seconds(),
  recencyAt: seconds(),
  status: { type: "idle" },
  path: NodePath.join(process.env.SHOWCASE_HOME, `${id}.jsonl`),
  cwd,
  cliVersion: VERSION,
  originator: "stand-in",
  source: "vscode",
  canAcceptDirectInput: true,
  threadSource: null,
  agentNickname: null,
  agentRole: null,
  gitInfo: null,
  name: null,
  daybreakEnabled: null,
  turns: [],
});

async function play(threadId, turnId, prompt) {
  const { cwd, concordia } = threads.get(threadId);
  const startedAt = seconds();
  const turn = (status, items) => ({
    id: turnId,
    items,
    itemsView: "summary",
    status,
    error: null,
    startedAt,
    completedAt: status === "inProgress" ? null : seconds(),
    durationMs: status === "inProgress" ? null : 1,
  });
  /** Starts an item and completes it with what `finish` resolves to. */
  const item = async (start, finish) => {
    notify("item/started", { item: start, threadId, turnId, startedAtMs: Date.now() });
    const done = { ...start, ...(await finish()) };
    notify("item/completed", { item: done, threadId, turnId, completedAtMs: Date.now() });
    return done;
  };
  notify("thread/status/changed", { threadId, status: { type: "active", activeFlags: [] } });
  notify("turn/started", { threadId, turn: turn("inProgress", []) });
  const steps = stepsFor(prompt);
  let last;
  for (const step of steps) {
    await sleep(STEP_MS);
    const id = `item_${NodeCrypto.randomUUID()}`;
    if (step.say !== undefined) {
      last = await item(
        {
          type: "agentMessage",
          id,
          text: "",
          phase: step === steps.at(-1) ? "final_answer" : "commentary",
          memoryCitation: null,
          delivery: null,
          questions: null,
        },
        async () => ({ text: step.say }),
      );
    }
    if (step.run !== undefined) {
      const { command, output } = step.run;
      await item(
        {
          type: "commandExecution",
          id,
          command,
          cwd,
          processId: null,
          source: "agent",
          status: "inProgress",
          commandActions: [{ type: "unknown", command }],
          aggregatedOutput: null,
          exitCode: null,
          durationMs: null,
        },
        async () => ({ status: "completed", aggregatedOutput: output, exitCode: 0, durationMs: 1 }),
      );
    }
    if (step.edit !== undefined) {
      const path = writeEdit(cwd, step.edit);
      const changes = [{ path, kind: { type: "add" }, diff: step.edit.text }];
      await item({ type: "fileChange", id, changes, status: "inProgress" }, async () => ({
        status: "completed",
      }));
    }
    if (step.show !== undefined) {
      const input = showInput(cwd, step.show);
      await item(
        {
          type: "mcpToolCall",
          id,
          server: "concordia",
          tool: "show_beside_chat",
          status: "inProgress",
          arguments: input,
          result: null,
          error: null,
          durationMs: null,
        },
        async () => {
          const result = await callTool(concordia, "show_beside_chat", input);
          return {
            status: "completed",
            durationMs: 1,
            result: {
              content: result.content,
              structuredContent: result.structuredContent ?? null,
              _meta: null,
            },
          };
        },
      );
    }
  }
  notify("turn/completed", { threadId, turn: turn("completed", last ? [last] : []) });
  notify("thread/status/changed", { threadId, status: { type: "idle" } });
}

function handle(method, params = {}) {
  switch (method) {
    case "initialize":
      return {
        userAgent: `stand-in/${VERSION}`,
        codexHome: process.env.CODEX_HOME ?? process.env.SHOWCASE_HOME,
        platformFamily: "unix",
        platformOs: "linux",
      };
    case "account/read":
      return {
        account: { type: "chatgpt", email: account().email, planType: "pro" },
        requiresOpenaiAuth: true,
      };
    case "account/rateLimits/read":
      return { rateLimits: limits(), rateLimitsByLimitId: { codex: limits() } };
    case "model/list":
      return {
        data: [
          {
            id: MODEL,
            model: MODEL,
            displayName: "GPT-6.3 Astra",
            description: "Stand-in",
            hidden: false,
            isDefault: true,
            defaultReasoningEffort: "medium",
            supportedReasoningEfforts: [{ reasoningEffort: "medium", description: "Medium" }],
            inputModalities: ["text", "image"],
          },
        ],
        nextCursor: null,
      };
    case "config/read":
      return { config: {}, origins: {} };
    case "configRequirements/read":
      return { requirements: null };
    case "skills/list":
      return { data: [] };
    case "mcpServerStatus/list":
      return { data: [], nextCursor: null };
    case "thread/start":
    case "thread/resume": {
      const id = params.threadId ?? NodeCrypto.randomUUID();
      const cwd = params.cwd ?? process.cwd();
      const server = params.config?.["mcp_servers.concordia"];
      threads.set(id, { cwd, concordia: { url: server?.url, headers: server?.http_headers } });
      return {
        thread: threadOf(id, cwd),
        model: MODEL,
        modelProvider: "openai",
        serviceTier: null,
        disabledPluginIds: [],
        cwd,
        runtimeWorkspaceRoots: [cwd],
        instructionSources: [],
        approvalPolicy: "on-request",
        approvalsReviewer: "user",
        sandbox: { type: "dangerFullAccess" },
        activePermissionProfile: null,
        reasoningEffort: null,
        multiAgentMode: "explicitRequestOnly",
      };
    }
    case "thread/read":
      return { thread: threadOf(params.threadId, process.cwd()) };
    case "turn/start": {
      const id = NodeCrypto.randomUUID();
      const prompt = params.input.map((part) => part.text ?? "").join("\n");
      setImmediate(() => void play(params.threadId, id, prompt));
      return {
        turn: {
          id,
          items: [],
          itemsView: "notLoaded",
          status: "inProgress",
          error: null,
          startedAt: null,
          completedAt: null,
          durationMs: null,
        },
      };
    }
    case "thread/goal/get":
      return { goal: null };
    case "thread/unsubscribe":
      return { status: "unsubscribed" };
    default:
      return {};
  }
}

NodeReadline.createInterface({ input: process.stdin }).on("line", (line) => {
  if (line.trim() === "") return;
  const { id, method, params } = JSON.parse(line);
  if (id !== undefined && method !== undefined) send({ id, result: handle(method, params) });
});
