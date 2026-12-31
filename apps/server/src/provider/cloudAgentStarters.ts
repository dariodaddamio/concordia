import { ThreadId, type CloudAgent, type ProviderInstanceId } from "@concordia/contracts";
import * as NodeSqliteClient from "@concordia/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as SqlClient from "effect/sql/SqlClient";

type Starter = NonNullable<CloudAgent["startedBy"]>;

// Claude's tool for cloud agents. Its answer to `create` names the schedule that each run carries.
const STARTING_TOOL = "RemoteTrigger";
const CREATED_SCHEDULE = /trig_[A-Za-z0-9]{8,64}/;
// The answer of `delegate_task` is JSON, which some providers save as text inside JSON.
const STARTED_AGENT = /"agentId":\s*"(session_[A-Za-z0-9]{6,120})"/;
const STARTED_ON = /"providerInstanceId":\s*"([A-Za-z][A-Za-z0-9_-]*)"/;

interface CloudAgentStart {
  /** The chat or helper that made it. */
  readonly threadId: string;
  /** When it is due. */
  readonly at: number;
  /** The account it runs on. Absent: the one of the chat or helper that made it. */
  readonly instanceId?: string;
  /** The `clientRequestId` of its call. */
  readonly requestId?: string;
}

/** By the provider's id of each start: a schedule's, or the agent's own from `delegate_task`. */
export type CloudAgentStarts = ReadonlyMap<string, CloudAgentStart>;

interface Call {
  readonly threadId: string;
  readonly toolName: string;
  readonly requestId: string | null;
  readonly output: string | number | null;
  readonly startsAt: string;
}

/** Whether a tool call is `delegate_task` to the cloud, also through the `tool_call` proxy. */
export function delegatesToCloud(toolName: string | null, input: unknown): boolean {
  if (toolName === null || !Predicate.isObject(input)) return false;
  if (toolName.endsWith("delegate_task")) return input.isolation === "cloud";
  return (
    toolName.endsWith("tool_call") &&
    input.name === "delegate_task" &&
    Predicate.isObject(input.arguments) &&
    input.arguments.isolation === "cloud"
  );
}

function startOf(call: Call): readonly [id: string, start: CloudAgentStart] | undefined {
  const { threadId } = call;
  const output = typeof call.output === "string" ? call.output : undefined;
  const at = Date.parse(call.startsAt);
  if (call.toolName === STARTING_TOOL) {
    const scheduleId = output?.match(CREATED_SCHEDULE)?.[0];
    return scheduleId === undefined ? undefined : [scheduleId, { threadId, at }];
  }
  const answer = output?.replaceAll("\\", "");
  const agentId = answer?.match(STARTED_AGENT)?.[1];
  const instanceId = answer?.match(STARTED_ON)?.[1];
  if (agentId === undefined || instanceId === undefined) return undefined;
  const requestId = call.requestId === null ? {} : { requestId: call.requestId };
  return [agentId, { threadId, at, instanceId, ...requestId }];
}

/**
 * Finds the chat behind a cloud agent in what the chats themselves did: the agent knows only its
 * own id and its schedule, and the chat that started it has the call. A helper's agent counts as
 * its parent chat's.
 */
export const makeCloudAgentStarters = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const startById = new Map<string, CloudAgentStart>();
  let readThrough: number | undefined;

  const readCalls = Effect.fn("cloudAgentStarters.readCalls")(function* () {
    // Read before the calls, so one that ends meanwhile is read again rather than missed.
    const [newest] = yield* sql<{ readonly sequence: number }>`
      SELECT COALESCE(MAX(sequence), 0) AS "sequence" FROM orchestration_events
    `.pipe(NodeSqliteClient.readOnly);
    const startsAgent = sql`json_valid(payload_json)
      AND CASE
        WHEN json_extract(payload_json, '$.toolName') = ${STARTING_TOOL}
          THEN json_extract(payload_json, '$.input.action') = 'create'
        WHEN json_extract(payload_json, '$.toolName') LIKE '%delegate_task'
          THEN json_extract(payload_json, '$.input.isolation') = 'cloud'
        WHEN json_extract(payload_json, '$.toolName') LIKE '%tool_call'
          THEN json_extract(payload_json, '$.input.name') = 'delegate_task'
            AND json_extract(payload_json, '$.input.arguments.isolation') = 'cloud'
        ELSE 0 END`;
    const answer = sql`json_extract(payload_json, '$.toolName') AS "toolName",
      COALESCE(
        json_extract(payload_json, '$.input.clientRequestId'),
        json_extract(payload_json, '$.input.arguments.clientRequestId')
      ) AS "requestId",
      json_extract(payload_json, '$.output') AS "output"`;
    // No index leads to these calls, so all items are read once. After that the log has the new ones.
    const calls = yield* (
      readThrough === undefined
        ? sql<Call>`
            SELECT thread_id AS "threadId", ${answer},
              COALESCE(json_extract(payload_json, '$.input.body.run_once_at'), updated_at) AS "startsAt"
            FROM orchestration_v2_projection_turn_items
            WHERE type = 'dynamic_tool' AND status = 'completed' AND ${startsAgent}
          `
        : sql<Call>`
            SELECT stream_id AS "threadId", ${answer},
              COALESCE(json_extract(payload_json, '$.input.body.run_once_at'), occurred_at) AS "startsAt"
            FROM orchestration_events
            WHERE sequence > ${readThrough}
              AND event_type = 'turn-item.updated'
              AND ${startsAgent}
              AND json_extract(payload_json, '$.type') = 'dynamic_tool'
              AND json_extract(payload_json, '$.status') = 'completed'
          `
    ).pipe(NodeSqliteClient.readOnly);
    for (const call of calls) {
      const start = startOf(call);
      if (start === undefined) continue;
      const [id, { at }] = start;
      const known = startById.get(id);
      if (known === undefined || at < known.at) startById.set(...start);
    }
    readThrough = newest?.sequence ?? 0;
  });

  const startersOf = Effect.fn("cloudAgentStarters.startersOf")(
    function* (ids: ReadonlyArray<string>) {
      const starters = new Map<string, Starter>();
      if (ids.some((id) => !startById.has(id))) yield* readCalls();
      const threadIds = new Set(ids.flatMap((id) => startById.get(id)?.threadId ?? []));
      if (threadIds.size === 0) return starters;
      const chats = yield* sql<{
        readonly threadId: string;
        readonly chatId: string;
        readonly title: string;
      }>`
        SELECT started.thread_id AS "threadId", chat.thread_id AS "chatId", chat.title AS "title"
        FROM orchestration_v2_projection_threads AS started
        JOIN orchestration_v2_projection_threads AS chat
          ON chat.thread_id = CASE
            WHEN json_extract(started.payload_json, '$.lineage.relationshipToParent') = 'subagent'
            THEN json_extract(started.payload_json, '$.lineage.rootThreadId')
            ELSE started.thread_id END
        WHERE ${sql.in("started.thread_id", [...threadIds])}
          AND chat.deleted_at IS NULL
      `;
      const chatByThread = new Map(chats.map((chat) => [chat.threadId, chat]));
      for (const id of ids) {
        const chat = chatByThread.get(startById.get(id)?.threadId ?? "");
        if (chat !== undefined) {
          starters.set(id, { threadId: ThreadId.make(chat.chatId), title: chat.title });
        }
      }
      return starters;
    },
    // Who started an agent is an extra: the list stands without it.
    Effect.catchCause((cause) =>
      Effect.logWarning("Could not find which chats started the cloud agents.", { cause }).pipe(
        Effect.as(new Map<string, Starter>()),
      ),
    ),
  );

  /** The start of each cloud agent that a chat asked for, also those that no list has yet. */
  const starts = readCalls().pipe(
    Effect.map((): CloudAgentStarts => startById),
    Effect.catchCause((cause) =>
      Effect.logWarning("Could not read when cloud agents start.", { cause }).pipe(
        Effect.as<CloudAgentStarts>(startById),
      ),
    ),
  );

  /** The chats that asked for an agent on one of these accounts since then. */
  const chatsSince = Effect.fn("cloudAgentStarters.chatsSince")(function* (
    instanceIds: ReadonlyArray<ProviderInstanceId>,
    sinceMs: number,
  ) {
    const recent = [...(yield* starts)].filter(([, { at }]) => at >= sinceMs);
    if (recent.length === 0) return [];
    const threads = yield* sql<{ readonly threadId: string; readonly instanceId: string | null }>`
      SELECT thread_id AS "threadId",
        json_extract(payload_json, '$.providerInstanceId') AS "instanceId"
      FROM orchestration_v2_projection_threads
      WHERE ${sql.in("thread_id", [...new Set(recent.map(([, { threadId }]) => threadId))])}
    `.pipe(Effect.orElseSucceed(() => []));
    const accountOf = new Map(threads.map((thread) => [thread.threadId, thread.instanceId]));
    const accounts = new Set<string>(instanceIds);
    const ids = recent.flatMap(([id, { threadId, instanceId }]) =>
      accounts.has(instanceId ?? accountOf.get(threadId) ?? "") ? [id] : [],
    );
    return [...new Set([...(yield* startersOf(ids)).values()].map(({ threadId }) => threadId))];
  });

  return { startersOf, starts, chatsSince };
});
