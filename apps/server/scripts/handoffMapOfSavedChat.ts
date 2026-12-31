// oxlint-disable effecttsgo/node-builtin-import -- a plain script that opens a file before any Effect runs
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { ThreadId } from "@concordia/contracts";
import { handoffMapFacts, renderHandoffMap } from "@concordia/provider-core/server/handoffMap";
import * as NodeSqliteClient from "@concordia/shared/nodeSqliteClient";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ContextHandoffService from "../src/orchestration-v2/ContextHandoffService.ts";
import { contextBoundaryOrdinal } from "../src/orchestration-v2/contextBoundary.ts";
import * as HandoffMapState from "../src/orchestration-v2/HandoffMapState.ts";
import { historyRedaction } from "../src/orchestration-v2/historyRedaction.ts";
import { saysSettled, sentencesOf } from "../src/orchestration-v2/passageRanking.ts";
import * as ProjectionStore from "../src/orchestration-v2/ProjectionStore.ts";
import * as GitVcsDriver from "../src/vcs/GitVcsDriver.ts";

/**
 * A read-only open of a database in WAL mode still creates the files beside it. Without unfinished
 * writes the file opens as one that nobody changes; with some that no process has open, a copy does.
 */
function openable(db: string) {
  const file = NodePath.resolve(db);
  if (!NodeFS.existsSync(file)) throw new Error(`There is no database at ${file}.`);
  const nothingToRemove = () => {};
  const wal = `${file}-wal`;
  if (!NodeFS.existsSync(wal) || NodeFS.statSync(wal).size === 0)
    return {
      filename: `${NodeURL.pathToFileURL(file).href}?immutable=1`,
      remove: nothingToRemove,
    };
  if (NodeFS.existsSync(`${file}-shm`)) return { filename: file, remove: nothingToRemove };
  const folder = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "handoff-map-"));
  const copy = NodePath.join(folder, "state.sqlite");
  NodeFS.copyFileSync(file, copy);
  NodeFS.copyFileSync(wal, `${copy}-wal`);
  return { filename: copy, remove: () => NodeFS.rmSync(folder, { recursive: true }) };
}

const readMap = Effect.fn("readMap")(function* (threadId: ThreadId, throughTurn?: number) {
  const store = yield* ProjectionStore.ProjectionStoreV2;
  const state = yield* HandoffMapState.make;
  const { thread, runs, providerThreads, providerTurns } = yield* store.getThreadRecords(threadId, [
    "runs",
    "providerThreads",
    "providerTurns",
  ]);
  const started = runs.filter(
    (run) => run.status !== "queued" && run.ordinal <= (throughTurn ?? Infinity),
  );
  const history = yield* store.getTurnStartHistory(threadId);
  // As the server covers a chat for a fresh session: nothing from before the last /clear.
  const boundary = contextBoundaryOrdinal({ runs: started, turnItems: history });
  const covered = started.filter((run) => run.ordinal >= boundary && run.status !== "rolled_back");
  const coveredIds = new Set(covered.map((run) => run.id));
  const last = covered.at(-1);
  if (last === undefined) return yield* Effect.die(new Error("No turn to cover in this chat."));
  const inherited =
    boundary === 0 ? yield* ContextHandoffService.readInheritedHandoffItems(store, thread) : [];
  const facts = handoffMapFacts({
    sourceThreadId: threadId,
    fromProviderInstanceId: last.providerInstanceId,
    items: [
      ...inherited,
      ...history.filter((item) =>
        item.runId === null ? boundary === 0 : coveredIds.has(item.runId),
      ),
    ],
    runs: covered,
    redact: historyRedaction,
    settledIn: (text) => sentencesOf(text).filter(saysSettled),
  });
  const live = yield* state.read({
    thread,
    runs,
    // The folder may have moved on, or be on another computer.
    cwd: null,
    facts,
    fromTurn: Math.max(1, boundary),
  });
  const account = `${last.providerInstanceId}, model ${last.modelSelection.model}`;
  return renderHandoffMap({
    facts,
    live: {
      ...live,
      chat: thread.title.replace(/\s+/gu, " ").trim(),
      from: account,
      to: account,
      git: { missing: "not read from a saved chat" },
      reason:
        "printed from the saved chat; tasks, board and open items are as they were saved last",
    },
    budget: Infinity,
    window:
      providerTurns.findLast((turn) => turn.tokenUsage?.maxTokens != null)?.tokenUsage?.maxTokens ??
      providerThreads.findLast((source) => source.contextUsage?.maxTokens !== undefined)
        ?.contextUsage?.maxTokens,
    finish: (text) => text,
  })!.text;
});

/** The map a fresh session of a saved chat would get after its last turn, or after `throughTurn`. */
export async function mapOfSavedChat(input: {
  readonly db: string;
  readonly thread: string;
  readonly throughTurn: number | undefined;
}): Promise<string> {
  const { filename, remove } = openable(input.db);
  const layerSavedChat = Layer.mergeAll(
    ProjectionStore.layer.pipe(
      Layer.provide(NodeSqliteClient.layer({ filename, readonly: true })),
      Layer.provide(NodeCrypto.layerDigest),
    ),
    Layer.mock(GitVcsDriver.GitVcsDriver)({}),
  );
  try {
    return await readMap(ThreadId.make(input.thread), input.throughTurn).pipe(
      Effect.provide(layerSavedChat),
      Effect.runPromise,
    );
  } finally {
    remove();
  }
}
