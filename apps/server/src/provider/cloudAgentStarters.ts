import { ThreadId, type CloudAgent, type ProviderInstanceId } from "@concordia/contracts";
import * as NodeSqliteClient from "@concordia/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

type Starter = NonNullable<CloudAgent["startedBy"]>;

// Claude's tool for cloud agents. Its answer to `create` names the schedule that each run carries.
const STARTING_TOOL = "RemoteTrigger";
const CREATED_SCHEDULE = /trig_[A-Za-z0-9]{8,64}/;

/** By the provider's id of each start: the chat or helper that made it, and when it is due. */
export type CloudAgentStarts = ReadonlyMap<
  string,
  { readonly threadId: string; readonly at: number }
>;

interface Call {
  readonly threadId: string;
  readonly output: string | null;
  readonly startsAt: string;
}

/**
 * Finds the chat behind a cloud agent in what the chats themselves did: the agent knows only its
 * schedule, and the chat that made the schedule has the call. A helper's agent counts as its
 * parent chat's.
 */
export const makeCloudAgentStarters = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const startBySchedule = new Map<string, { readonly threadId: string; readonly at: number }>();
  let readThrough: number | undefined;

  const readCalls = Effect.fn("cloudAgentStarters.readCalls")(function* () {
    // Read before the calls, so one that ends meanwhile is read again rather than missed.
    const [newest] = yield* sql<{ readonly sequence: number }>`
      SELECT COALESCE(MAX(sequence), 0) AS "sequence" FROM orchestration_events
    `.pipe(NodeSqliteClient.readOnly);
    const startsAgent = sql`json_valid(payload_json)
      AND json_extract(payload_json, '$.toolName') = ${STARTING_TOOL}
      AND json_extract(payload_json, '$.input.action') = 'create'`;
    // No index leads to these calls, so all items are read once. After that the log has the new ones.
    const calls = yield* (
      readThrough === undefined
        ? sql<Call>`
            SELECT thread_id AS "threadId", json_extract(payload_json, '$.output') AS "output",
              COALESCE(json_extract(payload_json, '$.input.body.run_once_at'), updated_at) AS "startsAt"
            FROM orchestration_v2_projection_turn_items
            WHERE type = 'dynamic_tool' AND status = 'completed' AND ${startsAgent}
          `
        : sql<Call>`
            SELECT stream_id AS "threadId", json_extract(payload_json, '$.output') AS "output",
              COALESCE(json_extract(payload_json, '$.input.body.run_once_at'), occurred_at) AS "startsAt"
            FROM orchestration_events
            WHERE sequence > ${readThrough}
              AND event_type = 'turn-item.updated'
              AND ${startsAgent}
              AND json_extract(payload_json, '$.type') = 'dynamic_tool'
              AND json_extract(payload_json, '$.status') = 'completed'
          `
    ).pipe(NodeSqliteClient.readOnly);
    for (const { threadId, output, startsAt } of calls) {
      const scheduleId = output?.match(CREATED_SCHEDULE)?.[0];
      if (scheduleId === undefined) continue;
      startBySchedule.set(scheduleId, { threadId, at: Date.parse(startsAt) });
    }
    readThrough = newest?.sequence ?? 0;
  });

  const startersOf = Effect.fn("cloudAgentStarters.startersOf")(
    function* (scheduleIds: ReadonlyArray<string>) {
      const starters = new Map<string, Starter>();
      if (scheduleIds.some((id) => !startBySchedule.has(id))) yield* readCalls();
      const threadIds = new Set(
        scheduleIds.flatMap((id) => startBySchedule.get(id)?.threadId ?? []),
      );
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
      for (const scheduleId of scheduleIds) {
        const chat = chatByThread.get(startBySchedule.get(scheduleId)?.threadId ?? "");
        if (chat !== undefined) {
          starters.set(scheduleId, { threadId: ThreadId.make(chat.chatId), title: chat.title });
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

  /** When each cloud agent that a chat asked for starts, also those that no list has yet. */
  const starts = readCalls().pipe(
    Effect.map((): CloudAgentStarts => startBySchedule),
    Effect.catchCause((cause) =>
      Effect.logWarning("Could not read when cloud agents start.", { cause }).pipe(
        Effect.as<CloudAgentStarts>(startBySchedule),
      ),
    ),
  );

  /** The chats on this account that asked for an agent since then. */
  const chatsSince = Effect.fn("cloudAgentStarters.chatsSince")(function* (
    instanceId: ProviderInstanceId,
    sinceMs: number,
  ) {
    const recent = [...(yield* starts)].flatMap(([id, { at }]) => (at >= sinceMs ? [id] : []));
    const threadIds = [
      ...new Set([...(yield* startersOf(recent)).values()].map(({ threadId }) => threadId)),
    ];
    if (threadIds.length === 0) return [];
    const chats = yield* sql<{ readonly threadId: ThreadId }>`
      SELECT thread_id AS "threadId" FROM orchestration_v2_projection_threads
      WHERE ${sql.in("thread_id", threadIds)}
        AND json_extract(payload_json, '$.providerInstanceId') = ${instanceId}
    `.pipe(Effect.orElseSucceed(() => []));
    return chats.map(({ threadId }) => threadId);
  });

  return { startersOf, starts, chatsSince };
});
