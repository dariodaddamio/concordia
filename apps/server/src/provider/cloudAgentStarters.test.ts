import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import * as Sqlite from "../persistence/Sqlite.ts";
import { makeCloudAgentStarters } from "./cloudAgentStarters.ts";

const thread = Effect.fnUntraced(function* (id: string, title: string, parent?: string) {
  const sql = yield* SqlClient.SqlClient;
  const lineage = { relationshipToParent: parent ? "subagent" : null, rootThreadId: parent ?? id };
  yield* sql`INSERT INTO orchestration_v2_projection_threads
    (thread_id, project_id, title, default_provider, runtime_mode, interaction_mode, created_at, updated_at, payload_json)
    VALUES (${id}, 'project', ${title}, 'claudeAgent', 'full-access', 'default', '', '', ${JSON.stringify({ lineage })})`;
});
const call = Effect.fnUntraced(function* (threadId: string, action: string, schedule: string) {
  const sql = yield* SqlClient.SqlClient;
  const id = `${threadId}:${action}:${schedule}`;
  const payload = {
    type: "dynamic_tool",
    status: "completed",
    toolName: "RemoteTrigger",
    input: { action },
    output: { status: 200, json: JSON.stringify({ trigger: { id: schedule } }) },
  };
  yield* sql`INSERT INTO orchestration_v2_projection_turn_items
    (turn_item_id, thread_id, ordinal, type, status, updated_at, payload_json)
    VALUES (${id}, ${threadId}, 1, 'dynamic_tool', 'completed', '2100-01-01T00:00:00Z', ${JSON.stringify(payload)})`;
  yield* sql`INSERT INTO orchestration_events
    (event_id, aggregate_kind, stream_id, stream_version, event_type, occurred_at, actor_kind, payload_json, metadata_json, application_event_version)
    VALUES (${id}, 'thread', ${threadId}, (SELECT COUNT(*) FROM orchestration_events), 'turn-item.updated', '', 'provider', ${JSON.stringify(payload)}, '{}', 2)`;
});

it.effect("names the chat that started a cloud agent, also through a helper", () =>
  Effect.gen(function* () {
    yield* thread("captain", "Captain");
    yield* thread("helper", "Start three jobs", "captain");
    yield* thread("reader", "Only looked");
    yield* call("captain", "create", "trig_byCaptain1");
    yield* call("helper", "create", "trig_byHelper11");
    yield* call("reader", "get", "trig_byNobody11");
    const { startersOf } = yield* makeCloudAgentStarters;
    const ids = ["trig_byCaptain1", "trig_byHelper11", "trig_byNobody11"];
    assert.deepEqual(
      [...(yield* startersOf(ids))].map(([id, chat]) => [id, chat.title]),
      [
        ["trig_byCaptain1", "Captain"],
        ["trig_byHelper11", "Captain"],
      ],
    );

    yield* call("reader", "create", "trig_startedLater");
    assert.equal(
      (yield* startersOf(["trig_startedLater"])).get("trig_startedLater")?.title,
      "Only looked",
    );
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);
