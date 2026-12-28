import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * The few tool calls that may have loaded or read a skill, so a chat's list does not read all of its
 * history. The text is searched as stored, because parsing every stored tool output would slow each
 * write; `ProjectionStore.getSkillUses` repeats this condition and then checks the call itself.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE INDEX IF NOT EXISTS orchestration_v2_projection_turn_items_skill_idx
    ON orchestration_v2_projection_turn_items(thread_id, ordinal)
    WHERE type IN ('dynamic_tool', 'command_execution')
      AND (instr(payload_json, 'SKILL.md') > 0
        OR instr(payload_json, '"toolName":"Skill"') > 0
        OR instr(payload_json, '"toolName":"skill"') > 0)
  `;
});
