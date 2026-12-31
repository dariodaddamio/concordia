import * as NodeUtil from "node:util";

import {
  CloudAgentError,
  type ClaudeSettings,
  type CloudAgent,
  type CloudAgentConversation,
  type CloudAgentMessage,
  CloudAgentPicture,
  type CloudAgentStarted,
} from "@concordia/contracts";
import type { ProviderCloudAgents } from "@concordia/provider-core/server/driver";
import { spawnAndCollect } from "@concordia/provider-core/server/snapshotProbe";
import * as PtyAdapter from "@concordia/shared/PtyAdapter";
import { resolveSpawnCommand } from "@concordia/shared/shell";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { openClaudeProbeQuery } from "./ClaudeProvider.ts";
import { makeClaudeEnvironment } from "./Drivers/ClaudeHome.ts";

const REQUEST_TIMEOUT = "45 seconds";
const START_TIMEOUT = "90 seconds";
// Windows takes about 32,000 characters for a whole command line.
const MAX_START_CHARS = 30_000;
const MAX_START_OUTPUT_CHARS = 200_000;
const MAX_DETAIL_CHARS = 600;
const CURSOR_FORWARD = /\u001b\[(\d*)C/g;
const CURSOR_POSITION = /\u001b\[[\d;]*H/g;
// `stripVTControlCharacters` leaves the ends of private sequences behind.
const CONTROL_SEQUENCE = /\u001b\[[0-?]*[ -/]*[@-~]/g;
const CONTROL_CHARACTER = /[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f]/g;
// The list waits for them, so an agent whose transcript takes longer goes without.
const LATEST_MESSAGE_TIMEOUT = "5 seconds";
const LATEST_MESSAGE_CHARS = 1_000;
const MAX_MESSAGES = 40;
const MAX_MESSAGE_CHARS = 40_000;
// Pictures make a page heavy: small pages read a long transcript in less than half the time.
const TRANSCRIPT_PAGE_ENTRIES = 200;
const MAX_TRANSCRIPT_PAGES = 60;
const REMEMBERED_TRANSCRIPTS = 20;
const MAX_PICTURES = 12;
// All pictures of one answer together, as base64.
const MAX_PICTURE_CHARS = 12_000_000;

// Claude Code answers these to the program that started it, with its own sign-in, but documents
// none of them. So every row and field is read on its own, and one that changed is left out.
type AskClaude = (request: ClaudeCloudRequest) => Effect.Effect<unknown, CloudAgentError>;
type ClaudeCloudRequest =
  | { readonly subtype: "list_cloud_sessions"; only_runs?: true; only_archived?: true }
  | {
      readonly subtype: "get_cloud_session_transcript";
      readonly session_id: string;
      readonly limit: number;
      readonly cursor?: string;
    }
  | {
      readonly subtype: "update_cloud_session";
      readonly session_id: string;
      readonly action: "archive" | "unarchive";
    };

const optional = <S extends Schema.Top>(schema: S) => Schema.optional(Schema.NullOr(schema));
const Repository = Schema.Struct({ owner: Schema.String, name: Schema.String });
const Session = Schema.Struct({
  id: Schema.String.check(Schema.isPattern(/^session_[A-Za-z0-9]{6,120}$/)),
  title: optional(Schema.String),
  status: optional(Schema.String),
  environment_kind: optional(Schema.String),
  repository: optional(Repository),
  current_branch: optional(Schema.String),
  branch: optional(Schema.String),
  lifecycle_status: optional(Schema.String),
  worker_status: optional(Schema.String),
  trigger_id: optional(Schema.String),
  created_at: Schema.String,
  updated_at: Schema.String,
  last_event_at: optional(Schema.String),
  completed_at: optional(Schema.String),
  summary: optional(
    Schema.Struct({
      status_category: optional(Schema.String),
      status_detail: optional(Schema.String),
    }),
  ),
});
type Session = typeof Session.Type;
const decodeSession = Schema.decodeUnknownOption(Session);

const SessionPage = Schema.Struct({
  status: Schema.Literal("ok"),
  sessions: Schema.Array(Schema.Unknown),
  truncated: optional(Schema.Boolean),
  only_runs: optional(Schema.Boolean),
});
const decodeSessionPage = Schema.decodeUnknownEffect(SessionPage);

const TranscriptPage = Schema.Struct({
  status: Schema.Literal("ok"),
  entries: Schema.Array(Schema.Unknown),
  next_cursor: optional(Schema.String),
});
const decodeTranscriptPage = Schema.decodeUnknownEffect(TranscriptPage);

const TextBlock = Schema.Struct({ type: Schema.Literal("text"), text: Schema.String });
const isTextBlock = Schema.is(TextBlock);
const Entry = Schema.Struct({
  type: Schema.Literals(["user", "assistant"]),
  uuid: Schema.String,
  timestamp: Schema.String,
  isMeta: optional(Schema.Boolean),
  isSidechain: optional(Schema.Boolean),
  origin: optional(
    Schema.Struct({ kind: optional(Schema.String), subkind: optional(Schema.String) }),
  ),
  message: Schema.Struct({
    content: Schema.Union([Schema.String, Schema.Array(Schema.Unknown)]),
  }),
});
const decodeEntry = Schema.decodeUnknownOption(Entry);
const ToolResult = Schema.Struct({
  type: Schema.Literal("tool_result"),
  content: Schema.Array(Schema.Unknown),
});
const isToolResult = Schema.is(ToolResult);
const ImageBlock = Schema.Struct({
  type: Schema.Literal("image"),
  source: Schema.Struct({
    type: Schema.Literal("base64"),
    media_type: CloudAgentPicture.fields.mediaType,
    data: Schema.String,
  }),
});
const isImageBlock = Schema.is(ImageBlock);

const decodeUpdate = Schema.decodeUnknownEffect(Schema.Struct({ status: Schema.Literal("ok") }));
const decodeSent = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ ok: Schema.Boolean })),
);

const decodeCopied = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ session_id: Schema.String, is_error: Schema.Boolean })),
);

// What it waited for is gone by then: a container that rests this long has ended.
const WAITS_AT_MOST_MS = 24 * 60 * 60_000;

type CloudAgentState = Pick<CloudAgent, "status" | "turnEnd">;

function claudeCloudAgentState(session: Session, nowMs: number): CloudAgentState {
  const state = session.worker_status ?? session.status;
  if (state === "running") return { status: "working" };
  if (state === "requires_action") return { status: "needsInput" };
  if (state === "pending") return { status: "starting" };
  if (state === "failed") return { status: "failed" };
  if (state !== "idle") return { status: "unknown" };
  // A mark that the user has seen the end counts until the agent does something again.
  if (session.completed_at && session.completed_at >= (session.last_event_at ?? "")) {
    return { status: "idle", turnEnd: "done" };
  }
  switch (session.summary?.status_category) {
    case "need_input":
    case "blocked":
      return { status: "needsInput" };
    case "failed":
      return { status: "failed" };
    case "waiting": {
      const quietMs = nowMs - Date.parse(session.last_event_at ?? session.updated_at);
      return { status: "idle", ...(quietMs > WAITS_AT_MOST_MS ? {} : { turnEnd: "waiting" }) };
    }
    case "completed":
      return { status: "idle", turnEnd: "done" };
    // `review_ready` is also what Claude Code gives a turn that it could not judge.
    default:
      return { status: "idle" };
  }
}

export const claudeCloudAgentUrl = (agentId: string) => `https://claude.ai/code/${agentId}`;

function claudeCloudAgent(row: unknown, nowMs: number): CloudAgent | undefined {
  const session = Option.getOrUndefined(decodeSession(row));
  // A Remote Control session runs on a computer of the user's own.
  if (session === undefined || session.environment_kind === "bridge") return undefined;
  const branch = session.current_branch || session.branch;
  const state = claudeCloudAgentState(session, nowMs);
  const { status } = state;
  const detail = session.summary?.status_detail?.trim();
  return {
    id: session.id,
    // A schedule puts its mark in front of every title.
    title: session.title?.replace(/^⚡/u, "").trim() ?? "",
    ...state,
    ...(detail && (status === "failed" || status === "needsInput") ? { statusDetail: detail } : {}),
    ...(session.repository
      ? { repository: `${session.repository.owner}/${session.repository.name}` }
      : {}),
    ...(branch ? { branch } : {}),
    createdAt: session.created_at,
    lastActiveAt: session.last_event_at ?? session.updated_at,
    archived: session.lifecycle_status === "archived",
    url: claudeCloudAgentUrl(session.id),
    ...(session.trigger_id ? { scheduleId: session.trigger_id } : {}),
  };
}

const PULL_REQUEST_URL =
  /https:\/\/github\.com\/[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}\/pull\/\d{1,9}(?!\d)/g;

interface Transcript {
  readonly messages: ReadonlyArray<CloudAgentMessage>;
  /** The page that holds each picture. The pictures themselves would fill the memory. */
  readonly picturesAt: ReadonlyArray<string | undefined>;
}

/** What the user and the agent wrote, without tool calls, reminders and reports of commands. */
function cloudMessages(entries: ReadonlyArray<unknown>): Array<CloudAgentMessage> {
  return entries.flatMap((raw): Array<CloudAgentMessage> => {
    const entry = Option.getOrUndefined(decodeEntry(raw));
    if (entry === undefined || entry.isMeta || entry.isSidechain) return [];
    // A finished background command reports as the user; the message that a schedule sent is the task.
    if (
      entry.type === "user" &&
      entry.origin?.kind === "task-notification" &&
      entry.origin.subkind !== "scheduled-trigger"
    ) {
      return [];
    }
    const { content } = entry.message;
    const text = (
      typeof content === "string"
        ? content
        : content.flatMap((block) => (isTextBlock(block) ? [block.text] : [])).join("\n\n")
    ).trim();
    if (text === "") return [];
    return [
      {
        id: entry.uuid,
        author: entry.type === "user" ? "user" : "agent",
        text: text.length > MAX_MESSAGE_CHARS ? `${text.slice(0, MAX_MESSAGE_CHARS)}…` : text,
        at: entry.timestamp,
      },
    ];
  });
}

/** What the agent's tools showed it. A picture that the user sent is not in a tool's result. */
function cloudPictures(entries: ReadonlyArray<unknown>): Array<CloudAgentPicture> {
  return entries.flatMap((raw) => {
    const entry = Option.getOrUndefined(decodeEntry(raw));
    if (entry === undefined || entry.isSidechain || typeof entry.message.content === "string") {
      return [];
    }
    return entry.message.content
      .flatMap((block) => (isToolResult(block) ? block.content : []))
      .filter(isImageBlock)
      .map(({ source }, index) => ({
        id: `${entry.uuid}:${index}`,
        at: entry.timestamp,
        mediaType: source.media_type,
        base64: source.data,
      }));
  });
}

function cloudConversation(
  { messages, picturesAt }: Transcript,
  complete: boolean,
): CloudAgentConversation {
  const task = messages[0]?.author === "user" ? messages[0] : null;
  const after = task === null ? messages : messages.slice(1);
  const agentText = after.filter((message) => message.author === "agent");
  return {
    task,
    messages: after.slice(-MAX_MESSAGES),
    truncated: !complete || after.length > MAX_MESSAGES,
    pullRequestUrls: [
      ...new Set(agentText.flatMap((message) => message.text.match(PULL_REQUEST_URL) ?? [])),
    ].slice(-5),
    pictureCount: picturesAt.length,
  };
}

/** What `claude --cloud` wrote to its terminal, as lines of plain text. */
const terminalLines = (output: string) =>
  NodeUtil.stripVTControlCharacters(
    // A terminal draws a gap, and on Windows a new line, by moving the cursor.
    output
      .replaceAll(CURSOR_FORWARD, (_, columns: string) => " ".repeat(Number(columns || 1)))
      .replaceAll(CURSOR_POSITION, "\n")
      .replaceAll(CONTROL_SEQUENCE, ""),
  )
    .replaceAll(CONTROL_CHARACTER, "")
    .split(/[\r\n]+/)
    .map((line) => line.trim())
    .filter((line) => line !== "");

/** The last such line names a started agent. A title above it is the person's own text. */
function startedCloudAgent(lines: ReadonlyArray<string>): CloudAgentStarted | undefined {
  const agentId = lines
    .map((line) => /^Resume with: claude --teleport (session_[A-Za-z0-9]{6,120})\b/.exec(line)?.[1])
    .findLast((id) => id !== undefined);
  if (agentId === undefined) return undefined;
  const notice = lines.findLast((line) => line.startsWith("Branch "));
  return { agentId, ...(notice ? { notice: notice.slice(0, MAX_DETAIL_CHARS) } : {}) };
}

/** Claude Code's first-run screens, which only a person may answer. Its menus are drawn in pieces. */
function asksPerson(lines: ReadonlyArray<string>) {
  const text = lines.join("").replace(/\s/g, "").toLowerCase();
  return (
    !text.includes("createdcloudsession") &&
    /trustthis(?:folder|repository)|choosethetextstyle|selectloginmethod/.test(text)
  );
}

export const makeClaudeCloudAgents = Effect.fn("makeClaudeCloudAgents")(function* (input: {
  readonly settings: ClaudeSettings;
  readonly environment: NodeJS.ProcessEnv;
  readonly cwd: string;
  /** Whether the user lets Concordia use this account's sign-in. */
  readonly allowed: Effect.Effect<boolean>;
}) {
  const services = yield* Effect.context<
    | ChildProcessSpawner.ChildProcessSpawner
    | FileSystem.FileSystem
    | Path.Path
    | PtyAdapter.PtyAdapter
  >();
  const environment = yield* makeClaudeEnvironment(input.settings, input.environment);

  const requireAllowed = Effect.gen(function* () {
    if (!(yield* input.allowed)) return yield* new CloudAgentError({ reason: "notAllowed" });
  });

  const inTime = <A, R>(effect: Effect.Effect<A, CloudAgentError, R>) =>
    effect.pipe(
      Effect.timeout(REQUEST_TIMEOUT),
      Effect.catchTags({
        TimeoutError: (cause) => Effect.fail(new CloudAgentError({ reason: "unreadable", cause })),
      }),
    );

  /** One Claude process answers every request of `use`, then ends. */
  const withClaude = <A>(use: (ask: AskClaude) => Effect.Effect<A, CloudAgentError>) =>
    Effect.acquireUseRelease(
      Effect.sync(() => new AbortController()),
      (abort) =>
        openClaudeProbeQuery({
          binaryPath: input.settings.binaryPath,
          environment,
          cwd: input.cwd,
          abort,
        }).pipe(
          Effect.mapError((cause) => new CloudAgentError({ reason: "unreadable", cause })),
          Effect.flatMap((query) => {
            // `request` exists at runtime but is missing from the SDK's `Query` type.
            const raw = query as unknown as {
              readonly request: (
                request: ClaudeCloudRequest,
              ) => Promise<{ readonly response?: unknown }>;
            };
            return use((request) =>
              Effect.tryPromise({
                try: async () => {
                  await query.initializationResult();
                  return (await raw.request(request)).response;
                },
                catch: (cause) => new CloudAgentError({ reason: "unreadable", cause }),
              }),
            );
          }),
        ),
      (abort) => Effect.sync(() => abort.abort()),
    );

  // A transcript only grows, so a later read starts at its last page.
  const readUpTo = new Map<string, Transcript & { readonly cursor: string | undefined }>();
  const readPage = Effect.fn("ClaudeCloudAgents.readPage")(function* (
    ask: AskClaude,
    agentId: string,
    cursor: string | undefined,
  ) {
    return yield* ask({
      subtype: "get_cloud_session_transcript",
      session_id: agentId,
      limit: TRANSCRIPT_PAGE_ENTRIES,
      ...(cursor === undefined ? {} : { cursor }),
    }).pipe(
      Effect.flatMap(decodeTranscriptPage),
      Effect.mapError((cause) => new CloudAgentError({ reason: "unreadable", cause })),
    );
  });
  const readTranscript = Effect.fn("ClaudeCloudAgents.readTranscript")(function* (
    ask: AskClaude,
    agentId: string,
  ) {
    const before = readUpTo.get(agentId);
    let transcript: Transcript = before ?? { messages: [], picturesAt: [] };
    let cursor = before?.cursor;
    // Pages run from the oldest entry to the newest, and the newest are what is asked for.
    for (let page = 0; page < MAX_TRANSCRIPT_PAGES; page += 1) {
      const answer = yield* readPage(ask, agentId, cursor);
      const pageCursor = cursor;
      transcript = {
        messages: [...transcript.messages, ...cloudMessages(answer.entries)],
        picturesAt: [
          ...transcript.picturesAt,
          ...cloudPictures(answer.entries).map(() => pageCursor),
        ],
      };
      if (!answer.next_cursor) return { ...transcript, complete: true };
      cursor = answer.next_cursor;
      readUpTo.delete(agentId);
      readUpTo.set(agentId, { cursor, ...transcript });
      const oldest = readUpTo.keys().next();
      if (readUpTo.size > REMEMBERED_TRANSCRIPTS && !oldest.done) readUpTo.delete(oldest.value);
    }
    return { ...transcript, complete: false };
  });

  /** Nothing where the transcript cannot be read to its end in time: old words are not its latest. */
  const latestMessage = Effect.fn("ClaudeCloudAgents.latestMessage")(
    function* (ask: AskClaude, agentId: string) {
      const { messages, complete } = yield* readTranscript(ask, agentId);
      const message = messages.findLast(({ author }) => author === "agent");
      if (!complete || message === undefined) return undefined;
      return { text: message.text.slice(0, LATEST_MESSAGE_CHARS), at: message.at };
    },
    Effect.timeout(LATEST_MESSAGE_TIMEOUT),
    Effect.orElseSucceed(() => undefined),
  );

  const list = Effect.fn("ClaudeCloudAgents.list")(function* ({
    archived,
    chooseLatestMessages,
  }: Parameters<ProviderCloudAgents["list"]>[0]) {
    yield* requireAllowed;
    const scope = archived ? ({ only_archived: true } as const) : {};
    return yield* withClaude((ask) =>
      Effect.gen(function* () {
        const pages = yield* Effect.forEach(
          [
            { subtype: "list_cloud_sessions", ...scope },
            // The plain list leaves out what a schedule started.
            { subtype: "list_cloud_sessions", only_runs: true, ...scope },
          ] as const,
          (request) =>
            ask(request).pipe(
              Effect.flatMap(decodeSessionPage),
              Effect.mapError((cause) => new CloudAgentError({ reason: "unreadable", cause })),
            ),
          { concurrency: "unbounded" },
        ).pipe(inTime);
        const byId = new Map<string, CloudAgent>();
        const nowMs = yield* Clock.currentTimeMillis;
        for (const row of pages.flatMap((page) => page.sessions)) {
          const agent = claudeCloudAgent(row, nowMs);
          // An older Claude Code ignores `only_archived` and answers the plain list.
          if (agent !== undefined && agent.archived === archived) byId.set(agent.id, agent);
        }
        const rows = pages.reduce((count, page) => count + page.sessions.length, 0);
        // Rows that all stopped decoding mean that the format changed, not that nothing runs.
        if (
          rows > 0 &&
          !pages.some((page) => page.sessions.some((row) => decodeSession(row)._tag === "Some"))
        ) {
          return yield* new CloudAgentError({ reason: "unreadable" });
        }
        const agents = [...byId.values()].sort((a, b) =>
          b.lastActiveAt.localeCompare(a.lastActiveAt),
        );
        const asked = chooseLatestMessages ? yield* chooseLatestMessages(agents) : [];
        const latest = new Map(
          yield* Effect.forEach(
            asked,
            (agent) =>
              latestMessage(ask, agent.id).pipe(
                Effect.map((message) => [agent.id, message] as const),
              ),
            { concurrency: "unbounded" },
          ),
        );
        return {
          agents: agents.map((agent) => {
            const message = latest.get(agent.id);
            return message ? { ...agent, latestMessage: message } : agent;
          }),
          truncated: pages.some((page) => page.truncated === true),
        };
      }),
    );
  });

  const conversation = Effect.fn("ClaudeCloudAgents.conversation")(function* (agentId: string) {
    yield* requireAllowed;
    const { complete, ...transcript } = yield* withClaude((ask) =>
      readTranscript(ask, agentId),
    ).pipe(inTime);
    return cloudConversation(transcript, complete);
  });

  const pictures = Effect.fn("ClaudeCloudAgents.pictures")(function* (agentId: string) {
    yield* requireAllowed;
    const { count, found } = yield* withClaude((ask) =>
      Effect.gen(function* () {
        const { picturesAt } = yield* readTranscript(ask, agentId);
        const pages = yield* Effect.forEach(
          new Set(picturesAt.slice(-MAX_PICTURES)),
          (cursor) => readPage(ask, agentId, cursor),
          { concurrency: 4 },
        );
        return {
          count: picturesAt.length,
          found: pages.flatMap((page) => cloudPictures(page.entries)),
        };
      }),
    ).pipe(inTime);
    let left = MAX_PICTURE_CHARS;
    const newest = found
      .toReversed()
      .slice(0, MAX_PICTURES)
      .filter(({ base64 }) => {
        if (base64.length > left) return false;
        left -= base64.length;
        return true;
      });
    return { pictures: newest, truncated: newest.length < count };
  });

  // Claude Code starts a cloud agent only from a terminal: with `-p` it refuses a new task.
  const start = Effect.fn("ClaudeCloudAgents.start")(function* ({
    cwd,
    text,
    model,
  }: Parameters<ProviderCloudAgents["start"]>[0]) {
    yield* requireAllowed;
    if (text.length > MAX_START_CHARS) return yield* new CloudAgentError({ reason: "textTooLong" });
    const env: NodeJS.ProcessEnv = {
      ...environment,
      // Without its feature flags, Claude Code cannot upload the checkout, which would send files
      // that are not on GitHub. The second name is for versions before 2.1.319.
      CLAUDE_CODE_DISABLE_FEATURE_FLAGS: "1",
      DISABLE_GROWTHBOOK: "1",
    };
    delete env.CCR_FORCE_BUNDLE;
    const command = yield* resolveSpawnCommand(
      input.settings.binaryPath,
      // One argument, so that no message can be read as an option.
      [...(model === undefined ? [] : ["--model", model]), `--cloud=${text}`],
      { env, bypassNpmShim: true },
    );
    if (command.shell) {
      return yield* new CloudAgentError({
        reason: "notStarted",
        // A batch file ends an argument at its first line break.
        detail: "This Claude Code runs through a batch file. Install it with its own installer.",
      });
    }
    const pty = yield* PtyAdapter.PtyAdapter;
    const ended = yield* Deferred.make<{ readonly exitCode: number } | "asks">();
    let output = "";
    let running = true;
    const end = yield* Effect.acquireUseRelease(
      pty
        // Wide enough that no line it prints is broken in two.
        .spawn({ shell: command.command, args: [...command.args], cwd, cols: 1_000, rows: 50, env })
        .pipe(Effect.mapError((cause) => new CloudAgentError({ reason: "notStarted", cause }))),
      (process) => {
        process.onData((data) => {
          output = (output + data).slice(-MAX_START_OUTPUT_CHARS);
          if (asksPerson(terminalLines(output))) {
            Deferred.doneUnsafe(ended, Effect.succeed("asks"));
          }
        });
        process.onExit(({ exitCode }) => {
          running = false;
          Deferred.doneUnsafe(ended, Effect.succeed({ exitCode }));
        });
        return Deferred.await(ended).pipe(Effect.timeoutOption(START_TIMEOUT));
      },
      (process) =>
        Effect.sync(() => {
          if (running) process.kill();
        }),
    );
    const lines = terminalLines(output);
    const started = startedCloudAgent(lines);
    if (started) return started;
    if (Option.isNone(end)) return yield* new CloudAgentError({ reason: "startUnconfirmed" });
    if (end.value === "asks") return yield* new CloudAgentError({ reason: "needsAnswer" });
    if (end.value.exitCode === 0) return yield* new CloudAgentError({ reason: "startUnconfirmed" });
    const said = lines.join(" ");
    const at = said.indexOf("Error: ");
    const detail = at === -1 ? "" : said.slice(at + 7, at + 7 + MAX_DETAIL_CHARS);
    return yield* new CloudAgentError({ reason: "notStarted", ...(detail ? { detail } : {}) });
  });

  const copyTo = Effect.fn("ClaudeCloudAgents.copyTo")(function* (agentId: string, cwd: string) {
    yield* requireAllowed;
    const { binaryPath } = input.settings;
    const command = yield* resolveSpawnCommand(
      binaryPath,
      // It saves the copy only once a message was handled. This one it answers itself, for nothing.
      ["-p", "--output-format", "json", "--teleport", agentId, "/cost"],
      { env: environment },
    );
    const result = yield* spawnAndCollect(
      binaryPath,
      ChildProcess.make(command.command, command.args, {
        env: environment,
        shell: command.shell,
        cwd,
        stdin: "ignore",
      }),
    ).pipe(
      Effect.timeout(START_TIMEOUT),
      Effect.mapError((cause) => new CloudAgentError({ reason: "notBrought", cause })),
    );
    const says = terminalLines(result.stderr)
      .join(" ")
      .replace(/^Error: /, "");
    const answer = Option.getOrUndefined(decodeCopied(result.stdout.trim()));
    if (answer?.is_error === false) {
      return {
        sessionId: answer.session_id,
        ...(says ? { notice: says.slice(0, MAX_DETAIL_CHARS) } : {}),
      };
    }
    return yield* new CloudAgentError({
      reason: "notBrought",
      ...(says ? { detail: says.slice(0, MAX_DETAIL_CHARS) } : {}),
    });
  });

  const send = Effect.fn("ClaudeCloudAgents.send")(function* (agentId: string, text: string) {
    yield* requireAllowed;
    const { binaryPath } = input.settings;
    const command = yield* resolveSpawnCommand(
      binaryPath,
      ["-p", "--output-format", "json", "--cloud", agentId],
      { env: environment },
    );
    // Over stdin, so that no message can be read as an option.
    const result = yield* spawnAndCollect(
      binaryPath,
      ChildProcess.make(command.command, command.args, {
        env: environment,
        shell: command.shell,
        cwd: input.cwd,
        stdin: Stream.encodeText(Stream.make(text)),
      }),
    ).pipe(
      Effect.timeout(REQUEST_TIMEOUT),
      Effect.mapError((cause) => new CloudAgentError({ reason: "unconfirmed", cause })),
    );
    const answer = Option.getOrUndefined(decodeSent(result.stdout.trim()));
    if (answer?.ok === true) return;
    return yield* new CloudAgentError({ reason: "notSent" });
  });

  const setArchived = Effect.fn("ClaudeCloudAgents.setArchived")(function* (
    agentId: string,
    archived: boolean,
  ) {
    yield* requireAllowed;
    yield* withClaude((ask) =>
      ask({
        subtype: "update_cloud_session",
        session_id: agentId,
        action: archived ? "archive" : "unarchive",
      }).pipe(
        Effect.flatMap(decodeUpdate),
        Effect.mapError((cause) => new CloudAgentError({ reason: "notChanged", cause })),
      ),
    ).pipe(inTime);
  });

  const provide = <A, E>(
    effect: Effect.Effect<
      A,
      E,
      | ChildProcessSpawner.ChildProcessSpawner
      | FileSystem.FileSystem
      | Path.Path
      | PtyAdapter.PtyAdapter
    >,
  ) => effect.pipe(Effect.provideContext(services));

  return {
    list: (options) => provide(list(options)),
    conversation: (agentId) => provide(conversation(agentId)),
    pictures: (agentId) => provide(pictures(agentId)),
    start: (startInput) => provide(start(startInput)),
    copyTo: (agentId, cwd) => provide(copyTo(agentId, cwd)),
    send: (agentId, text) => provide(send(agentId, text)),
    setArchived: (agentId, archived) => provide(setArchived(agentId, archived)),
  } satisfies ProviderCloudAgents;
});
