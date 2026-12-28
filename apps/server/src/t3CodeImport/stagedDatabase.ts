import {
  isListedThreadLineage,
  OrchestrationV2AppThreadJson,
  OrchestrationV2ConversationMessageJson,
  OrchestrationV2ExecutionNodeJson,
  OrchestrationV2ProviderThreadJson,
  OrchestrationV2RunJson,
  OrchestrationV2TurnItemJson,
  type ProjectId,
  T3CodeImportError,
} from "@concordia/contracts";
import * as IdAllocator from "@concordia/provider-core/server/IdAllocator";
import * as NodeSqliteClient from "@concordia/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as EffectOutbox from "../orchestration-v2/EffectOutbox.ts";
import * as LegacyV1ThreadImporter from "../orchestration-v2/legacy/LegacyV1ThreadImporter.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderRuntimeRecoveryService from "../orchestration-v2/ProviderRuntimeRecoveryService.ts";
import * as RuntimeLayer from "../orchestration-v2/runtimeLayer.ts";
import {
  checkMigrationHistory,
  migrationManifest,
  runMigrations,
} from "../persistence/Migrations.ts";
import * as ServerSettings from "../serverSettings.ts";
import type { SourceChat, SourceProject } from "./selectChats.ts";

/**
 * Services over the private copy. Provide with `local: true`: these layers are the server's own,
 * and sharing its built instances would write the copy's repairs into the live database.
 */
export const layerFor = (filename: string) =>
  Layer.mergeAll(
    LegacyV1ThreadImporter.layer,
    ProviderRuntimeRecoveryService.layer,
    ProjectStore.layer,
  ).pipe(
    Layer.provide(
      Layer.mergeAll(
        ProjectionStore.layer,
        EffectOutbox.layer,
        IdAllocator.layer,
        RuntimeLayer.layerEventSink,
        Layer.effect(
          ServerSettings.ServerSettingsService,
          Effect.map(ServerSettings.ServerSettingsService, (live) => ({
            ...live,
            // Work T3 Code left unfinished ends in the copy; Concordia never picks it up by itself.
            getSettings: Effect.map(live.getSettings, (settings) => ({
              ...settings,
              continueThreadsAfterServerUpdate: false,
              projectSettingsOverrides: {},
            })),
          })),
        ),
      ),
    ),
    Layer.provideMerge(NodeSqliteClient.layer({ filename, writerWorker: true })),
  );

/** A list for `json_each`, so its length never meets SQLite's limit on variables. */
export const encodeIds = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

const manifestNames = new Map<number, string>(migrationManifest);

/** Refuses a layout this build does not know, then brings the copy up to this build's. */
export const upgrade = Effect.fn("T3CodeImport.upgradeCopy")(function* () {
  const sql = yield* SqlClient.SqlClient;
  // The copy is thrown away after any failure, so it needs no protection against power loss.
  yield* sql`PRAGMA synchronous = OFF`;
  const problems = yield* sql<{ readonly quick_check: string }>`PRAGMA quick_check(1)`;
  if (problems[0]?.quick_check !== "ok") {
    return yield* new T3CodeImportError({ reason: "unreadable" });
  }
  const tables = yield* sql`
    SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'effect_sql_migrations'
  `;
  if (tables.length === 0) return yield* new T3CodeImportError({ reason: "unreadable" });
  const recorded = yield* sql<{ readonly id: number; readonly name: string }>`
    SELECT migration_id AS id, name FROM effect_sql_migrations ORDER BY migration_id
  `;
  if (checkMigrationHistory(recorded).reason !== undefined) {
    const last = recorded.at(-1);
    const known = last !== undefined && manifestNames.get(last.id) === last.name;
    return yield* new T3CodeImportError({ reason: known ? "older-version" : "newer-version" });
  }
  yield* runMigrations();
  yield* (yield* LegacyV1ThreadImporter.LegacyV1ThreadImporter).reconcileShells;
});

/**
 * T3 Code can store a shape this build cannot read without a new migration, and such a chat would
 * not open. One row of each kind shows that before anything is copied.
 */
export const checkStoredShapes = Effect.fn("T3CodeImport.checkStoredShapes")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const check = Effect.fnUntraced(function* (
    schema: Schema.Codec<unknown, unknown>,
    table: string,
    kind: string,
  ) {
    const rows = yield* sql<{ readonly payload: string }>`
      SELECT payload_json AS payload FROM ${sql(table)}
      WHERE rowid IN (SELECT MAX(rowid) FROM ${sql(table)} GROUP BY ${sql(kind)})
    `;
    yield* Effect.forEach(
      rows,
      (row) => Schema.decodeEffect(Schema.fromJsonString(schema))(row.payload),
      { discard: true },
    ).pipe(Effect.mapError((cause) => new T3CodeImportError({ reason: "newer-version", cause })));
  });
  yield* check(OrchestrationV2TurnItemJson, "orchestration_v2_projection_turn_items", "type");
  yield* check(OrchestrationV2RunJson, "orchestration_v2_projection_runs", "status");
  yield* check(
    OrchestrationV2ConversationMessageJson,
    "orchestration_v2_projection_messages",
    "role",
  );
  yield* check(OrchestrationV2ExecutionNodeJson, "orchestration_v2_projection_nodes", "kind");
  yield* check(
    OrchestrationV2ProviderThreadJson,
    "orchestration_v2_projection_provider_threads",
    "status",
  );
});

const decodeThread = Schema.decodeUnknownEffect(
  Schema.fromJsonString(OrchestrationV2AppThreadJson),
);

export const readProjects = Effect.fn("T3CodeImport.readProjects")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    readonly id: ProjectId;
    readonly workspaceRoot: string;
    readonly deletedAt: string | null;
  }>`
    SELECT project_id AS id, workspace_root AS "workspaceRoot", deleted_at AS "deletedAt"
    FROM projection_projects ORDER BY created_at, project_id
  `;
  return rows.map(({ id, workspaceRoot, deletedAt }): SourceProject => ({
    id,
    workspaceRoot,
    deleted: deletedAt !== null,
  }));
});

/**
 * `running`: whether T3 Code runs now. If not, a run it left active was cut off and is over. A queued
 * run is about to start unless it is held for the user, so between two turns a chat still works.
 */
export const readChats = Effect.fn("T3CodeImport.readChats")(function* (running: boolean) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ readonly payload: string; readonly working: number }>`
    SELECT payload_json AS payload, EXISTS (
      SELECT 1 FROM orchestration_v2_projection_runs AS run
      WHERE run.thread_id = thread.thread_id AND (
        run.status IN ('preparing', 'starting', 'running', 'waiting')
        OR (run.status = 'queued' AND NOT COALESCE(json_extract(run.payload_json, '$.queueHeld'), 0))
      )
    ) AS working
    FROM orchestration_v2_projection_threads AS thread
    ORDER BY created_at, thread_id
  `;
  return yield* Effect.forEach(rows, (row) =>
    Effect.map(decodeThread(row.payload), (thread): SourceChat => {
      const { lineage, forkedFrom } = thread;
      return {
        id: thread.id,
        projectId: thread.projectId,
        deleted: thread.deletedAt !== null,
        isChild: !isListedThreadLineage(lineage),
        parentId: lineage.parentThreadId,
        forkedFrom:
          forkedFrom?.type === "run"
            ? { chatId: forkedFrom.threadId, runId: forkedFrom.runId }
            : null,
        working: running && row.working === 1,
      };
    }),
  ).pipe(Effect.mapError((cause) => new T3CodeImportError({ reason: "newer-version", cause })));
});

/**
 * Ends everything still open in the copy, as a restart of T3 Code would, and takes out what would
 * make Concordia act by itself or hand out access: armed resumes, undelivered agent results, guest
 * links and the marks that move a chat to another account.
 */
export const settle = Effect.fn("T3CodeImport.settleCopy")(function* (input: {
  readonly projectIds: ReadonlyMap<ProjectId, ProjectId>;
  readonly newProjects: ReadonlyArray<SourceProject>;
}) {
  const sql = yield* SqlClient.SqlClient;
  yield* (yield* LegacyV1ThreadImporter.LegacyV1ThreadImporter).importPendingTranscripts;
  // Recovery spares a run whose checkpoint is still to be captured; nothing captures it here.
  yield* sql`DELETE FROM orchestration_v2_effect_outbox`;
  yield* (yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService).reconcile(
    "startup",
  );
  yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`
        UPDATE orchestration_v2_projection_threads SET payload_json = json_remove(
          payload_json, '$.guestShare', '$.limitRecovery', '$.accountRouting',
          '$.titleRegeneration', '$.linkOrigin'
        )
      `;
      for (const { id, workspaceRoot } of input.newProjects) {
        yield* sql`
          UPDATE projection_projects SET workspace_root = ${workspaceRoot} WHERE project_id = ${id}
        `;
      }
      for (const [from, to] of input.projectIds) {
        if (from === to) continue;
        yield* sql`
          UPDATE orchestration_v2_projection_threads
          SET project_id = ${to}, payload_json = json_set(payload_json, '$.projectId', ${to})
          WHERE project_id = ${from}
        `;
      }
      yield* sql`
        UPDATE orchestration_v2_projection_turn_items
        SET payload_json = json_remove(payload_json, '$.failure.accountLimit', '$.failure.resetAt')
        WHERE type = 'error' AND json_type(payload_json, '$.failure') = 'object'
      `;
      // A message that never reached its finished run would be sent at the next start.
      yield* sql`
        UPDATE orchestration_v2_projection_turn_items
        SET status = 'cancelled', payload_json = json_set(payload_json, '$.status', 'cancelled')
        WHERE type = 'user_message' AND status = 'pending' AND run_id IN (
          SELECT run_id FROM orchestration_v2_projection_runs
          WHERE status IN ('completed', 'interrupted', 'failed', 'cancelled')
        )
      `;
      yield* sql`
        UPDATE orchestration_v2_projection_runs
        SET payload_json = json_set(
          payload_json, '$.delegatedCompletion.disposition', 'disposed',
          '$.delegatedCompletion.delivery', NULL
        )
        WHERE json_type(payload_json, '$.delegatedCompletion') = 'object'
      `;
      yield* sql`
        UPDATE orchestration_v2_projection_subagents
        SET completion_delivery_state = 'disposed', payload_json = json_set(
          payload_json, '$.completionDelivery',
          json_object('state', 'disposed', 'observedByRunId', NULL)
        )
        WHERE json_extract(payload_json, '$.origin') = 'app_owned'
          AND COALESCE(json_extract(payload_json, '$.completionDelivery.state'), '')
            NOT IN ('acknowledged', 'delivered', 'disposed')
      `;
      yield* sql`
        UPDATE orchestration_v2_projection_provider_sessions
        SET status = 'stopped', payload_json = json_set(payload_json, '$.status', 'stopped')
      `;
      yield* sql`UPDATE provider_session_runtime SET status = 'stopped'`;
    }),
  );
});

export const readThreads = Effect.fn("T3CodeImport.readThreads")(function* (
  ids: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ readonly payload: string }>`
    SELECT payload_json AS payload FROM orchestration_v2_projection_threads
    WHERE thread_id IN (SELECT value FROM json_each(${encodeIds(ids)}))
    ORDER BY created_at, thread_id
  `;
  return yield* Effect.forEach(rows, (row) => decodeThread(row.payload));
});

/** The provider's own sessions, each with the chat that continues it. */
export const readProviderSessions = Effect.fn("T3CodeImport.readProviderSessions")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    readonly chatId: string;
    readonly driver: string | null;
    readonly instanceId: string | null;
    readonly nativeId: string;
  }>`
    SELECT thread_id AS "chatId", driver, provider_instance_id AS "instanceId",
      json_extract(payload_json, '$.nativeThreadRef.nativeId') AS "nativeId"
    FROM orchestration_v2_projection_provider_threads
    WHERE thread_id IS NOT NULL
      AND json_extract(payload_json, '$.nativeThreadRef.nativeId') IS NOT NULL
  `;
  return rows.map(({ chatId, driver, instanceId, nativeId }) => ({
    chatId,
    key: JSON.stringify([driver, instanceId, nativeId]),
  }));
});

/** Attachments named in messages; a fork's can belong to the chat it came from. */
export const readAttachmentIds = Effect.fn("T3CodeImport.readAttachmentIds")(function* (
  chatIds: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ readonly id: string }>`
    SELECT DISTINCT json_extract(attachment.value, '$.id') AS id
    FROM orchestration_v2_projection_messages AS message,
      json_each(message.payload_json, '$.attachments') AS attachment
    WHERE message.thread_id IN (SELECT value FROM json_each(${encodeIds(chatIds)}))
  `;
  return new Set(rows.map(({ id }) => id));
});
