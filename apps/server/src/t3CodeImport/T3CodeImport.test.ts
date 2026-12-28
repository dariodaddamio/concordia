// oxlint-disable effecttsgo/node-builtin-import -- compares T3 Code's folder byte by byte, and holds a second SQLite connection.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { type ChatAttachment, ProviderInstanceId, RunId, ThreadId } from "@concordia/contracts";
import * as IdAllocator from "@concordia/provider-core/server/IdAllocator";
import * as HostProcess from "@concordia/shared/HostProcess";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as T3CodeHome from "../../testkit/T3CodeHome.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as Keybindings from "../keybindings.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as EventStore from "../orchestration-v2/EventStore.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ServerSettings from "../serverSettings.ts";
import { tryCopyLiveDatabase } from "./copyLiveDatabase.ts";
import * as T3CodeImport from "./T3CodeImport.ts";

const now = DateTime.makeUnsafe("2026-11-20T09:00:00.000Z");

const layerConcordia = (baseDir: string) => {
  const stores = Layer.mergeAll(
    EventStore.layer,
    ProjectionStore.layer,
    ProjectStore.layer,
    IdAllocator.layer,
  ).pipe(Layer.provideMerge(SqlitePersistence.layerConfig));
  return T3CodeImport.layer.pipe(
    Layer.provideMerge(EventSink.layer),
    Layer.provideMerge(Layer.mergeAll(ServerSettings.layer, Keybindings.layer)),
    Layer.provide(ServerSecretStore.layer),
    Layer.provide(ManagedPolicy.layerTest()),
    Layer.provideMerge(stores),
    Layer.provideMerge(ServerConfig.layerTest(baseDir, `${baseDir}/.concordia`)),
    Layer.provideMerge(NodeCrypto.layer),
  );
};

/** A home folder with a T3 Code that has its database open, and a Concordia beside it. */
const withBothApps = <A, E>(
  test: (home: {
    readonly dir: string;
    readonly t3Code: string;
    readonly concordia: string;
  }) => Effect.Effect<
    A,
    E,
    Layer.Success<ReturnType<typeof layerConcordia>> | NodeServices.NodeServices
  >,
) =>
  Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(
      Effect.sync(() =>
        NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-import-"))),
      ),
      (path) => Effect.sync(() => NodeFS.rmSync(path, { recursive: true, force: true })),
    );
    return yield* test({
      dir,
      t3Code: `${dir}/.t3/userdata`,
      concordia: `${dir}/.concordia/userdata`,
    }).pipe(
      Effect.provide(layerConcordia(dir), { local: true }),
      Effect.provideService(HostProcess.HomeDirectory, dir),
      Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({}))),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

const inT3Code = <A, E, R>(stateDir: string, effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.provide(T3CodeHome.layerDatabase(stateDir), { local: true }));

const input = { clientSettings: true };

const importAll = Effect.gen(function* () {
  const service = yield* T3CodeImport.T3CodeImport;
  const events = Array.from(yield* Stream.runCollect(service.run(input)));
  const last = events.at(-1);
  if (last?.type !== "finished") return assert.fail("The import did not report a result.");
  return last;
});

const chatRows = (sql: SqlClient.SqlClient) => sql<{
  readonly id: string;
  readonly archived: number;
  readonly settled: string | null;
}>`
    SELECT thread_id AS id, archived_at IS NOT NULL AS archived,
      json_extract(payload_json, '$.settledOverride') AS settled
    FROM orchestration_v2_projection_threads WHERE deleted_at IS NULL ORDER BY thread_id
  `;

/** Every file with its bytes and times, so a touched one shows as well as a changed one. */
const fingerprint = (root: string) =>
  (NodeFS.readdirSync(root, { recursive: true, withFileTypes: true }) as Array<NodeFS.Dirent>)
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const file = NodePath.join(entry.parentPath, entry.name);
      const { mtimeNs } = NodeFS.statSync(file, { bigint: true });
      return [NodePath.relative(root, file), mtimeNs, NodeFS.readFileSync(file).toString("base64")];
    })
    .toSorted(([left], [right]) => String(left).localeCompare(String(right)));

const image = {
  type: "image",
  id: "chat-a-11111111-1111-4111-8111-111111111111",
  name: "plan.png",
  mimeType: "image/png",
  sizeBytes: 5,
} as ChatAttachment;

const seed = (home: { readonly dir: string; readonly t3Code: string }) =>
  Effect.gen(function* () {
    NodeFS.mkdirSync(`${home.dir}/shop`, { recursive: true });
    const shop = yield* T3CodeHome.addProject("project-shop", "Shop", `${home.dir}/shop`);
    const gone = yield* T3CodeHome.addProject("project-gone", "Gone", `${home.dir}/gone`);
    yield* T3CodeHome.addChat({
      id: "chat-a",
      projectId: shop,
      title: "Invoices",
      turns: [
        ["Export as CSV", "Done"],
        ["Use cents", "Changed"],
      ],
      attachments: [image],
    });
    yield* T3CodeHome.addChat({
      id: "chat-archived",
      projectId: shop,
      title: "Old",
      turns: [["Hello", "Hi"]],
      thread: { archivedAt: now },
    });
    yield* T3CodeHome.addChat({
      id: "chat-settled",
      projectId: gone,
      title: "Settled",
      turns: [["Hello", "Hi"]],
      thread: { settledOverride: "settled", settledAt: now },
    });
    yield* T3CodeHome.addChat({
      id: "chat-fork",
      projectId: shop,
      title: "Fork",
      turns: [["And now", "Next"]],
      thread: {
        forkedFrom: {
          type: "run",
          threadId: ThreadId.make("chat-a"),
          runId: RunId.make("run:chat-a:1"),
        },
        lineage: {
          parentThreadId: ThreadId.make("chat-a"),
          relationshipToParent: "fork",
          rootThreadId: ThreadId.make("chat-a"),
        },
      },
    });
    yield* T3CodeHome.addChat({
      id: "chat-busy",
      projectId: shop,
      title: "Busy",
      turns: [["Work on it", "Working"]],
      lastRun: "running",
    });
    yield* T3CodeHome.addChat({
      id: "chat-queued",
      projectId: shop,
      title: "Between two turns",
      turns: [
        ["First", "Done"],
        ["Then this", ""],
      ],
      lastRun: "queued",
    });
    yield* T3CodeHome.writeFiles(home.t3Code, {
      "server-runtime.json": JSON.stringify({ pid: process.pid }),
      [`attachments/${image.id}.png`]: "image",
      "themes/dusk.json": JSON.stringify({ name: "Dusk", colors: {} }),
      "secrets/provider.bin": T3CodeHome.T3_CODE_SECRET,
      "keybindings.json": JSON.stringify([{ key: "mod+shift+y", command: "chat.new" }]),
      "client-settings.json": JSON.stringify({
        settings: { timestampFormat: "24-hour", onboardingCompletedAt: "2026-01-01" },
      }),
      "settings.json": JSON.stringify({
        branchNamePrefix: "ada",
        threadTitleInstructions: "Short",
        cloudSpeechCredentials: { openai: T3CodeHome.T3_CODE_SECRET },
        providerInstances: {
          work: {
            driver: "claudeAgent",
            displayName: "Work",
            environment: [
              { name: "ANTHROPIC_API_KEY", value: T3CodeHome.T3_CODE_SECRET, sensitive: true },
              { name: "GATEWAY_TOKEN", value: T3CodeHome.T3_CODE_SECRET, sensitive: false },
              { name: "REGION", value: "eu", sensitive: false },
            ],
          },
          inside: {
            driver: "claudeAgent",
            displayName: "Inside",
            config: { homePath: `${home.dir}/.t3/accounts/inside` },
          },
        },
      }),
    });
  });

it.effect("adds what is missing and leaves a running T3 Code untouched", () =>
  withBothApps((home) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const settings = yield* ServerSettings.ServerSettingsService;
      const service = yield* T3CodeImport.T3CodeImport;
      assert.deepEqual(yield* service.preview(input), { status: "none" });
      yield* settings.updateSettings({ threadTitleInstructions: "Mine" });

      yield* inT3Code(
        home.t3Code,
        Effect.gen(function* () {
          const theirs = yield* SqlClient.SqlClient;
          yield* theirs`PRAGMA wal_checkpoint(TRUNCATE)`;
          yield* theirs`PRAGMA wal_autocheckpoint = 0`;
          yield* seed(home);
          const main = NodeFS.readFileSync(`${home.t3Code}/statev2.sqlite`, "latin1");
          assert.notInclude(main, "Export as CSV", "the chats must be in the WAL only");
          const before = fingerprint(`${home.dir}/.t3`);

          const [preview] = yield* Effect.all([service.preview(input), service.preview(input)], {
            concurrency: "unbounded",
          });
          const first = yield* importAll;
          assert.deepEqual(preview, { status: "found", summary: first.summary });
          assert.deepEqual(first.clientSettings, { timestampFormat: "24-hour" });
          assert.deepEqual(first.summary, {
            added: {
              projects: 2,
              chats: 4,
              attachments: 1,
              settings: 2,
              keybindings: 1,
              themes: 1,
              accounts: 2,
            },
            alreadyHere: { projects: 0, chats: 0 },
            workingChats: 2,
            unavailableChats: 0,
            missingFolders: 1,
            signInAgain: ["Work", "Inside"],
          });
          assert.deepEqual(yield* chatRows(sql), [
            { id: "chat-a", archived: 0, settled: null },
            { id: "chat-archived", archived: 1, settled: null },
            { id: "chat-fork", archived: 0, settled: null },
            { id: "chat-settled", archived: 0, settled: "settled" },
          ]);

          yield* settings.updateSettings({ branchNamePrefix: "t3" });
          yield* T3CodeHome.finishRun("chat-busy", 1);
          yield* T3CodeHome.finishRun("chat-queued", 2);
          const second = yield* importAll;
          assert.equal(second.summary.added.chats, 2);
          assert.deepEqual(second.summary.alreadyHere, { projects: 2, chats: 4 });
          assert.equal(second.summary.added.settings, 0);
          assert.equal((yield* settings.getSettings).branchNamePrefix, "t3");

          const after = fingerprint(`${home.dir}/.t3`);
          const isWal = ([name]: Array<unknown>) => String(name).includes("statev2.sqlite-");
          // Only T3 Code's own last write above may show, in its WAL.
          assert.deepEqual(
            after.filter((file) => !isWal(file)),
            before.filter((file) => !isWal(file)),
          );
          assert.deepEqual(
            after.map(([name]) => name),
            before.map(([name]) => name),
          );
          const [checkpoint] = yield* theirs<{ readonly busy: number }>`
            PRAGMA wal_checkpoint(TRUNCATE)
          `;
          assert.equal(checkpoint?.busy, 0);
        }),
      );

      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const chat = yield* projections.getThreadProjection(ThreadId.make("chat-a"));
      assert.deepEqual(
        chat.messages.map((message) => message.text),
        ["Export as CSV", "Done", "Use cents", "Changed"],
      );
      assert.equal(chat.turnItems.length, 4);
      const fork = yield* projections.getThreadProjection(ThreadId.make("chat-fork"));
      assert.include(
        fork.visibleTurnItems.map(({ item }) => ("text" in item ? item.text : "")),
        "Done",
      );
      assert.equal(
        NodeFS.readFileSync(`${home.concordia}/attachments/${image.id}.png`, "utf8"),
        "image",
      );

      const { providerInstances, threadTitleInstructions } = yield* settings.getSettings;
      assert.equal(threadTitleInstructions, "Mine");
      assert.deepEqual(
        providerInstances[ProviderInstanceId.make("work")]?.environment?.map(({ name, value }) => [
          name,
          value,
        ]),
        [
          ["ANTHROPIC_API_KEY", ""],
          ["GATEWAY_TOKEN", ""],
          ["REGION", "eu"],
        ],
      );
      // Without its own login folder or key each would run on the default account.
      assert.equal(providerInstances[ProviderInstanceId.make("inside")]?.enabled, false);
      assert.equal(providerInstances[ProviderInstanceId.make("work")]?.enabled, false);
      yield* sql`PRAGMA wal_checkpoint(TRUNCATE)`;
      for (const [name, , contents] of fingerprint(`${home.dir}/.concordia`)) {
        assert.notInclude(
          Buffer.from(String(contents), "base64").toString("latin1"),
          T3CodeHome.T3_CODE_SECRET,
          String(name),
        );
      }
    }),
  ),
);

it.effect("keeps a project Concordia has for the same folder", () =>
  withBothApps((home) =>
    Effect.gen(function* () {
      yield* T3CodeHome.addProject("project-own", "My shop", `${home.dir}/shop`);
      yield* inT3Code(home.t3Code, seed(home));
      yield* inT3Code(
        home.t3Code,
        T3CodeHome.addProject("project-none", "No project", `${home.dir}/.t3/scratch`),
      );
      const { summary } = yield* importAll;
      assert.equal(summary.added.projects, 2);
      const sql = yield* SqlClient.SqlClient;
      // Else Concordia would make a second "No project" for its own chats without one.
      assert.deepEqual(
        yield* sql`SELECT workspace_root FROM projection_projects WHERE title = 'No project'`,
        [{ workspace_root: NodePath.join(home.dir, ".concordia", "scratch") }],
      );
      const [row] = yield* sql<{ readonly column: string; readonly payload: string }>`
        SELECT project_id AS "column", json_extract(payload_json, '$.projectId') AS payload
        FROM orchestration_v2_projection_threads WHERE thread_id = 'chat-a'
      `;
      assert.deepEqual(row, { column: "project-own", payload: "project-own" });
    }),
  ),
);

it.effect("offers the window's own settings again when it closed before they arrived", () =>
  withBothApps((home) =>
    Effect.gen(function* () {
      const service = yield* T3CodeImport.T3CodeImport;
      yield* inT3Code(home.t3Code, seed(home));
      yield* service.run(input).pipe(
        Stream.takeUntil((event) => event.type === "progress" && event.phase === "chats"),
        Stream.runDrain,
      );
      const again = yield* importAll;
      assert.equal(again.summary.added.chats, 0);
      assert.deepEqual(again.clientSettings, { timestampFormat: "24-hour" });
      assert.deepEqual((yield* importAll).clientSettings, {});
    }),
  ),
);

it.effect("changes nothing when the disk fills up halfway, or for a schema it does not know", () =>
  withBothApps((home) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const settings = yield* ServerSettings.ServerSettingsService;
      const service = yield* T3CodeImport.T3CodeImport;
      yield* settings.updateSettings({ threadTitleInstructions: "Mine" });
      yield* inT3Code(home.t3Code, seed(home));
      const files = () =>
        fingerprint(home.concordia)
          .filter(([name]) => !String(name).includes("statev2.sqlite"))
          .map(([name, , contents]) => [name, contents]);
      const before = files();
      const expectUnchanged = Effect.gen(function* () {
        assert.deepEqual(files(), before);
        assert.deepEqual(yield* chatRows(sql), []);
        assert.lengthOf(yield* sql`SELECT 1 FROM projection_projects`, 0);
        assert.lengthOf(yield* sql`SELECT 1 FROM orchestration_events`, 0);
      });

      const [pages] = yield* sql<{ readonly page_count: number }>`PRAGMA page_count`;
      yield* sql.unsafe(`PRAGMA max_page_count = ${pages!.page_count}`);
      const full = yield* Effect.flip(Stream.runDrain(service.run(input)));
      assert.equal(full.reason, "disk-full");
      yield* expectUnchanged;
      yield* sql.unsafe("PRAGMA max_page_count = 4294967294");

      const theirs = new NodeSqlite.DatabaseSync(`${home.t3Code}/statev2.sqlite`);
      theirs.exec("INSERT INTO effect_sql_migrations (migration_id, name) VALUES (9000, 'Later')");
      theirs.close();
      const newer = yield* Effect.flip(Stream.runDrain(service.run(input)));
      assert.equal(newer.reason, "newer-version");
      yield* expectUnchanged;
    }),
  ),
);

it.effect("takes back an import that a crash cut off", () =>
  withBothApps((home) =>
    Effect.gen(function* () {
      const work = `${home.concordia}/.t3-code-import-crashed`;
      const added = `${home.concordia}/attachments/half.png`;
      const settingsPath = `${home.concordia}/settings.json`;
      NodeFS.mkdirSync(work);
      NodeFS.writeFileSync(added, "half");
      NodeFS.writeFileSync(settingsPath, JSON.stringify({ branchNamePrefix: "half" }));
      NodeFS.writeFileSync(
        `${work}/journal.json`,
        JSON.stringify({
          importId: "crashed",
          added: [added],
          replaced: [{ path: settingsPath, contents: JSON.stringify({ branchNamePrefix: "own" }) }],
        }),
      );
      const prefix = yield* Effect.gen(function* () {
        const settings = yield* ServerSettings.ServerSettingsService;
        return (yield* settings.getSettings).branchNamePrefix;
      }).pipe(Effect.provide(layerConcordia(home.dir), { local: true }));
      assert.equal(prefix, "own");
      assert.isFalse(NodeFS.existsSync(added));
      assert.isFalse(NodeFS.existsSync(work));
    }),
  ),
);

it.effect("rejects a copy when T3 Code restarted its WAL meanwhile", () =>
  withBothApps((home) =>
    Effect.gen(function* () {
      NodeFS.mkdirSync(home.t3Code, { recursive: true });
      const source = `${home.t3Code}/statev2.sqlite`;
      const destination = `${home.dir}/copy.sqlite`;
      const writer = new NodeSqlite.DatabaseSync(source);
      writer.exec(
        "PRAGMA journal_mode = WAL; CREATE TABLE t (v); INSERT INTO t VALUES (zeroblob(9000))",
      );
      const copy = (betweenFiles: () => void) =>
        Effect.promise((signal) =>
          tryCopyLiveDatabase({ source, destination, signal, betweenFiles }),
        );
      const rows = () => {
        const reader = new NodeSqlite.DatabaseSync(destination);
        const { count } = reader.prepare("SELECT COUNT(*) AS count FROM t").get() as {
          count: number;
        };
        assert.deepEqual(
          { ...reader.prepare("PRAGMA integrity_check").get() },
          {
            integrity_check: "ok",
          },
        );
        reader.close();
        return count;
      };
      // A commit and a checkpoint of the same WAL are both repaired by replaying it.
      assert.isTrue(
        yield* copy(() =>
          writer.exec("INSERT INTO t VALUES (zeroblob(9000)); PRAGMA wal_checkpoint(PASSIVE)"),
        ),
      );
      assert.equal(rows(), 2);
      assert.isFalse(
        yield* copy(() =>
          writer.exec("PRAGMA wal_checkpoint(TRUNCATE); INSERT INTO t VALUES (zeroblob(9000))"),
        ),
      );
      writer.close();
      assert.isTrue(yield* copy(() => undefined));
      assert.equal(rows(), 3);
    }),
  ),
);
