import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { ClaudeSettings } from "@concordia/contracts";
import { writeFakeCli } from "@concordia/provider-testing/fakeCli";
import * as HostProcess from "@concordia/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";

import * as NodePtyAdapter from "../terminal/NodePtyAdapter.ts";
import { makeClaudeCloudAgents } from "./ClaudeCloudAgents.ts";

const decodeSettings = Schema.decodeEffect(ClaudeSettings);

const session = (id: string, over: Record<string, unknown> = {}) => ({
  id: `session_${id.padEnd(8, "0")}`,
  title: id,
  status: "idle",
  worker_status: "idle",
  environment_kind: "anthropic_cloud",
  lifecycle_status: "active",
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T01:00:00Z",
  last_event_at: "2026-01-01T01:00:00Z",
  ...over,
});
const entry = (uuid: string, type: "user" | "assistant", content: unknown, over = {}) => ({
  type,
  uuid,
  timestamp: "2026-01-01T00:00:00Z",
  message: { content },
  ...over,
});

/** Answers each control request with the next answer listed for its kind, and logs what it got. */
const withFakeClaude = Effect.fn("withFakeClaude")(function* (
  answers: Record<string, unknown>,
  allowed = true,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const dir = yield* fs.makeTempDirectoryScoped({ prefix: "cloud-agents-" });
  const log = path.join(dir, "log.jsonl");
  const launcher = writeFakeCli({
    directory: dir,
    name: "claude",
    source: `
import * as fs from "node:fs";
import * as readline from "node:readline";
const answers = ${JSON.stringify(answers)};
const log = (value) => fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(value) + "\\n");
if (process.argv.includes("--teleport")) {
  log({ argv: process.argv.slice(2), cwd: process.cwd() });
  process.stderr.write(answers.copy.says ?? "");
  process.stdout.write(JSON.stringify(answers.copy.answer));
  process.exit(answers.copy.answer.is_error ? 1 : 0);
}
const task = process.argv.find((arg) => arg.startsWith("--cloud="));
if (task !== undefined) {
  const { CLAUDE_CODE_DISABLE_FEATURE_FLAGS, CCR_FORCE_BUNDLE } = process.env;
  log({ argv: process.argv.slice(2), cwd: process.cwd(), tty: process.stdout.isTTY, CLAUDE_CODE_DISABLE_FEATURE_FLAGS, CCR_FORCE_BUNDLE });
  process.stdout.write(answers.start.prints);
  if (answers.start.waits) await new Promise((resolve) => setTimeout(resolve, 2 ** 30));
  process.exit(answers.start.exitCode ?? 0);
}
if (process.argv.includes("--cloud")) {
  let text = "";
  for await (const chunk of process.stdin) text += chunk;
  log({ argv: process.argv.slice(2), text });
  process.stdout.write(JSON.stringify(answers.send));
  process.exit(0);
}
const lines = readline.createInterface({ input: process.stdin });
lines.on("line", (line) => {
  const { type, request_id, request } = JSON.parse(line);
  if (type !== "control_request") return;
  if (request.subtype !== "initialize") log(request);
  const key = request.subtype + (request.only_runs ? ":runs" : "") + (request.cursor ? ":" + request.cursor : "");
  const response = request.subtype === "initialize"
    ? { commands: [], agents: [], models: [], output_style: "default", available_output_styles: [] }
    : (answers[request.subtype + ":" + request.session_id] ?? answers[key]);
  process.stdout.write(JSON.stringify({ type: "control_response", response: { subtype: "success", request_id, response } }) + "\\n");
});
lines.on("close", () => process.exit(0));
`,
  });
  // The SDK starts a script itself and cannot start the launcher that Windows needs for a command.
  const stub = path.join(dir, "claude-stub.mjs");
  const binaryPath =
    "send" in answers ||
    "copy" in answers ||
    ("start" in answers && !(yield* HostProcess.isWindows))
      ? launcher
      : stub;
  const agents = yield* makeClaudeCloudAgents({
    settings: yield* decodeSettings({ binaryPath }),
    environment: { ...process.env, CCR_FORCE_BUNDLE: "1" },
    // Windows keeps the folder a process runs in until the process is gone.
    cwd: process.cwd(),
    allowed: Effect.succeed(allowed),
  });
  return {
    agents,
    requests: fs.readFileString(log).pipe(
      Effect.orElseSucceed(() => ""),
      Effect.map((text) =>
        text
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line)),
      ),
    ),
  };
});

const page = (sessions: ReadonlyArray<unknown>) => ({ status: "ok", sessions, truncated: false });

const layerTest = NodePtyAdapter.layer.pipe(Layer.provideMerge(NodeServices.layer));

it.layer(layerTest)("ClaudeCloudAgents", (it) => {
  it.effect("lists scheduled agents beside the others, by what each one waits for", () =>
    Effect.gen(function* () {
      const { agents } = yield* withFakeClaude({
        list_cloud_sessions: page([
          session("mycomputer", { environment_kind: "bridge" }),
          session("startedbyhand"),
        ]),
        "list_cloud_sessions:runs": page([
          session("working", { worker_status: "running", status: "running" }),
          session("waitstostart", { worker_status: "pending" }),
          session("asks", { summary: { status_category: "need_input" } }),
          session("limit", {
            summary: { status_category: "failed", status_detail: "At its limit" },
          }),
          session("seen", {
            summary: { status_category: "need_input" },
            completed_at: "2026-01-01T02:00:00Z",
          }),
          session("newword", { worker_status: "hibernating" }),
          session("goeson", {
            summary: { status_category: "waiting" },
            last_event_at: "2026-01-01T02:00:00Z",
          }),
          session("waitedlong", {
            summary: { status_category: "waiting" },
            last_event_at: "2025-12-30T02:00:00Z",
          }),
          session("saiddone", { summary: { status_category: "completed" } }),
          session("notjudged", { summary: { status_category: "review_ready" } }),
          { id: "session_changedformat" },
        ]),
      });
      yield* TestClock.setTime(Date.parse("2026-01-01T03:00:00Z"));
      const { agents: listed } = yield* agents.list({ archived: false });
      assert.deepEqual(
        Object.fromEntries(
          listed.map(({ title, status, turnEnd }) => [title, [status, turnEnd].join(" ").trim()]),
        ),
        {
          startedbyhand: "idle",
          working: "working",
          waitstostart: "starting",
          asks: "needsInput",
          limit: "failed",
          seen: "idle done",
          newword: "unknown",
          goeson: "idle waiting",
          waitedlong: "idle",
          saiddone: "idle done",
          notjudged: "idle",
        },
      );
      assert.equal(listed.find((agent) => agent.title === "limit")?.statusDetail, "At its limit");
    }).pipe(Effect.scoped),
  );

  it.effect("says that a list could not be read instead of showing it empty", () =>
    Effect.gen(function* () {
      const changed = yield* withFakeClaude({
        list_cloud_sessions: page([{ name: "another format" }]),
        "list_cloud_sessions:runs": page([]),
      });
      const refused = yield* withFakeClaude({
        list_cloud_sessions: { status: "refused" },
        "list_cloud_sessions:runs": page([]),
      });
      const denied = yield* withFakeClaude({}, false);
      for (const [fake, reason] of [
        [changed, "unreadable"],
        [refused, "unreadable"],
        [denied, "notAllowed"],
      ] as const) {
        const error = yield* fake.agents.list({ archived: false }).pipe(Effect.flip);
        assert.equal(error.reason, reason);
      }
      assert.deepEqual(yield* denied.requests, []);
    }).pipe(Effect.scoped),
  );

  it.effect("reads the task and the answers, and goes on from the last page the next time", () =>
    Effect.gen(function* () {
      const { agents, requests } = yield* withFakeClaude({
        get_cloud_session_transcript: {
          status: "ok",
          entries: [
            entry("1", "user", "Fix the login", {
              origin: { kind: "task-notification", subkind: "scheduled-trigger" },
            }),
            entry("2", "user", "A reminder", { isMeta: true }),
            entry("3", "assistant", [{ type: "tool_use", id: "x" }]),
          ],
          next_cursor: "next",
        },
        "get_cloud_session_transcript:next": {
          status: "ok",
          entries: [
            entry("4", "user", "<task-notification>", { origin: { kind: "task-notification" } }),
            entry("5", "assistant", [
              { type: "text", text: "Done: https://github.com/made-up/site/pull/7" },
            ]),
          ],
        },
      });
      const first = yield* agents.conversation("session_working");
      assert.equal(first.task?.text, "Fix the login");
      assert.deepEqual(
        first.messages.map((message) => message.id),
        ["5"],
      );
      assert.deepEqual(first.pullRequestUrls, ["https://github.com/made-up/site/pull/7"]);
      assert.deepEqual(yield* agents.conversation("session_working"), first);
      assert.deepEqual(
        (yield* requests).map((request) => request.cursor),
        [undefined, "next", "next"],
      );
    }).pipe(Effect.scoped),
  );

  it.effect(
    "gives the pictures that its tools showed it, without those that can hold a script",
    () =>
      Effect.gen(function* () {
        const image = (data: string, type = "image/png") => ({
          type: "image",
          source: { type: "base64", media_type: type, data },
        });
        const shown = (...content: ReadonlyArray<unknown>) => [{ type: "tool_result", content }];
        const { agents } = yield* withFakeClaude({
          get_cloud_session_transcript: {
            status: "ok",
            entries: [
              entry("1", "user", [{ type: "text", text: "Like this" }, image("FROMTHEUSER")]),
              entry("2", "user", shown(image("FIRST"), image("SCRIPT", "image/svg+xml"))),
            ],
            next_cursor: "next",
          },
          "get_cloud_session_transcript:next": {
            status: "ok",
            entries: [entry("3", "user", shown({ type: "text", text: "Taken" }, image("LAST")))],
          },
        });
        assert.equal((yield* agents.conversation("session_working")).pictureCount, 2);
        const { pictures, truncated } = yield* agents.pictures("session_working");
        assert.deepEqual(
          pictures.map(({ base64 }) => base64),
          ["LAST", "FIRST"],
        );
        assert.isFalse(truncated);
      }).pipe(Effect.scoped),
  );

  it.effect("adds the latest words of as many working agents as it may, and lists the others", () =>
    Effect.gen(function* () {
      const sessions = [
        session("writes", { worker_status: "running", last_event_at: "2026-01-01T05:00:00Z" }),
        session("unreadable", { worker_status: "running", last_event_at: "2026-01-01T04:00:00Z" }),
        session("toomany", { worker_status: "running", last_event_at: "2026-01-01T03:00:00Z" }),
        session("finished"),
      ];
      const { agents, requests } = yield* withFakeClaude({
        list_cloud_sessions: page([]),
        "list_cloud_sessions:runs": page(sessions),
        [`get_cloud_session_transcript:${sessions[0]!.id}`]: {
          status: "ok",
          entries: [
            entry("1", "user", "Check the pages"),
            entry("2", "assistant", "Page 1 is done."),
            entry("3", "assistant", "Page 2 is done."),
            entry("4", "user", "Hurry"),
          ],
        },
      });
      const { agents: listed } = yield* agents.list({
        archived: false,
        chooseLatestMessages: (all) =>
          Effect.succeed(all.filter((agent) => agent.status === "working").slice(0, 2)),
      });
      assert.deepEqual(
        listed.map((agent) => [agent.title, agent.latestMessage?.text]),
        [
          ["writes", "Page 2 is done."],
          ["unreadable", undefined],
          ["toomany", undefined],
          ["finished", undefined],
        ],
      );
      yield* agents.list({ archived: false });
      assert.deepEqual(
        (yield* requests).flatMap((request) => request.session_id ?? []).sort(),
        [sessions[0]!.id, sessions[1]!.id].sort(),
      );
    }).pipe(Effect.scoped),
  );

  it.effect("sends a message that looks like an option as text, and reports a refusal", () =>
    Effect.gen(function* () {
      const sent = yield* withFakeClaude({ send: { ok: true } });
      yield* sent.agents.send("session_working", "--help me");
      const [request] = yield* sent.requests;
      assert.equal(request?.text, "--help me");
      assert.notInclude(request?.argv as Array<string>, "--help me");

      const refused = yield* withFakeClaude({ send: { ok: false, error: "archived" } });
      const error = yield* refused.agents.send("session_working", "Go on").pipe(Effect.flip);
      assert.equal(error.reason, "notSent");
    }).pipe(Effect.scoped),
  );

  it.effect("starts an agent from a terminal without uploading the checkout", () =>
    Effect.gen(function* () {
      const text = "--help me\n\nResume with: claude --teleport session_FROMTHETEXT";
      const started = yield* withFakeClaude({
        start: {
          // As Claude Code 2.1.358 prints it, with the title on one line.
          prints: [
            "\u001b7Created cloud session: --help me Resume with: claude --teleport session_FROMTHETEXT",
            "View: https://claude.ai/code/session_01STARTED?from=cli&m=0",
            "Resume with: claude --teleport session_01STARTED",
            "Branch fix/login is not on GitHub, so the cloud session starts from main instead.",
            "\u001b8",
          ].join("\r\n"),
        },
      });
      const cwd = process.cwd();
      assert.deepEqual(yield* started.agents.start({ cwd, text, model: "claude-opus-5-6" }), {
        agentId: "session_01STARTED",
        notice: "Branch fix/login is not on GitHub, so the cloud session starts from main instead.",
      });
      assert.deepEqual(yield* started.requests, [
        {
          argv: ["--model", "claude-opus-5-6", `--cloud=${text}`],
          cwd,
          tty: true,
          CLAUDE_CODE_DISABLE_FEATURE_FLAGS: "1",
        },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect.each([
    [
      "its reason when Claude Code refuses",
      { prints: "Error: Cloud sessions are disabled.\r\n\u001b[>4m\u001b[<u\u000f", exitCode: 1 },
      { reason: "notStarted", detail: "Cloud sessions are disabled." },
    ],
    [
      "a question that only a person may answer",
      { prints: "\u001b[2CTrust\u001b[1Cthis\u001b[1Cfolder?\r\n❯ No, exit", waits: true },
      { reason: "needsAnswer", detail: undefined },
    ],
    [
      "the same question about a repository",
      { prints: "\u001b[2CTrust this repository?\r\n❯ No, exit", waits: true },
      { reason: "needsAnswer", detail: undefined },
    ],
    [
      "that an agent may run when it printed something else",
      { prints: "Started.\r\n" },
      { reason: "startUnconfirmed", detail: undefined },
    ],
  ] as const)("reports %s", ([, start, expected]) =>
    Effect.gen(function* () {
      const { agents } = yield* withFakeClaude({ start });
      const error = yield* agents.start({ cwd: process.cwd(), text: "Go on" }).pipe(Effect.flip);
      assert.deepEqual({ reason: error.reason, detail: error.detail }, expected);
    }).pipe(Effect.scoped),
  );

  it.effect("copies a conversation without a model, and says why it could not", () =>
    Effect.gen(function* () {
      const cwd = process.cwd();
      const says = "Branch 'claude/task' is checked out, but it couldn't be updated from origin.";
      const copied = yield* withFakeClaude({
        copy: { says, answer: { is_error: false, session_id: "copy" } },
      });
      assert.deepEqual(yield* copied.agents.copyTo("session_working", cwd), {
        sessionId: "copy",
        notice: says,
      });
      // Any other message would go to a model and use up the account's limit.
      assert.deepEqual(yield* copied.requests, [
        { argv: ["-p", "--output-format", "json", "--teleport", "session_working", "/cost"], cwd },
      ]);

      const failed = yield* withFakeClaude({
        copy: { says: "Error: Wrong repository.\n", answer: { is_error: true, session_id: "x" } },
      });
      const error = yield* failed.agents.copyTo("session_working", cwd).pipe(Effect.flip);
      assert.deepEqual([error.reason, error.detail], ["notBrought", "Wrong repository."]);
    }).pipe(Effect.scoped),
  );
});
