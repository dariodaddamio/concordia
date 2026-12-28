#!/usr/bin/env node
// A stand-in for the Codex command line: `codex app-server` with an account and limits that a file
// in its CODEX_HOME names, and no model. Shapes follow the recorded transcripts in
// apps/server/testkit/fixtures. No sign-in, no network.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";

const home = process.env.CODEX_HOME ?? ".";
const args = process.argv.slice(2);
if (args.includes("--version")) {
  console.log("codex-cli 0.156.1");
  process.exit(0);
}
if (args[0] === "login") {
  console.log("Logged in using ChatGPT");
  process.exit(0);
}
if (!args.includes("app-server")) process.exit(0);

// Read again each time: every process of an account sees a limit one of them ran into.
const accountFile = NodePath.join(home, "account.json");
const readAccount = () => JSON.parse(NodeFS.readFileSync(accountFile, "utf8"));
const account = readAccount();
const now = () => performance.timeOrigin + performance.now();
const log = (entry) =>
  NodeFS.appendFileSync(
    account.log,
    `${JSON.stringify({ pid: process.pid, account: account.name, at: now(), ...entry })}\n`,
  );
const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const notify = (method, params) => send({ method, params, emittedAtMs: Math.round(now()) });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const seconds = () => Math.floor(Date.now() / 1_000);

const limits = (used = readAccount().used) => ({
  limitId: "codex",
  limitName: null,
  primary: { usedPercent: used, windowDurationMins: 300, resetsAt: seconds() + 2 * 3_600 },
  secondary: {
    usedPercent: account.week,
    windowDurationMins: 10_080,
    resetsAt: seconds() + 4 * 86_400,
  },
  credits: null,
  planType: "pro",
  rateLimitReachedType: used >= 100 ? "rate_limit_reached" : null,
});

const MODEL = "gpt-6-luna";
const threads = new Map();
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
  path: NodePath.join(home, "sessions", `${id}.jsonl`),
  cwd,
  cliVersion: "0.156.1",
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
const opened = (id, cwd) => ({
  thread: threadOf(id, cwd),
  model: MODEL,
  modelProvider: "openai",
  serviceTier: null,
  disabledPluginIds: [],
  cwd,
  runtimeWorkspaceRoots: [cwd],
  instructionSources: [],
  approvalPolicy: "never",
  approvalsReviewer: "user",
  sandbox: { type: "dangerFullAccess" },
  activePermissionProfile: null,
  reasoningEffort: null,
  multiAgentMode: "explicitRequestOnly",
});

async function play(threadId, turnId, input) {
  const text = input.map((part) => part.text ?? "").join("\n");
  const injected = threads.get(threadId)?.injected ?? "";
  log({
    event: "prompt",
    sessionId: threadId,
    text: /bench:\w+/.exec(text)?.[0] ?? text.slice(0, 200),
    length: text.length,
    context: injected.length,
    full: `${injected}\n${text}`.slice(0, 20_000),
  });
  const startedAt = seconds();
  const turn = (status, items, error = null) => ({
    id: turnId,
    items,
    itemsView: "summary",
    status,
    error,
    startedAt,
    completedAt: status === "inProgress" ? null : seconds(),
    durationMs: status === "inProgress" ? null : 1,
  });
  notify("thread/status/changed", { threadId, status: { type: "active", activeFlags: [] } });
  notify("turn/started", { threadId, turn: turn("inProgress", []) });
  const say = async (value, phase) => {
    const id = `msg_${NodeCrypto.randomUUID()}`;
    const item = {
      type: "agentMessage",
      id,
      text: value,
      phase,
      memoryCitation: null,
      delivery: null,
      questions: null,
    };
    notify("item/started", {
      item: { ...item, text: "" },
      threadId,
      turnId,
      startedAtMs: Math.round(now()),
    });
    notify("item/agentMessage/delta", { threadId, turnId, itemId: id, delta: value });
    notify("item/completed", { item, threadId, turnId, completedAtMs: Math.round(now()) });
    await sleep(200);
    return item;
  };
  const used = (total) => ({
    totalTokens: total,
    inputTokens: total,
    cachedInputTokens: 0,
    cacheWriteInputTokens: 0,
    outputTokens: 0,
    reasoningOutputTokens: 0,
  });
  await say(
    "I read the parser and changed its first half. The tests for the second half come next.",
    "commentary",
  );
  const tokens = threads.get(threadId).tokens;
  notify("thread/tokenUsage/updated", {
    threadId,
    turnId,
    tokenUsage: { total: used(tokens), last: used(tokens), modelContextWindow: 258_400 },
  });
  if (account.runsOut) {
    // Long enough that the chat is open on screen when the limit comes, and at a random moment of
    // the five seconds between two looks of an app's timers.
    await sleep(6_000 + Math.random() * 5_000);
    NodeFS.writeFileSync(accountFile, JSON.stringify({ ...account, used: 100 }));
    notify("account/rateLimits/updated", { rateLimits: limits() });
    const error = {
      message: "You've hit your usage limit.",
      codexErrorInfo: "usageLimitExceeded",
      additionalDetails: null,
    };
    notify("error", { error, willRetry: false, threadId, turnId });
    log({ event: "limit", sessionId: threadId });
    notify("turn/completed", { threadId, turn: turn("failed", [], error) });
  } else {
    const item = await say("The parser is done and its tests pass.", "final_answer");
    notify("turn/completed", { threadId, turn: turn("completed", [item]) });
    log({ event: "end", sessionId: threadId });
  }
  notify("thread/status/changed", { threadId, status: { type: "idle" } });
}

function handle(method, params = {}) {
  switch (method) {
    case "initialize":
      return {
        userAgent: "stand-in/0.156.1",
        codexHome: home,
        platformFamily: "unix",
        platformOs: "linux",
      };
    case "account/read":
      return {
        account: { type: "chatgpt", email: account.email, planType: "pro" },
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
            displayName: "GPT-6 Luna",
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
      threads.set(id, { cwd: params.cwd, injected: "", tokens: account.tokens ?? 21_000 });
      return opened(id, params.cwd ?? process.cwd());
    }
    case "thread/read":
      return { thread: threadOf(params.threadId, process.cwd()) };
    case "thread/inject_items": {
      const thread = threads.get(params.threadId);
      if (thread) thread.injected += JSON.stringify(params.items);
      return {};
    }
    case "turn/start": {
      const id = NodeCrypto.randomUUID();
      setImmediate(() => void play(params.threadId, id, params.input));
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
    case "thread/name/set":
    case "thread/archive":
    case "thread/settings/update":
    case "turn/interrupt":
    case "config/mcpServer/reload":
      return {};
    default:
      return undefined;
  }
}

NodeReadline.createInterface({ input: process.stdin }).on("line", (line) => {
  if (line.trim() === "") return;
  const { id, method, params } = JSON.parse(line);
  if (id === undefined || method === undefined) return;
  const result = handle(method, params);
  if (result === undefined) {
    log({ event: "unknown", text: method });
    send({ id, error: { code: -32601, message: `Unhandled request: ${method}` } });
  } else send({ id, result });
});
