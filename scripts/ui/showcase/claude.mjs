// A stand-in for Claude Code in the `showcase` state: it speaks the stream-json protocol of the
// Agent SDK, plays the chats in chats.json and knows its cloud agents. No model, no network.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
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
  useUp,
  writeEdit,
} from "./agent.mjs";

const VERSION = "2.1.358";
const WINDOW = 1_000_000;
if (process.argv.includes("--version")) {
  process.stdout.write(`${VERSION} (Claude Code)\n`);
  process.exit(0);
}
const flag = (name) =>
  process.argv.find((arg) => arg.startsWith(`${name}=`))?.slice(name.length + 1);

const sessionId = flag("--session-id") ?? flag("--resume") ?? NodeCrypto.randomUUID();
let model = flag("--model") ?? "claude-opus-5-6";
let concordia;
let tokens = 24_000;
const waiting = new Map();

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const emit = (message) =>
  send({ ...message, uuid: NodeCrypto.randomUUID(), session_id: sessionId });
const usage = () => ({
  input_tokens: tokens,
  output_tokens: 900,
  cache_creation_input_tokens: 0,
  cache_read_input_tokens: 0,
});
const assistant = (content) =>
  emit({
    type: "assistant",
    message: {
      id: `msg_${NodeCrypto.randomUUID()}`,
      type: "message",
      role: "assistant",
      model,
      content: [content],
      stop_reason: null,
      stop_sequence: null,
      usage: usage(),
    },
    parent_tool_use_id: null,
  });
const useTool = (name, input) => {
  const id = `toolu_${NodeCrypto.randomUUID()}`;
  assistant({ type: "tool_use", id, name, input });
  return id;
};
const toolResult = (id, content, structured) =>
  emit({
    type: "user",
    message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content }] },
    parent_tool_use_id: null,
    ...(structured === undefined ? {} : { tool_use_result: structured }),
  });
/** Never answered by a stand-in: the chat stays as it is until the user acts. */
const ask = (request) =>
  new Promise((resolve) => {
    const id = NodeCrypto.randomUUID();
    waiting.set(id, resolve);
    send({ type: "control_request", request_id: id, request });
  });

async function playAll(steps = []) {
  for (const step of steps) {
    await sleep(STEP_MS);
    await play(step);
  }
}

/** Resolves with true when the account's limit ended the turn. */
async function play(step) {
  const cwd = process.cwd();
  if (step.pause !== undefined) await sleep(step.pause * 1_000);
  if (step.say !== undefined) assistant({ type: "text", text: step.say });
  if (step.context !== undefined) tokens = Math.round(step.context * WINDOW);
  if (step.run !== undefined) {
    const { title, command, output } = step.run;
    const id = useTool("Bash", { command, description: title });
    if (output === undefined) await new Promise(() => {});
    toolResult(id, output, { stdout: output, stderr: "", interrupted: false });
  }
  if (step.approve !== undefined) {
    const { title, command, output } = step.approve;
    const input = { command, description: title };
    const id = useTool("Bash", input);
    const answer = await ask({
      subtype: "can_use_tool",
      tool_name: "Bash",
      input,
      tool_use_id: id,
    });
    toolResult(id, answer?.behavior === "allow" ? output : "Not allowed.");
  }
  if (step.edit !== undefined) {
    const file = NodePath.join(cwd, step.edit.path);
    const id = useTool("Write", { file_path: file, content: step.edit.text });
    writeEdit(cwd, step.edit);
    toolResult(id, `File written: ${file}`);
  }
  if (step.cloud !== undefined) {
    const id = useTool("RemoteTrigger", { action: "create" });
    toolResult(id, JSON.stringify({ status: 200, trigger: { id: step.cloud } }));
  }
  for (const [name, input] of [
    ["show_beside_chat", step.show && showInput(cwd, step.show)],
    ["send_to_user", step.send],
    ...(step.flags ?? []).map((input) => ["flag_attention", input]),
    ["ask_question", step.native ? undefined : step.ask],
  ]) {
    if (input === undefined) continue;
    const id = useTool(`mcp__concordia__${name}`, input);
    // The app has to know the call and the words before it when the tool answers.
    await sleep(500);
    const { content, structuredContent } = await callTool(concordia, name, input);
    toolResult(id, content, structuredContent);
    if (structuredContent?.status === "clarification") {
      await playAll(step.clarified);
      const { requestId: afterClarification } = structuredContent;
      if (step.asksAgain) await play({ ...step, ask: { ...input, afterClarification } });
    }
  }
  if (step.native) {
    const id = useTool("AskUserQuestion", step.ask);
    const answer = await ask({
      subtype: "can_use_tool",
      tool_name: "AskUserQuestion",
      input: step.ask,
      tool_use_id: id,
    });
    toolResult(id, answer?.message ?? JSON.stringify(answer?.updatedInput?.answers));
    if (answer?.behavior === "deny") {
      await playAll(step.clarified);
      if (step.asksAgain) await play(step);
    }
  }
  if (step.limit !== true) return false;
  useUp();
  const resetsAt = Math.floor(inHours(account().resetsInHours) / 1_000);
  emit({
    type: "rate_limit_event",
    rate_limit_info: {
      status: "rejected",
      rateLimitType: "five_hour",
      utilization: 1,
      resetsAt,
      overageStatus: "rejected",
    },
  });
  return true;
}

let turns = Promise.resolve();
async function answer(message) {
  const { content } = message.message;
  const prompt =
    typeof content === "string" ? content : content.map((part) => part.text ?? "").join("\n");
  emit({
    type: "system",
    subtype: "init",
    cwd: process.cwd(),
    model,
    tools: [],
    mcp_servers: [],
    permissionMode: "default",
    slash_commands: [],
    apiKeySource: "none",
    claude_code_version: VERSION,
  });
  let limited = false;
  let said = "";
  for (const step of stepsFor(prompt)) {
    await sleep(STEP_MS);
    if (step.fail !== undefined) {
      emit({
        type: "result",
        subtype: "error_during_execution",
        is_error: true,
        errors: [step.fail],
        duration_ms: 1,
        duration_api_ms: 1,
        num_turns: 1,
        stop_reason: null,
        total_cost_usd: 0,
        usage: usage(),
        modelUsage: {},
        permission_denials: [],
        user_message_uuid: message.uuid,
      });
      return;
    }
    said = step.say ?? said;
    limited = await play(step);
    if (limited) break;
  }
  emit({
    type: "result",
    subtype: "success",
    is_error: limited,
    ...(limited ? { api_error_status: 429 } : {}),
    result: limited ? "You've hit your session limit" : said,
    terminal_reason: limited ? "api_error" : "completed",
    duration_ms: 1,
    duration_api_ms: 1,
    num_turns: 1,
    stop_reason: "end_turn",
    total_cost_usd: 0,
    usage: usage(),
    modelUsage: {
      [model]: {
        inputTokens: tokens,
        outputTokens: 900,
        cacheReadInputTokens: 0,
        cacheCreationInputTokens: 0,
        webSearchRequests: 0,
        costUSD: 0,
        contextWindow: WINDOW,
        maxOutputTokens: 64_000,
      },
    },
    permission_denials: [],
    user_message_uuid: message.uuid,
  });
}

const cloudFile = NodePath.join(
  process.env.SHOWCASE_HOME,
  `${process.env.SHOWCASE_ACCOUNT}.cloud.json`,
);
const cloud = () => JSON.parse(NodeFS.readFileSync(cloudFile, "utf8"));

function control(request) {
  const own = account();
  const iso = (hours) => new Date(inHours(hours)).toISOString();
  switch (request.subtype) {
    case "initialize":
      return {
        commands: [],
        agents: [],
        models: [],
        output_style: "default",
        available_output_styles: [],
        account: { email: own.email, subscriptionType: "max", tokenSource: "claude.ai" },
      };
    case "set_model":
      model = request.model ?? model;
      return {};
    case "mcp_set_servers":
      concordia = request.servers.concordia ?? concordia;
      return { added: Object.keys(request.servers), removed: [], errors: {} };
    case "mcp_status":
      return { mcpServers: [] };
    case "get_usage":
      return {
        subscription_type: "max",
        rate_limits_available: true,
        rate_limits: {
          five_hour: { utilization: own.session, resets_at: iso(own.resetsInHours) },
          seven_day: { utilization: own.week, resets_at: iso(own.weekResetsInHours) },
          extra_usage: {
            is_enabled: false,
            monthly_limit: null,
            used_credits: null,
            utilization: null,
          },
        },
      };
    case "get_context_usage":
      return {
        categories: [],
        totalTokens: tokens,
        maxTokens: WINDOW,
        rawMaxTokens: WINDOW,
        percentage: Math.round((tokens / WINDOW) * 100),
        gridRows: [],
        model,
        memoryFiles: [],
        mcpTools: [],
        agents: [],
      };
    case "list_cloud_sessions":
      return {
        status: "ok",
        truncated: false,
        sessions: request.only_runs && !request.only_archived ? cloud().sessions : [],
      };
    case "get_cloud_session_transcript":
      return { status: "ok", entries: cloud().transcripts[request.session_id] ?? [] };
    default:
      return {};
  }
}

const input = NodeReadline.createInterface({ input: process.stdin });
input.on("line", (line) => {
  if (line.trim() === "") return;
  const message = JSON.parse(line);
  if (message.type === "user") turns = turns.then(() => answer(message));
  if (message.type === "control_response") {
    waiting.get(message.response.request_id)?.(message.response.response);
  }
  if (message.type !== "control_request") return;
  send({
    type: "control_response",
    response: {
      subtype: "success",
      request_id: message.request_id,
      response: control(message.request),
    },
  });
});
input.on("close", () => process.exit(0));
