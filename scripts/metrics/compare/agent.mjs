#!/usr/bin/env node
// The scripted agent both apps talk to: ACP over stdio, no model. What it does follows from the
// `bench:` word in the message, so a run asks for the same work on both sides. Messages and turn
// ends are logged with wall-clock milliseconds, the clock the page and the harness read too.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";

const logFile = process.argv[2];
const now = () => performance.timeOrigin + performance.now();
const log = (entry) => {
  if (logFile)
    NodeFS.appendFileSync(logFile, `${JSON.stringify({ pid: process.pid, ...entry })}\n`);
};
const send = (message) =>
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const MODEL = "scripted";
const sessions = new Map();
const answers = new Map();
let nextRequest = 1;

const PARAGRAPH =
  "The helper now reads its input once and returns early when the list is empty, so callers no longer guard against it. ";

const SUBJECTS = [
  "Read dates in both formats",
  "Skip empty rows",
  "Keep the column order",
  "Name the broken line in errors",
  "Write large files in parts",
  "Cover the export with tests",
];

function toolCall(update, index, output, command = `rg helper${index} src`) {
  const toolCallId = NodeCrypto.randomUUID();
  const path = `src/module${index % 40}.ts`;
  const read = index % 2 === 0;
  update({
    sessionUpdate: "tool_call",
    toolCallId,
    title: read ? `Read ${path}` : command,
    kind: read ? "read" : "execute",
    status: "in_progress",
    rawInput: read ? { path } : { command },
  });
  update({
    sessionUpdate: "tool_call_update",
    toolCallId,
    status: "completed",
    content: [{ type: "content", content: { type: "text", text: output } }],
  });
}

async function play(sessionId, command) {
  const session = sessions.get(sessionId);
  const update = (value) =>
    send({ method: "session/update", params: { sessionId, update: value } });
  const say = (value) =>
    update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: value } });
  const [, verb, count = "0"] = command;
  if (verb === "seed") {
    // Nine tool calls and a paragraph, twice, are the 20 rows of a turn with the message itself.
    for (let part = 0; part < 2; part++) {
      for (let index = 0; index < 9; index++) {
        toolCall(
          update,
          Number(count) * 18 + part * 9 + index,
          "export const value = 1;\n".repeat(6),
        );
      }
      say(
        `\n\n### Part ${part + 1} of turn ${count}\n\n${PARAGRAPH.repeat(3)}\n\n- \`src/module${part}.ts\` changed\n- its test passes\n`,
      );
    }
    return;
  }
  if (verb === "stream") {
    const until = now() + Number(count) * 1_000;
    for (let index = 0; now() < until && !session.cancelled; index++) {
      say(
        index % 60 === 59
          ? "\n\n"
          : `${PARAGRAPH.split(" ")
              .slice(index % 20, (index % 20) + 3)
              .join(" ")} `,
      );
      await sleep(30);
    }
    return;
  }
  if (verb === "ask") {
    const id = `ask-${nextRequest++}`;
    const answer = new Promise((resolve) => answers.set(id, resolve));
    send({
      id,
      method: "session/request_permission",
      params: {
        sessionId,
        toolCall: {
          toolCallId: NodeCrypto.randomUUID(),
          title: "Run the tests",
          kind: "execute",
          status: "pending",
          rawInput: { command: "npm test" },
        },
        options: [
          { optionId: "allow", name: "Allow", kind: "allow_once" },
          { optionId: "reject", name: "Reject", kind: "reject_once" },
        ],
      },
    });
    log({ event: "asked", at: now(), sessionId, text: command[0] });
    await answer;
    log({ event: "answered", at: now(), sessionId, text: command[0] });
    say("The tests pass.");
    return;
  }
  if (verb === "question") {
    const id = `ask-${nextRequest++}`;
    const answer = new Promise((resolve) => answers.set(id, resolve));
    send({
      id,
      method: "elicitation/create",
      params: {
        sessionId,
        mode: "form",
        message: "Which date format should the export use?",
        requestedSchema: {
          type: "object",
          title: "Date format",
          properties: {
            format: {
              type: "string",
              title: "Format",
              description: "Which date format should the export use?",
              enum: ["ISO dates", "Local dates"],
            },
          },
          required: ["format"],
        },
      },
    });
    log({ event: "asked", at: now(), sessionId, text: command[0] });
    await answer;
    log({ event: "answered", at: now(), sessionId, text: command[0] });
    say("The export uses that format now.");
    return;
  }
  if (verb === "commit") {
    const subject = SUBJECTS[Number(count) % SUBJECTS.length];
    const file = NodePath.join(session.cwd, "src", `module${count}.ts`);
    NodeFS.writeFileSync(file, `export const stamp = "${now()}";\n`);
    const git = (...args) =>
      NodeChildProcess.execFileSync(
        "git",
        ["-c", "user.name=bench", "-c", "user.email=bench@example.invalid", ...args],
        { cwd: session.cwd },
      ).toString();
    git("add", ".");
    toolCall(
      update,
      Number(count) * 2 + 1,
      git("commit", "-m", subject),
      `git commit -m "${subject}"`,
    );
    say(
      `${subject}.\n\n${PARAGRAPH.repeat(3)}\n\n- \`src/module${count}.ts\` changed\n- its test passes\n`,
    );
    return;
  }
  // `edit`: one changed file and a short answer, the everyday turn. A folder of repositories
  // holds repo-00, the only one the agent touches.
  const nested = NodePath.join(session.cwd, "repo-00");
  const root = NodeFS.existsSync(nested) ? nested : session.cwd;
  toolCall(update, 1, "src/module1.ts:3: helper1\n");
  await sleep(150);
  NodeFS.writeFileSync(
    NodePath.join(root, "src", "module1.ts"),
    `export const stamp = "${now()}";\n`,
  );
  toolCall(update, 2, "ok\n");
  await sleep(150);
  say(`Changed \`src/module1.ts\`. ${PARAGRAPH}`);
  await sleep(100);
}

async function handle({ method, params = {} }) {
  switch (method) {
    case "initialize":
      return {
        protocolVersion: 1,
        agentCapabilities: { loadSession: true, promptCapabilities: { embeddedContext: true } },
        authMethods: [],
        agentInfo: { name: "scripted-agent", version: "1" },
      };
    case "session/new":
    case "session/load":
    case "session/resume": {
      const sessionId =
        method === "session/new" ? NodeCrypto.randomUUID() : String(params.sessionId);
      sessions.set(sessionId, { cwd: params.cwd ?? process.cwd(), cancelled: false });
      return {
        ...(method === "session/new" ? { sessionId } : {}),
        models: { currentModelId: MODEL, availableModels: [{ modelId: MODEL, name: "Scripted" }] },
      };
    }
    case "session/prompt": {
      const sessionId = String(params.sessionId);
      const at = now();
      const text = (params.prompt ?? []).map((part) => part.text ?? "").join("\n");
      // The apps may put context around the message, and earlier messages into the context.
      const command = [
        ...text.matchAll(/bench:(seed|stream|edit|ask|question|commit)(?: (\d+))?/g),
      ].at(-1) ?? ["", "edit"];
      log({ event: "prompt", at, sessionId, text: command[0], length: text.length });
      sessions.get(sessionId).cancelled = false;
      await play(sessionId, command);
      return { stopReason: sessions.get(sessionId).cancelled ? "cancelled" : "end_turn" };
    }
    case "session/set_model":
    case "session/set_mode":
    case "session/close":
    case "authenticate":
      return {};
    default:
      throw Object.assign(new Error(`Method not found: ${method}`), { code: -32601 });
  }
}

NodeReadline.createInterface({ input: process.stdin }).on("line", (line) => {
  if (line.trim() === "") return;
  const message = JSON.parse(line);
  if (message.method === undefined) {
    answers.get(String(message.id))?.(message.result);
    return;
  }
  if (message.id === undefined) {
    const session = sessions.get(String(message.params?.sessionId));
    if (message.method === "session/cancel" && session) session.cancelled = true;
    return;
  }
  handle(message).then(
    (result) => {
      send({ id: message.id, result });
      if (message.method === "session/prompt") {
        log({ event: "end", at: now(), sessionId: message.params.sessionId });
      }
    },
    (error) =>
      send({ id: message.id, error: { code: error.code ?? -32603, message: error.message } }),
  );
});
