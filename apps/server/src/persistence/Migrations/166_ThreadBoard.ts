import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Starts empty: nothing says which older messages held a question.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS orchestration_v2_projection_board_entries (
      thread_id TEXT NOT NULL,
      entry_id TEXT NOT NULL,
      state TEXT NOT NULL,
      sorted_at TEXT NOT NULL,
      text_key TEXT NOT NULL,
      card_key TEXT,
      search_text TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      PRIMARY KEY (thread_id, entry_id)
    )
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS orchestration_v2_projection_board_entries_state_idx
    ON orchestration_v2_projection_board_entries(thread_id, state, sorted_at)
  `;
});
