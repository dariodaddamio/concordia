#!/usr/bin/env node

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeSqliteClient from "@concordia/shared/nodeSqliteClient";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { Command, Flag } from "effect/cli";

const FOLLOWING_TURNS = 10;
const UNKNOWN = "unknown";

export class HandoffComparisonError extends Schema.TaggedError<HandoffComparisonError>()(
  "HandoffComparisonError",
  { message: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {}

type Tokens = number | null;

interface TurnRow {
  readonly threadId: string;
  readonly runOrdinal: number;
  readonly driver: string | null;
  readonly model: string | null;
  readonly contextTokens: Tokens;
  readonly readTokens: Tokens;
  readonly writtenTokens: Tokens;
  readonly outputTokens: Tokens;
  readonly toolCalls: number;
}

interface EventRow {
  readonly at: string;
  readonly threadId: string;
  /** The first turn after a switch; for a compaction, the turn it happened in. */
  readonly runOrdinal: number;
  readonly version: string | null;
  readonly way: string | null;
  readonly hasMap: number;
  readonly hasSettled: number;
  /** Null when the row that shows the sent map is gone. */
  readonly hasBrief: number | null;
  readonly limitTokens: Tokens;
  readonly mapTokens: Tokens;
  readonly beforeTokens: Tokens;
}

/** Before 1.1.0 no row says how it was made. What was kept with it does, as far as it goes. */
function wayOf(event: EventRow): string {
  if (event.hasMap === 0 || event.mapTokens === null) return "messages, no map";
  if (event.way !== null) return event.way;
  if (event.hasSettled === 0) return "map-0.4.0";
  if (event.hasBrief === null) return UNKNOWN;
  return event.hasBrief === 1 ? "map-1.0-brief" : "map-1.0";
}

// Every query names the columns it needs, so no text of a chat ever leaves the database.
const readRows = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const turns = yield* sql<TurnRow>`
    SELECT turn.thread_id AS "threadId", run.ordinal AS "runOrdinal",
      json_extract(provider_thread.payload_json, '$.driver') AS "driver",
      COALESCE(json_extract(turn.payload_json, '$.model'),
        json_extract(run.payload_json, '$.modelSelection.model')) AS "model",
      json_extract(turn.payload_json, '$.tokenUsage.usedTokens') AS "contextTokens",
      json_extract(turn.payload_json, '$.turnTokenUsage.cachedInputTokens') AS "readTokens",
      json_extract(turn.payload_json, '$.turnTokenUsage.cacheCreationTokens') AS "writtenTokens",
      json_extract(turn.payload_json, '$.turnTokenUsage.outputTokens') AS "outputTokens",
      COALESCE(used.tool_calls, 0) AS "toolCalls"
    FROM orchestration_v2_projection_provider_turns AS turn
    JOIN orchestration_v2_projection_run_attempts AS attempt
      ON attempt.attempt_id = turn.run_attempt_id AND attempt.root_node_id = turn.node_id
    JOIN orchestration_v2_projection_runs AS run ON run.run_id = attempt.run_id
    LEFT JOIN orchestration_v2_projection_provider_threads AS provider_thread
      ON provider_thread.provider_thread_id = turn.provider_thread_id
    -- No index finds items by their provider turn, so they are counted in one pass.
    LEFT JOIN (
      SELECT item.provider_turn_id, COUNT(*) AS tool_calls
      FROM orchestration_v2_projection_turn_items AS item
      WHERE item.type IN
        ('command_execution', 'file_change', 'file_search', 'web_search', 'dynamic_tool')
      GROUP BY item.provider_turn_id
    ) AS used ON used.provider_turn_id = turn.provider_turn_id
    WHERE turn.started_at IS NOT NULL
    ORDER BY turn.thread_id, run.ordinal, attempt.attempt_ordinal, turn.ordinal
  `;
  const switches = yield* sql<EventRow>`
    SELECT json_extract(handoff.payload_json, '$.createdAt') AS "at",
      handoff.thread_id AS "threadId", run.ordinal AS "runOrdinal",
      json_extract(handoff.payload_json, '$.made.concordiaVersion') AS "version",
      json_extract(handoff.payload_json, '$.made.way') AS "way",
      json_type(handoff.payload_json, '$.map') IS NOT NULL AS "hasMap",
      json_type(handoff.payload_json, '$.map.settled') IS NOT NULL AS "hasSettled",
      (SELECT MAX(instr(json_extract(item.payload_json, '$.summary'),
          char(10) || '## Brief, written by ') > 0)
        FROM orchestration_v2_projection_turn_items AS item
        WHERE item.run_id = handoff.target_run_id AND item.type = 'handoff'
          AND json_extract(item.payload_json, '$.contextHandoffId') = handoff.context_handoff_id
          AND json_type(item.payload_json, '$.map') IS NOT NULL
      ) AS "hasBrief",
      json_extract(handoff.payload_json, '$.made.limitTokens') AS "limitTokens",
      json_extract(handoff.payload_json, '$.delivery.mapTokens') AS "mapTokens",
      NULL AS "beforeTokens"
    FROM orchestration_v2_projection_context_handoffs AS handoff
    JOIN orchestration_v2_projection_runs AS run ON run.run_id = handoff.target_run_id
    WHERE handoff.strategy = 'full_thread_summary'
      AND json_extract(handoff.payload_json, '$.delivery.status') IN ('injected', 'inline')
  `;
  const compactions = yield* sql<EventRow>`
    SELECT COALESCE(json_extract(item.payload_json, '$.completedAt'), item.updated_at) AS "at",
      item.thread_id AS "threadId", run.ordinal AS "runOrdinal", NULL AS "version",
      'compaction' AS "way", 0 AS "hasMap", 0 AS "hasSettled", 0 AS "hasBrief",
      NULL AS "limitTokens", NULL AS "mapTokens",
      json_extract(item.payload_json, '$.beforeTokenCount') AS "beforeTokens"
    FROM orchestration_v2_projection_turn_items AS item
    JOIN orchestration_v2_projection_runs AS run ON run.run_id = item.run_id
    WHERE item.type = 'compaction' AND item.status = 'completed'
  `;
  return { turns, switches, compactions };
});

const sum = (turns: ReadonlyArray<TurnRow>, value: (turn: TurnRow) => Tokens): Tokens => {
  let total = 0;
  for (const turn of turns) {
    const tokens = value(turn);
    if (tokens === null) return null;
    total += tokens;
  }
  return turns.length === 0 ? null : total;
};

const known = (turns: ReadonlyArray<TurnRow>, value: (turn: TurnRow) => Tokens): Tokens => {
  const values = turns.map(value).filter((tokens) => tokens !== null);
  return values.length === 0 ? null : values.reduce((total, tokens) => total + tokens, 0);
};

/** A turn that was tried again is one turn: it cost what all tries did, and ended as the last one. */
const joinTries = (tries: ReadonlyArray<TurnRow>): TurnRow => ({
  ...tries.at(-1)!,
  contextTokens: tries.findLast((turn) => turn.contextTokens !== null)?.contextTokens ?? null,
  readTokens: known(tries, (turn) => turn.readTokens),
  writtenTokens: known(tries, (turn) => turn.writtenTokens),
  outputTokens: known(tries, (turn) => turn.outputTokens),
  toolCalls: tries.reduce((total, turn) => total + turn.toolCalls, 0),
});

function compare({ turns, switches, compactions }: Effect.Success<typeof readRows>) {
  const byThread = new Map(
    [...Map.groupBy(turns, (turn) => turn.threadId)].map(([threadId, chat]) => [
      threadId,
      [...Map.groupBy(chat, (turn) => turn.runOrdinal).values()].map(joinTries),
    ]),
  );
  const measure = (event: EventRow, compaction: boolean) => {
    const chat = byThread.get(event.threadId) ?? [];
    const following = chat
      .filter((turn) =>
        // The rest of the turn that compacted cannot be told apart from what came before it.
        compaction ? turn.runOrdinal > event.runOrdinal : turn.runOrdinal >= event.runOrdinal,
      )
      .slice(0, FOLLOWING_TURNS);
    const before = chat.findLast(
      (turn) => turn.runOrdinal < event.runOrdinal && turn.contextTokens !== null,
    );
    const ran = compaction
      ? chat.find((turn) => turn.runOrdinal === event.runOrdinal)
      : following[0];
    return {
      at: event.at,
      way: compaction ? "compaction" : wayOf(event),
      version: event.version,
      model: `${ran?.driver ?? UNKNOWN} ${ran?.model ?? UNKNOWN}`,
      limit: event.limitTokens,
      before: event.beforeTokens ?? (compaction ? null : (before?.contextTokens ?? null)),
      map: event.mapTokens,
      first: following[0]?.contextTokens ?? null,
      turns: following.length,
      read: sum(following, (turn) => turn.readTokens),
      written: sum(following, (turn) => turn.writtenTokens),
      output: sum(following, (turn) => turn.outputTokens),
      steps: sum(following, (turn) => turn.toolCalls),
    };
  };
  return [
    ...switches.map((event) => measure(event, false)),
    ...compactions.map((event) => measure(event, true)),
  ].toSorted((left, right) => Date.parse(left.at) - Date.parse(right.at));
}

type Case = ReturnType<typeof compare>[number];

const number = (value: Tokens) => (value === null ? "-" : Math.round(value).toLocaleString("en"));

function table(
  headings: ReadonlyArray<string>,
  rows: ReadonlyArray<ReadonlyArray<string>>,
  textColumns: number,
): string {
  const widths = headings.map((heading, column) =>
    Math.max(heading.length, ...rows.map((row) => row[column]!.length)),
  );
  return [headings, ...rows]
    .map((row) =>
      row
        .map((cell, column) =>
          column < textColumns ? cell.padEnd(widths[column]!) : cell.padStart(widths[column]!),
        )
        .join("  ")
        .trimEnd(),
    )
    .join("\n");
}

const median = (values: ReadonlyArray<Tokens>): string => {
  const known = values.filter((value) => value !== null).toSorted((left, right) => left - right);
  if (known.length === 0) return "-";
  const middle = Math.floor(known.length / 2);
  const value = known.length % 2 === 1 ? known[middle]! : (known[middle - 1]! + known[middle]!) / 2;
  return `${number(value)} (${known.length})`;
};

function report(cases: ReadonlyArray<Case>): string {
  if (cases.length === 0) return "No switch to a fresh session and no compaction in this database.";
  const lines = table(
    [
      "date (UTC)",
      "way",
      "version",
      "provider and model",
      "limit",
      "before",
      "map",
      "first turn",
      "turns",
      "read",
      "written",
      "put out",
      "steps",
    ],
    cases.map((entry) => [
      entry.at.slice(0, 16).replace("T", " "),
      entry.way,
      entry.version ?? "-",
      entry.model,
      number(entry.limit),
      number(entry.before),
      number(entry.map),
      number(entry.first),
      String(entry.turns),
      number(entry.read),
      number(entry.written),
      number(entry.output),
      number(entry.steps),
    ]),
    4,
  );
  const medians = table(
    ["way", "cases", "before", "map", "first turn", "read", "written", "put out", "steps"],
    [...Map.groupBy(cases, (entry) => entry.way)].map(([way, group]) => {
      // A chat that ended after two turns would make its way look cheap.
      const whole = group.filter((entry) => entry.turns === FOLLOWING_TURNS);
      return [
        way,
        String(group.length),
        median(group.map((entry) => entry.before)),
        median(group.map((entry) => entry.map)),
        median(group.map((entry) => entry.first)),
        median(whole.map((entry) => entry.read)),
        median(whole.map((entry) => entry.written)),
        median(whole.map((entry) => entry.output)),
        median(whole.map((entry) => entry.steps)),
      ];
    }),
    1,
  );
  return [
    lines,
    "",
    `Median for each way, and in brackets how many cases had the number. Read, written, put out and steps count only cases with all ${FOLLOWING_TURNS} turns.`,
    medians,
    "",
    "None of this shows whether the agent remembered well. See --help.",
  ].join("\n");
}

export const handoffComparison = Effect.fn("handoffComparison")(function* (db: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.resolve(db);
  if (!(yield* fs.exists(file)))
    return yield* new HandoffComparisonError({ message: `There is no database at ${file}.` });
  const wal = yield* fs.stat(`${file}-wal`).pipe(
    Effect.map((info) => Number(info.size)),
    Effect.orElseSucceed(() => 0),
  );
  // SQLite creates files beside a database it opens for reading, unless told that nobody writes.
  if (wal > 0 && !(yield* fs.exists(`${file}-shm`)))
    return yield* new HandoffComparisonError({
      message: `${file} has changes that were not written into it yet. Start Concordia once and quit it, then try again.`,
    });
  const url = yield* path.toFileUrl(file);
  return yield* readRows.pipe(
    Effect.provide(
      NodeSqliteClient.layer({
        filename: wal > 0 ? file : `${url.href}?immutable=1`,
        readonly: true,
      }),
    ),
    Effect.mapError(
      (cause) => new HandoffComparisonError({ message: `Could not read ${file}.`, cause }),
    ),
    Effect.map((rows) => report(compare(rows))),
  );
});

const command = Command.make(
  "handoff-comparison",
  {
    db: Flag.String("db").pipe(
      Flag.withDescription(
        "Path of a statev2.sqlite, such as ~/.concordia/userdata/statev2.sqlite.",
      ),
    ),
  },
  ({ db }) => handoffComparison(db).pipe(Effect.flatMap(Console.log)),
).pipe(
  Command.withDescription(
    [
      "Compare the ways a chat went on when its context was full, from the numbers Concordia stored on this computer.",
      "It opens the database read-only, needs no server, calls no model, sends nothing and prints no text of a chat.",
      "",
      "One line for each switch to a fresh session and each compaction:",
      `  before       tokens in the context before it`,
      `  map          size of the map, as Concordia estimated it`,
      `  first turn   tokens in the context after the first turn that followed`,
      `  read, written, put out   tokens read from the cache, written to it and put out in the next ${FOLLOWING_TURNS} turns`,
      `  steps        tool calls saved for those turns, since nobody stores how often a model was asked`,
      `  -            the provider does not report it, or nothing was stored`,
      "",
      "Ways: compaction, map-0.4.0, map-1.0, map-1.0-brief, and from 1.1.0 on the name stored with the switch. 'unknown': it cannot be told whether a brief was sent. 'messages, no map': the chat's newest messages were sent instead.",
      "",
      "What these numbers cannot show:",
      "  - Whether the agent remembered well: forgotten rules, work done twice or wrong answers cost no extra line here.",
      "  - Which way is better. Chats, models and tasks differ, and nobody chose the ways by chance. A few cases say nothing.",
      "  - What a brief cost to write, or what a compaction itself cost.",
      "  - Money or how much of a limit was used. Reading, writing and putting out have different prices.",
      "  - The rest of the turn in which a compaction happened. Counting starts with the turn after it.",
      `  - A switch within the next ${FOLLOWING_TURNS} turns is counted in both lines.`,
    ].join("\n"),
  ),
);

if (import.meta.main) {
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
