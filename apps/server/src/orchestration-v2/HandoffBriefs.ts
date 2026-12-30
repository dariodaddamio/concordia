import type { RunId, ThreadId } from "@concordia/contracts";
import { HandoffBrief } from "@concordia/provider-core/server/handoffBrief";
import * as NodeSqliteClient from "@concordia/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

/** Older ones stay for a chat that goes back to an earlier turn. */
const KEPT_BRIEFS = 3;

export class HandoffBriefStoreError extends Schema.TaggedError<HandoffBriefStoreError>()(
  "HandoffBriefStoreError",
  {
    operation: Schema.Literals(["read", "save", "list"]),
    threadId: Schema.optionalKey(Schema.String),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return this.threadId === undefined
      ? "Failed to list the chats that may need a brief."
      : `Failed to ${this.operation} the brief of thread ${this.threadId}.`;
  }
}

const LaterPart = HandoffBrief.fields.how.pipe(
  Schema.withDecodingDefault(Effect.succeed<ReadonlyArray<string>>([])),
);
/** Briefs from before the last two parts stay readable. */
const StoredParts = Schema.Struct({ ...HandoffBrief.fields, where: LaterPart, how: LaterPart });
const Row = Schema.Struct({
  model: Schema.String,
  throughTurn: Schema.Int,
  parts: Schema.fromJsonString(StoredParts),
});
export type StoredHandoffBrief = typeof Row.Type;
const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Row));
const encodeBrief = Schema.encodeEffect(Schema.fromJsonString(HandoffBrief));

/** The briefs of chats. A brief is a note beside the history, so no event carries it. */
export class HandoffBriefs extends Context.Service<
  HandoffBriefs,
  {
    /**
     * The newest brief whose last turn is one of `turns` and was not taken back since. A rollback
     * always takes back the newest turns, so this also covers the turns before.
     */
    readonly latest: (
      threadId: ThreadId,
      turns: { readonly from: number; readonly to: number },
    ) => Effect.Effect<StoredHandoffBrief | undefined, HandoffBriefStoreError>;
    /** Chats that are neither archived nor deleted and changed since `since`, the newest first. */
    readonly recentChats: (
      since: DateTime.Utc,
    ) => Effect.Effect<ReadonlyArray<ThreadId>, HandoffBriefStoreError>;
    readonly save: (input: {
      readonly threadId: ThreadId;
      readonly throughRun: { readonly id: RunId; readonly ordinal: number };
      readonly model: string;
      readonly parts: HandoffBrief;
    }) => Effect.Effect<void, HandoffBriefStoreError>;
  }
>()("concordia/orchestration-v2/HandoffBriefs") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const latest: HandoffBriefs["Service"]["latest"] = Effect.fn("HandoffBriefs.latest")(
    function* (threadId, turns) {
      const rows = yield* sql`
        SELECT brief.model, brief.through_ordinal AS "throughTurn", brief.brief_json AS "parts"
        FROM handoff_briefs AS brief
        JOIN orchestration_v2_projection_runs AS run ON run.run_id = brief.through_run_id
        WHERE brief.thread_id = ${threadId}
          AND brief.through_ordinal BETWEEN ${turns.from} AND ${turns.to}
          AND run.status <> 'rolled_back'
        ORDER BY brief.through_ordinal DESC
        LIMIT 1
      `.pipe(NodeSqliteClient.readOnly);
      return (yield* decodeRows(rows))[0];
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.mapError(
          (cause) => new HandoffBriefStoreError({ operation: "read", threadId, cause }),
        ),
      ),
  );

  const recentChats: HandoffBriefs["Service"]["recentChats"] = Effect.fn(
    "HandoffBriefs.recentChats",
  )(
    function* (since) {
      const rows = yield* sql<{ readonly threadId: ThreadId }>`
        SELECT thread_id AS "threadId"
        FROM orchestration_v2_projection_threads
        WHERE archived_at IS NULL AND deleted_at IS NULL
          AND updated_at >= ${DateTime.formatIso(since)}
        ORDER BY updated_at DESC
      `.pipe(NodeSqliteClient.readOnly);
      return rows.map(({ threadId }) => threadId);
    },
    Effect.mapError((cause) => new HandoffBriefStoreError({ operation: "list", cause })),
  );

  const save: HandoffBriefs["Service"]["save"] = Effect.fn("HandoffBriefs.save")(
    function* ({ threadId, throughRun, model, parts }) {
      const encoded = yield* encodeBrief(parts);
      const createdAt = DateTime.formatIso(yield* DateTime.now);
      yield* sql.withTransaction(
        Effect.gen(function* () {
          // The chat can be gone by the time its brief is written.
          yield* sql`
            INSERT INTO handoff_briefs
              (thread_id, through_run_id, through_ordinal, model, brief_json, created_at)
            SELECT ${threadId}, ${throughRun.id}, ${throughRun.ordinal}, ${model}, ${encoded}, ${createdAt}
            WHERE EXISTS (
              SELECT 1 FROM orchestration_v2_projection_threads
              WHERE thread_id = ${threadId} AND deleted_at IS NULL
            )
            ON CONFLICT (thread_id, through_run_id) DO UPDATE SET
              model = excluded.model,
              brief_json = excluded.brief_json,
              created_at = excluded.created_at
          `;
          yield* sql`
            DELETE FROM handoff_briefs
            WHERE thread_id = ${threadId} AND through_run_id NOT IN (
              SELECT through_run_id FROM handoff_briefs
              WHERE thread_id = ${threadId}
              ORDER BY created_at DESC, through_ordinal DESC
              LIMIT ${KEPT_BRIEFS}
            )
          `;
        }),
      );
    },
    (effect, { threadId }) =>
      effect.pipe(
        Effect.mapError(
          (cause) => new HandoffBriefStoreError({ operation: "save", threadId, cause }),
        ),
      ),
  );

  return HandoffBriefs.of({ latest, recentChats, save });
});

export const layer = Layer.effect(HandoffBriefs, make);
