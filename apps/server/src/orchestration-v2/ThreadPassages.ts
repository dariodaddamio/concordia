import {
  type BoardEntry,
  OrchestrationV2TurnItemJson,
  type OrchestrationV2TurnItem,
  type OrchestratorMcpThreadPassage,
  type RunId,
  type ThreadId,
  type TurnItemId,
} from "@concordia/contracts";
import { sideEffectOf } from "@concordia/provider-core/server/handoffMap";
import { expandAssistantCitationsForProvider } from "@concordia/shared/assistantCitations";
import * as NodeSqliteClient from "@concordia/shared/nodeSqliteClient";
import { questionAnswerEntries } from "@concordia/shared/questionAnswers";
import * as Effect from "effect/Effect";
import * as RcRef from "effect/RcRef";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { toolActsOutside } from "./HandoffMapState.ts";
import { historyRedaction, safeParts } from "./historyRedaction.ts";
import {
  cutPieces,
  PAUSE,
  type RankedText,
  rankedText,
  rankPassages,
  rankSettled,
  saysSettled,
  sentencesOf,
  Vocabulary,
} from "./passageRanking.ts";
import { ProjectionStoreReadError, type ProjectionStoreV2Error } from "./ProjectionStore.ts";

export interface ThreadPassagesInput {
  readonly threadId: ThreadId;
  readonly query: string;
  /** The turn that searches: its own messages would only find themselves. */
  readonly withoutMessagesOf?: RunId | undefined;
}

export interface ThreadPassagesResult {
  readonly passages: ReadonlyArray<OrchestratorMcpThreadPassage>;
  /** What the owner refused, ruled or put on hold, and what is done already. */
  readonly settled: ReadonlyArray<OrchestratorMcpThreadPassage>;
}

interface VisibleRow {
  readonly sourceThreadId: ThreadId;
  readonly sourceItemId: TurnItemId;
  readonly visibility: "local" | "inherited" | "synthetic";
  readonly item: Pick<OrchestrationV2TurnItem, "type" | "status" | "runId">;
}

/** A piece of one item, as it is kept: redacted, with its words counted. */
interface Piece extends RankedText {
  readonly by: string;
  readonly text: string;
  /** Where a later piece of a long text starts in it. */
  readonly offset?: number;
}
interface Line extends Piece {
  readonly weight: number;
}
interface Entry {
  readonly version: string;
  readonly pieces: ReadonlyArray<Piece>;
  readonly lines: ReadonlyArray<Line>;
  readonly chars: number;
}
interface Chat {
  readonly entries: ReadonlyMap<string, Entry>;
  readonly vocabulary: Vocabulary;
  readonly chars: number;
}

const PASSAGES_CHARS = 3_000;
const SETTLED_CHARS = 1_600;
/** Below this a cut passage says too little to be worth its place. */
const CUT_PASSAGE_MIN = 250;

const COMMAND_HEAD = 450;
const OUTPUT_TAIL = 400;
/** Read around both, so that a credential is seen whole before the cut. */
const COMMAND_READ = 4_000;
const TOOL_INPUT_READ = 1_000;
const TOOL_INPUT_CHARS = 300;
/** A longer message is a pasted file or log; its rest is still there for thread_read. */
const MESSAGE_READ = 400_000;

const OWNER = 1.3;
const ANSWER = 1.4;

const KEPT_CHATS = 4;
const KEPT_CHARS = 32_000_000;
const ITEMS_AT_ONCE = 100;
const ROWS_AT_ONCE = 1_000;
/** Characters indexed before other work of the server gets its turn. */
const CHARS_AT_ONCE = 16_000;

const SEARCHED_TYPES: ReadonlySet<OrchestrationV2TurnItem["type"]> = new Set([
  "user_message",
  "assistant_message",
  "proposed_plan",
  "notification",
  "user_input_request",
  "command_execution",
  "dynamic_tool",
  "error",
]);

const DELETES =
  /(?:^|[;&|]\s*|\bsudo\s+)rm\s|\bgit\s+(?:branch\s+-[dD]|tag\s+-d|worktree\s+remove)\b|\b(?:drop\s+(?:table|database|index|column)|delete\s+from|truncate\s+table)\b|\bgh\s+\w+\s+delete\b|\b(?:docker|podman)\s+(?:\w+\s+)?(?:rm|prune)\b/iu;

const Body = Schema.fromJsonString(
  Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("command"),
      input: Schema.String,
      output: Schema.NullOr(Schema.String),
      exitCode: Schema.NullOr(Schema.Number),
      status: Schema.String,
    }),
    Schema.Struct({
      kind: Schema.Literal("tool"),
      name: Schema.NullOr(Schema.String),
      input: Schema.NullOr(Schema.String),
      status: Schema.String,
    }),
    Schema.Struct({ kind: Schema.Literal("item"), item: OrchestrationV2TurnItemJson }),
  ]),
);

const authorOf = (item: Extract<OrchestrationV2TurnItem, { type: "user_message" }>) => {
  if (item.linkedSender !== undefined)
    return `agent in chat ${item.linkedSender.threadId} on a linked computer`;
  if (item.senderThreadId !== undefined) return `agent in chat ${item.senderThreadId}`;
  if (item.scheduledTaskId !== undefined) return "scheduled task";
  if (item.creationSource === "provider") return "program";
  if (item.createdBy === "agent") return "another agent";
  return item.createdBy === "system" ? "Concordia" : "user";
};

interface Spoken {
  readonly by: string;
  readonly text: string;
  /** Set when every sentence counts as settled, and how much. */
  readonly weight?: number;
}

function spokenIn(item: OrchestrationV2TurnItem): ReadonlyArray<Spoken> {
  switch (item.type) {
    case "user_message": {
      if (item.idleCompaction !== undefined) return [];
      const by = authorOf(item);
      const text = expandAssistantCitationsForProvider(item.text);
      return [{ by, text, ...(by === "user" ? { weight: OWNER } : {}) }];
    }
    case "assistant_message":
      return [{ by: "agent", text: item.text }];
    case "proposed_plan":
      return [{ by: "agent, a plan", text: item.markdown }];
    case "notification":
      return [{ by: "program", text: [item.summary, item.detail ?? ""].join("\n") }];
    case "error":
      return [{ by: "program, an error", text: item.failure.message }];
    case "user_input_request":
      return item.questionAnswer === undefined
        ? []
        : questionAnswerEntries(item.questionAnswer, item.questions).map((entry) => ({
            by: "user, answer to a question",
            text: `${entry.question ?? "A question"} -> ${entry.skipped ? "left open on purpose" : entry.text.trim() || "none of the options"}`,
            weight: ANSWER,
          }));
    default:
      return [];
  }
}

const asJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const oneLine = (text: string, max: number) => {
  const flat = text.replace(/\s+/gu, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 3).toWellFormed()}...` : flat;
};

export const makeThreadPassages = Effect.fn("makeThreadPassages")(function* (reads: {
  readonly index: (
    threadId: ThreadId,
  ) => Effect.Effect<
    { readonly visible: ReadonlyArray<VisibleRow>; readonly threadIds: ReadonlyArray<ThreadId> },
    ProjectionStoreV2Error
  >;
  readonly board: (
    threadId: ThreadId,
  ) => Effect.Effect<ReadonlyArray<BoardEntry>, ProjectionStoreV2Error>;
}) {
  const sql = yield* SqlClient.SqlClient;
  const decodeBody = Schema.decodeUnknownEffect(Body);
  const encodeIds = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)));
  // Kept between the searches of one agent, then dropped: nothing of it is written to disk.
  const kept = yield* RcRef.make({
    acquire: Effect.sync(() => new Map<ThreadId, Chat>()),
    idleTimeToLive: "5 minutes",
  });

  const keyOf = (row: Pick<VisibleRow, "sourceThreadId" | "sourceItemId">) =>
    `${row.sourceThreadId}\n${row.sourceItemId}`;

  /** What is visible now, and the bodies that are not indexed yet, from one state of the database. */
  const read = Effect.fn("ThreadPassages.read")(function* (
    threadId: ThreadId,
    known: ReadonlyMap<string, Entry>,
  ) {
    const index = yield* reads.index(threadId);
    const rows = index.visible.flatMap((row, position) =>
      SEARCHED_TYPES.has(row.item.type) && row.visibility !== "synthetic"
        ? [{ ...row, position }]
        : [],
    );
    const threads = yield* encodeIds(index.threadIds);
    const ordinals = new Map(
      (yield* sql<{ run_id: string; ordinal: number }>`
        SELECT run_id, ordinal FROM orchestration_v2_projection_runs
        WHERE thread_id IN (SELECT value FROM json_each(${threads}))`).map((run) => [
        run.run_id,
        run.ordinal,
      ]),
    );
    const versions = new Map(
      (yield* sql<{ thread_id: string; turn_item_id: string; version: string }>`
        SELECT thread_id, turn_item_id, status || ' ' || updated_at AS version
        FROM orchestration_v2_projection_turn_items
        WHERE thread_id IN (SELECT value FROM json_each(${threads}))
          AND type IN ${sql.in([...SEARCHED_TYPES])}`).map((row) => [
        `${row.thread_id}\n${row.turn_item_id}`,
        row.version,
      ]),
    );
    const stale = rows.filter((row) => {
      const key = keyOf(row);
      return known.get(key)?.version !== versions.get(key);
    });
    const bodies: Array<{ readonly key: string; readonly version: string; readonly body: string }> =
      [];
    for (let from = 0; from < stale.length; from += ITEMS_AT_ONCE) {
      const ids = yield* encodeIds(
        stale.slice(from, from + ITEMS_AT_ONCE).map((row) => row.sourceItemId),
      );
      // Output of a command can be megabytes, so only its end leaves the database.
      const found = yield* sql<{ thread_id: string; turn_item_id: string; body: string }>`
        SELECT thread_id, turn_item_id, CASE type
          WHEN 'command_execution' THEN json_object('kind', 'command',
            'input', substr(json_extract(payload_json, '$.input'), 1, ${COMMAND_READ}),
            'output', substr(json_extract(payload_json, '$.output'), -${sql.literal(String(COMMAND_READ))}),
            'exitCode', json_extract(payload_json, '$.exitCode'), 'status', status)
          WHEN 'dynamic_tool' THEN json_object('kind', 'tool',
            'name', json_extract(payload_json, '$.toolName'),
            'input', substr(json_extract(payload_json, '$.input'), 1, ${TOOL_INPUT_READ}),
            'status', status)
          ELSE json_object('kind', 'item', 'item', json(payload_json)) END AS body
        FROM orchestration_v2_projection_turn_items
        WHERE turn_item_id IN (SELECT value FROM json_each(${ids}))`;
      for (const row of found) {
        const key = `${row.thread_id}\n${row.turn_item_id}`;
        bodies.push({ key, version: versions.get(key) ?? "", body: row.body });
      }
    }
    return { rows, ordinals, bodies, board: yield* reads.board(threadId) };
  });

  const entryOf = Effect.fnUntraced(function* (
    vocabulary: Vocabulary,
    { version, body }: { readonly version: string; readonly body: string },
    pause: (chars: number) => Effect.Effect<void>,
  ) {
    const pieces: Piece[] = [];
    const lines: Line[] = [];
    let chars = 0;
    const add = <T extends { readonly text: string }>(piece: T) => {
      chars += piece.text.length;
      return { ...piece, ...rankedText(vocabulary, piece.text) };
    };
    const done = (by: string, text: string) => lines.push(add({ by, text, weight: 1 }));
    // A row of another version must not take the rest of the chat with it.
    const decoded = yield* decodeBody(body).pipe(Effect.orElseSucceed(() => null));
    if (decoded === null) return { version, pieces, lines, chars } satisfies Entry;
    yield* pause(body.length);
    if (decoded.kind === "command") {
      const result = decoded.exitCode === null ? decoded.status : `exit code ${decoded.exitCode}`;
      const command = historyRedaction.command(decoded.input);
      const output = historyRedaction.output(decoded.input, decoded.output ?? "").trim();
      const text = [
        `$ ${command.slice(0, COMMAND_HEAD)}`,
        result,
        ...(output === "" ? [] : [output.slice(-OUTPUT_TAIL)]),
      ].join("\n");
      pieces.push(add({ by: "command", text: text.toWellFormed() }));
      const effect = sideEffectOf(decoded.input) ?? (DELETES.test(decoded.input) ? "delete" : null);
      if (effect !== null)
        done(`command, ${effect}`, `${oneLine(command, TOOL_INPUT_CHARS)} (${result})`);
    } else if (decoded.kind === "tool") {
      if (decoded.name !== null && toolActsOutside(decoded.name))
        done(
          "tool",
          `${decoded.name} ${oneLine(historyRedaction.command(decoded.input ?? ""), TOOL_INPUT_CHARS)} (${decoded.status})`,
        );
    } else {
      for (const { by, text, weight } of spokenIn(decoded.item)) {
        let safe = "";
        for (const part of safeParts(text.slice(0, MESSAGE_READ))) {
          safe += part;
          yield* pause(part.length);
        }
        safe = safe.trim();
        if (safe === "") continue;
        for (const piece of cutPieces(safe)) {
          pieces.push(
            add({ by, text: piece.text, ...(piece.start === 0 ? {} : { offset: piece.start }) }),
          );
          yield* pause(piece.text.length);
        }
        // An answer needs its question beside it.
        for (const sentence of weight === ANSWER ? [oneLine(safe, 600)] : sentencesOf(safe)) {
          if (weight === undefined && !saysSettled(sentence)) continue;
          lines.push(add({ by, text: sentence, weight: weight ?? 1 }));
          yield* pause(sentence.length);
        }
      }
    }
    return { version, pieces, lines, chars } satisfies Entry;
  });

  const search = Effect.fn("ThreadPassages.search")(
    function* (input: ThreadPassagesInput) {
      const chats = yield* RcRef.get(kept);
      const before = chats.get(input.threadId);
      const { rows, ordinals, bodies, board } = yield* sql
        .withTransaction(read(input.threadId, before?.entries ?? new Map()))
        .pipe(NodeSqliteClient.readOnly);

      let since = 0;
      const pause = (chars: number) => {
        since += chars;
        if (since < CHARS_AT_ONCE) return Effect.void;
        since = 0;
        return Effect.yieldNow;
      };
      const vocabulary = before?.vocabulary ?? new Vocabulary();
      const fresh = new Map<string, Entry>();
      for (const body of bodies) fresh.set(body.key, yield* entryOf(vocabulary, body, pause));

      const entries = new Map<string, Entry>();
      let chars = 0;
      // Turns are counted as shown, since a fork numbers its own from one again.
      let turnsShown = 0;
      let lastRun: RunId | null | undefined;
      type Placed<P> = P & {
        readonly turn: number;
        readonly ordinal: number | null;
        readonly row: (typeof rows)[number] | undefined;
      };
      const passages: Array<Placed<Piece>> = [];
      const lines: Array<Placed<Line>> = [];
      const turnOfRun = new Map<string, number>();
      for (const [index, row] of rows.entries()) {
        if (index % ROWS_AT_ONCE === ROWS_AT_ONCE - 1) yield* Effect.yieldNow;
        const key = keyOf(row);
        const entry = fresh.get(key) ?? before?.entries.get(key);
        if (entry === undefined) continue;
        entries.set(key, entry);
        chars += entry.chars;
        const { runId } = row.item;
        if (runId === null ? row.item.type === "user_message" : runId !== lastRun) turnsShown += 1;
        lastRun = runId;
        if (runId !== null) turnOfRun.set(runId, turnsShown);
        if (
          runId !== null &&
          runId === input.withoutMessagesOf &&
          row.item.type !== "command_execution"
        )
          continue;
        const place = {
          turn: turnsShown,
          ordinal: runId === null ? null : (ordinals.get(runId) ?? null),
          row,
        };
        for (const piece of entry.pieces) passages.push({ ...piece, ...place });
        for (const line of entry.lines) lines.push({ ...line, ...place });
      }
      // An entry of a turn that was rolled back stays on the board, but is no longer in the chat.
      for (const entry of board) {
        const runId = entry.answer?.runId;
        const turn = runId === undefined ? undefined : turnOfRun.get(runId);
        if (entry.removedAt !== undefined || runId === undefined || turn === undefined) continue;
        const text = oneLine(
          historyRedaction.text(
            `${entry.text}${entry.answer?.text === undefined ? "" : ` -> ${entry.answer.text}`}`,
          ),
          600,
        );
        lines.push({
          by: entry.kind === "decision" ? "board, decided" : "board, answered",
          text,
          ...rankedText(vocabulary, text),
          weight: entry.kind === "decision" ? ANSWER : 1,
          turn,
          ordinal: ordinals.get(runId) ?? null,
          row: undefined,
        });
      }

      chats.delete(input.threadId);
      if (chars <= KEPT_CHARS) {
        chats.set(input.threadId, { entries, vocabulary, chars });
        let total = [...chats.values()].reduce((sum, chat) => sum + chat.chars, 0);
        for (const [threadId, chat] of chats) {
          if (chats.size <= KEPT_CHATS && total <= KEPT_CHARS) break;
          chats.delete(threadId);
          total -= chat.chars;
        }
      }

      const shown = ({ by, text, offset, ordinal, row }: Placed<Piece>) => ({
        turn: ordinal,
        by,
        ...(row === undefined ? {} : { afterPosition: row.position - 1 }),
        ...(row?.visibility === "inherited" ? { fromParent: true as const } : {}),
        ...(offset === undefined || row === undefined
          ? {}
          : { itemId: row.sourceItemId, textOffset: offset }),
        text,
      });
      yield* Effect.yieldNow;
      const found = yield* fitting(
        rankPassages({ query: input.query, passages, vocabulary }),
        shown,
        PASSAGES_CHARS,
      );
      const settled = yield* fitting(
        rankSettled({ query: input.query, lines, vocabulary }),
        shown,
        SETTLED_CHARS,
      );
      return { passages: found, settled } satisfies ThreadPassagesResult;
    },
    Effect.scoped,
    (effect, { threadId }) =>
      effect.pipe(
        Effect.mapError((cause) =>
          cause._tag === "SqlError" || cause._tag === "SchemaError"
            ? new ProjectionStoreReadError({ threadId, cause })
            : cause,
        ),
      ),
  );
  return search;
});

/** The best that fit into `max` characters of the answer; the last one may be cut. */
const fitting = Effect.fnUntraced(function* <P>(
  ranked: Iterable<P | typeof PAUSE>,
  shown: (piece: P) => OrchestratorMcpThreadPassage,
  max: number,
) {
  const taken: OrchestratorMcpThreadPassage[] = [];
  let room = max;
  for (const piece of ranked) {
    if (piece === PAUSE) {
      yield* Effect.yieldNow;
      continue;
    }
    const passage = shown(piece);
    const size = asJson(passage).length + 1;
    if (size <= room) {
      taken.push(passage);
      room -= size;
      continue;
    }
    const chars = passage.text.length - (size - room) - 3;
    if (chars >= CUT_PASSAGE_MIN)
      taken.push({ ...passage, text: `${passage.text.slice(0, chars).toWellFormed()}...` });
    break;
  }
  return taken;
});
