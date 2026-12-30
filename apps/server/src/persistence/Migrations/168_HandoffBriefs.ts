import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** What a model noted about a chat for its next session, by the last turn each note knows. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS handoff_briefs (
      thread_id TEXT NOT NULL,
      through_run_id TEXT NOT NULL,
      through_ordinal INTEGER NOT NULL,
      model TEXT NOT NULL,
      brief_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (thread_id, through_run_id)
    )
  `;
});
