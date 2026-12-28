import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Starts empty: whatever finished before the update counts as seen.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS orchestration_v2_projection_finished_work (
      owner_thread_id TEXT NOT NULL,
      item_key TEXT NOT NULL,
      kind TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      run_id TEXT,
      turn_item_id TEXT,
      path TEXT,
      position INTEGER NOT NULL DEFAULT 0,
      listed INTEGER NOT NULL DEFAULT 0,
      finished_at TEXT NOT NULL,
      seen_at TEXT,
      detail_json TEXT NOT NULL,
      PRIMARY KEY (owner_thread_id, item_key)
    ) WITHOUT ROWID
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS orchestration_v2_projection_finished_work_unseen_idx
    ON orchestration_v2_projection_finished_work(owner_thread_id, finished_at)
    WHERE seen_at IS NULL
  `;
});
