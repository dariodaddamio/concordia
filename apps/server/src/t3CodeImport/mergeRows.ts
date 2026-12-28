import {
  type ApplicationProjectEvent,
  EventId,
  isRuntimeModeAbove,
  type ManagedPolicySummary,
  type OrchestrationV2AppThread,
  type OrchestrationV2DomainEvent,
  T3CodeImportError,
} from "@concordia/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type * as EventSink from "../orchestration-v2/EventSink.ts";
import type * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import { encodeIds } from "./stagedDatabase.ts";

const ATTACHED = "t3code";
const BATCH_SIZE = 25;

/**
 * Every table with rows of one chat, by the column that names it. The counts, buckets and search
 * indexes beside them are kept by triggers. Left out on purpose: the event log, command receipts
 * and queued effects, sign-ins and links, scheduled tasks, workflows and widgets.
 */
const CHAT_TABLES = [
  ["orchestration_v2_projection_runs", "thread_id"],
  ["orchestration_v2_projection_run_attempts", "thread_id"],
  ["orchestration_v2_projection_nodes", "thread_id"],
  ["orchestration_v2_projection_provider_threads", "thread_id"],
  ["orchestration_v2_projection_provider_turns", "thread_id"],
  ["orchestration_v2_projection_provider_session_bindings", "thread_id"],
  ["orchestration_v2_projection_subagents", "thread_id"],
  ["orchestration_v2_projection_runtime_requests", "thread_id"],
  ["orchestration_v2_projection_plans", "thread_id"],
  ["orchestration_v2_projection_context_handoffs", "thread_id"],
  ["orchestration_v2_projection_context_transfers", "target_thread_id"],
  ["orchestration_v2_projection_checkpoint_scopes", "thread_id"],
  ["orchestration_v2_projection_checkpoints", "thread_id"],
  ["orchestration_v2_projection_messages", "thread_id"],
  ["orchestration_v2_projection_turn_items", "thread_id"],
  ["orchestration_v2_turn_item_positions", "thread_id"],
  ["mcp_app_model_context", "thread_id"],
  ["provider_session_runtime", "thread_id"],
] as const;
const SESSIONS = "orchestration_v2_projection_provider_sessions";
const THREADS = "orchestration_v2_projection_threads";

export const eventPrefix = (importId: string) => `t3-code-import:${importId}:`;

const projectCreated = (
  importId: string,
  row: ProjectStore.ProjectRow,
  now: string,
): Omit<Extract<ApplicationProjectEvent, { readonly type: "project.created" }>, "sequence"> => ({
  eventId: EventId.make(`${eventPrefix(importId)}project:${row.projectId}`),
  type: "project.created",
  aggregateKind: "project",
  aggregateId: row.projectId,
  occurredAt: now,
  commandId: null,
  causationEventId: null,
  correlationId: null,
  metadata: {},
  payload: {
    projectId: row.projectId,
    title: row.title,
    workspaceRoot: row.workspaceRoot,
    defaultModelSelection: row.defaultModelSelection,
    defaultThreadEnvMode: row.defaultThreadEnvMode,
    faviconPath: row.faviconPath,
    projectIcon: row.projectIcon,
    scripts: row.scripts,
    trackedFolders: row.trackedFolders,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  },
});

/** Copies the settled rows from the private copy in one transaction, and tells every client. */
export const mergeRows = Effect.fn("T3CodeImport.mergeRows")(function* (input: {
  readonly importId: string;
  readonly copyPath: string;
  readonly sink: EventSink.EventSinkV2["Service"];
  readonly projects: ReadonlyArray<ProjectStore.ProjectRow>;
  readonly threads: ReadonlyArray<OrchestrationV2AppThread>;
  readonly ceiling: NonNullable<ManagedPolicySummary["limits"]>["maxRuntimeMode"];
  readonly onChats: (done: number) => Effect.Effect<void>;
}) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* DateTime.now;
  const columnsOf = Effect.fnUntraced(function* (table: string) {
    const rows = yield* sql<{
      readonly name: string;
    }>`SELECT name FROM pragma_table_info(${table})`;
    return rows.map(({ name }) => `"${name}"`).join(", ");
  });
  const columns = new Map(
    yield* Effect.forEach(
      ["projection_projects", SESSIONS, ...CHAT_TABLES.map(([table]) => table)],
      (table) => Effect.map(columnsOf(table), (names) => [table, names] as const),
    ),
  );
  const copy = (table: string, where: string, ids: string, conflict = "") => {
    const names = columns.get(table)!;
    return sql.unsafe(
      `INSERT ${conflict} INTO main.${table} (${names}) SELECT ${names} FROM ${ATTACHED}.${table} WHERE ${where}`,
      [ids],
    );
  };
  const among = (column: string) => `${column} IN (SELECT value FROM json_each(?1))`;

  const copyChats = Effect.fnUntraced(function* (ids: string) {
    for (const [table, column] of CHAT_TABLES) yield* copy(table, among(column), ids);
    // Chats can share a session, so an earlier batch or import may have brought its row.
    yield* copy(
      SESSIONS,
      `${among("thread_id")} OR provider_session_id IN (
        SELECT provider_session_id FROM ${ATTACHED}.orchestration_v2_projection_provider_session_bindings
        WHERE ${among("thread_id")})`,
      ids,
      "OR IGNORE",
    );
    // Projecting a new fork reads its source's runs, which a later batch may bring.
    yield* sql.unsafe(
      `UPDATE main.${THREADS} SET fork_run_ids_json = (
        SELECT source.fork_run_ids_json FROM ${ATTACHED}.${THREADS} AS source
        WHERE source.thread_id = main.${THREADS}.thread_id) WHERE ${among("thread_id")}`,
      [ids],
    );
  });

  const projectIds = encodeIds(input.projects.map((row) => row.projectId));
  const allIds = encodeIds(input.threads.map((thread) => thread.id));
  const batches: Array<ReadonlyArray<OrchestrationV2AppThread>> = [];
  for (let start = 0; start < input.threads.length; start += BATCH_SIZE) {
    batches.push(input.threads.slice(start, start + BATCH_SIZE));
  }
  let done = 0;

  yield* Effect.acquireUseRelease(
    sql.unsafe(`ATTACH DATABASE ? AS ${ATTACHED}`, [input.copyPath]).unprepared,
    () =>
      input.sink.commitImport({
        projectEvents: input.projects.map((row) =>
          projectCreated(input.importId, row, DateTime.formatIso(now)),
        ),
        copyProjectRows: Effect.gen(function* () {
          // The choice of rows was made before this transaction.
          const taken = yield* sql.unsafe(
            `SELECT 1 FROM main.${THREADS} WHERE ${among("thread_id")}
             UNION ALL SELECT 1 FROM main.projection_projects
             WHERE project_id IN (SELECT value FROM json_each(?2)) LIMIT 1`,
            [allIds, projectIds],
          );
          if (taken.length > 0) return yield* new T3CodeImportError({ reason: "failed" });
          yield* copy("projection_projects", among("project_id"), projectIds);
        }),
        threadBatches: batches.map((threads) => ({
          events: threads.map((thread): OrchestrationV2DomainEvent => ({
            id: EventId.make(`${eventPrefix(input.importId)}thread:${thread.id}`),
            type: "thread.created",
            threadId: thread.id,
            providerInstanceId: thread.providerInstanceId,
            occurredAt: now,
            payload:
              input.ceiling !== undefined && isRuntimeModeAbove(thread.runtimeMode, input.ceiling)
                ? { ...thread, runtimeMode: input.ceiling }
                : thread,
          })),
          copyRows: Effect.gen(function* () {
            yield* copyChats(encodeIds(threads.map((thread) => thread.id)));
            done += threads.length;
            yield* input.onChats(done);
          }),
        })),
      }),
    () => sql.unsafe(`DETACH DATABASE ${ATTACHED}`).unprepared.pipe(Effect.ignore({ log: true })),
  );
});
