import { ThreadId, type CloudAgent } from "@concordia/contracts";
import * as NodeSqliteClient from "@concordia/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

type Starter = NonNullable<CloudAgent["startedBy"]>;

// Claude's tool for cloud agents. Its answer to `create` names the schedule that each run carries.
const STARTING_TOOL = "RemoteTrigger";
const CREATED_SCHEDULE = /trig_[A-Za-z0-9]{8,64}/;

/**
 * Finds the chat behind a cloud agent in what the chats themselves did: the agent knows only its
 * schedule, and the chat that made the schedule has the call. A helper's agent counts as its
 * parent chat's.
 */
export const makeCloudAgentStarters = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const threadBySchedule = new Map<string, string>();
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
        ? sql<{ readonly threadId: string; readonly output: string | null }>`
            SELECT thread_id AS "threadId", json_extract(payload_json, '$.output') AS "output"
            FROM orchestration_v2_projection_turn_items
            WHERE type = 'dynamic_tool' AND status = 'completed' AND ${startsAgent}
          `
        : sql<{ readonly threadId: string; readonly output: string | null }>`
            SELECT stream_id AS "threadId", json_extract(payload_json, '$.output') AS "output"
            FROM orchestration_events
            WHERE sequence > ${readThrough}
              AND event_type = 'turn-item.updated'
              AND ${startsAgent}
              AND json_extract(payload_json, '$.type') = 'dynamic_tool'
              AND json_extract(payload_json, '$.status') = 'completed'
          `
    ).pipe(NodeSqliteClient.readOnly);
    for (const { threadId, output } of calls) {
      const scheduleId = output?.match(CREATED_SCHEDULE)?.[0];
      if (scheduleId !== undefined) threadBySchedule.set(scheduleId, threadId);
    }
    readThrough = newest?.sequence ?? 0;
  });

  return Effect.fn("cloudAgentStarters.startersOf")(
    function* (scheduleIds: ReadonlyArray<string>) {
      const starters = new Map<string, Starter>();
      if (scheduleIds.some((id) => !threadBySchedule.has(id))) yield* readCalls();
      const threadIds = new Set(scheduleIds.flatMap((id) => threadBySchedule.get(id) ?? []));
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
        const chat = chatByThread.get(threadBySchedule.get(scheduleId) ?? "");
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
});
