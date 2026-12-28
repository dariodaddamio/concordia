// oxlint-disable effecttsgo/node-builtin-import -- free disk space, which Effect's FileSystem does not report.
import * as NodeFSP from "node:fs/promises";

import {
  isManagedSettingPath,
  type ProjectId,
  T3CodeImportError,
  type T3CodeImportEvent,
  type T3CodeImportInput,
  type T3CodeImportPhase,
  type T3CodeImportPreview,
  type T3CodeImportSummary,
} from "@concordia/contracts";
import { writeFileStringAtomically } from "@concordia/shared/atomicWrite";
import { CLIENT_SETTINGS_FILE_NAME } from "@concordia/shared/clientSettingsFile";
import * as HostProcess from "@concordia/shared/HostProcess";
import * as NodeSqliteClient from "@concordia/shared/nodeSqliteClient";
import { fromJsonStringPretty, fromLenientJson } from "@concordia/shared/schemaJson";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import {
  parseThreadSegmentFromAttachmentId,
  toSafeThreadAttachmentSegment,
} from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import * as Keybindings from "../keybindings.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import { scratchFolderRoot } from "../project/ManagedProjectFolders.ts";
import * as ServerSettings from "../serverSettings.ts";
import { tryCopyLiveDatabase } from "./copyLiveDatabase.ts";
import { eventPrefix, mergeRows } from "./mergeRows.ts";
import {
  copiedClientSettings,
  EMPTY_IMPORT_RECORD,
  ImportRecord,
  mergeKeybindings,
  mergeServerSettings,
} from "./mergeSettings.ts";
import { selectChats } from "./selectChats.ts";
import * as StagedDatabase from "./stagedDatabase.ts";
import { t3CodeHome } from "./t3CodeHome.ts";

const WORK_PREFIX = ".t3-code-import-";
const JOURNAL = "journal.json";
const RECORD_FILE = "t3-code-import.json";
const SPARE_BYTES = 64 * 1024 * 1024;

/** What to take back when the import does not reach its commit, also after a crash. */
const Journal = Schema.fromJsonString(
  Schema.Struct({
    importId: Schema.String,
    /** Files that did not exist before. */
    added: Schema.Array(Schema.String),
    /** Files as they were; null for one that did not exist. */
    replaced: Schema.Array(
      Schema.Struct({ path: Schema.String, contents: Schema.NullOr(Schema.String) }),
    ),
  }),
);
type Journal = typeof Journal.Type;
const encodeJournal = Schema.encodeEffect(Journal);
const decodeJournal = Schema.decodeEffect(Journal);
const decodeRecord = Schema.decodeEffect(Schema.fromJsonString(ImportRecord));
const encodeRecord = Schema.encodeEffect(Schema.fromJsonString(ImportRecord));
const encodeRules = Schema.encodeEffect(fromJsonStringPretty(Schema.Array(Schema.Unknown)));
const decodeJson = Schema.decodeEffect(fromLenientJson(Schema.Unknown));
const decodeRuntimeState = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Struct({ pid: Schema.Int })),
);

const isImportError = Schema.is(T3CodeImportError);

/** Finds a full disk below whatever wrapped it: ENOSPC from files, SQLITE_FULL from SQLite. */
function isDiskFull(cause: unknown): boolean {
  const seen = new Set<unknown>();
  for (let at = cause; Predicate.isObject(at) && !seen.has(at);) {
    seen.add(at);
    const { code, errcode, reason, cause: next } = at as Record<string, unknown>;
    if (code === "ENOSPC" || code === "EDQUOT") return true;
    if (typeof errcode === "number" && (errcode & 0xff) === 13) return true;
    at = next ?? reason;
  }
  return false;
}

function innerImportError(cause: unknown): T3CodeImportError | undefined {
  for (let at = cause, depth = 0; Predicate.isObject(at) && depth < 8; depth += 1) {
    if (isImportError(at)) return at;
    at = (at as { cause?: unknown }).cause;
  }
  return undefined;
}

const toImportError = (cause: unknown) =>
  innerImportError(cause) ??
  new T3CodeImportError({ reason: isDiskFull(cause) ? "disk-full" : "failed", cause });

const isProcessAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (cause) {
    return (cause as NodeJS.ErrnoException).code === "EPERM";
  }
};

export class T3CodeImport extends Context.Service<
  T3CodeImport,
  {
    /** What `run` would do, without changing anything. */
    readonly preview: (
      input: T3CodeImportInput,
    ) => Effect.Effect<T3CodeImportPreview, T3CodeImportError>;
    /** Adds what is missing. Ends with `finished`, or fails having changed nothing. */
    readonly run: (input: T3CodeImportInput) => Stream.Stream<T3CodeImportEvent, T3CodeImportError>;
  }
>()("concordia/t3CodeImport/T3CodeImport") {}

type Requirements =
  | Digest.Digest
  | FileSystem.FileSystem
  | Path.Path
  | ProjectStore.ProjectStoreV2
  | SecureRandom.SecureRandom
  | ServerSettings.ServerSettingsService
  | SqlClient.SqlClient;

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const settings = yield* ServerSettings.ServerSettingsService;
  const keybindings = yield* Keybindings.Keybindings;
  const sink = yield* EventSink.EventSinkV2;
  const liveProjects = yield* ProjectStore.ProjectStoreV2;
  const random = yield* SecureRandom.SecureRandom;
  const sql = yield* SqlClient.SqlClient;
  const homeDirectory = yield* HostProcess.HomeDirectory;
  const sourceHome = yield* t3CodeHome;
  const services = yield* Effect.context<Requirements>();
  const recordPath = path.join(config.stateDir, RECORD_FILE);
  const oneAtATime = yield* Semaphore.make(1);
  const oneRun = yield* Semaphore.make(1);

  const readText = (file: string) =>
    fs.readFileString(file).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.succeed(null),
      ),
    );
  /** T3 Code's own file that is missing or damaged only costs what it would have added. */
  const readTheirJson = (file: string) =>
    readText(file).pipe(
      Effect.flatMap((text) => (text === null ? Effect.succeed(null) : decodeJson(text))),
      Effect.orElseSucceed((): unknown => null),
    );
  const listNames = (directory: string) =>
    fs.readDirectory(directory).pipe(Effect.orElseSucceed((): Array<string> => []));

  const findSource = Effect.fn("T3CodeImport.findSource")(function* () {
    const home = sourceHome;
    const stateDir = path.join(home, "userdata");
    const own = yield* fs.realPath(config.stateDir);
    const database = yield* fs.realPath(path.join(stateDir, "statev2.sqlite")).pipe(Effect.option);
    if (Option.isNone(database)) {
      return (yield* fs
        .exists(path.join(stateDir, "state.sqlite"))
        .pipe(Effect.orElseSucceed(() => false)))
        ? yield* new T3CodeImportError({ reason: "older-version" })
        : yield* new T3CodeImportError({ reason: "not-found" });
    }
    if (path.dirname(database.value) === own) {
      return yield* new T3CodeImportError({ reason: "not-found" });
    }
    const running = yield* fs.readFileString(path.join(stateDir, "server-runtime.json")).pipe(
      Effect.flatMap(decodeRuntimeState),
      Effect.map(({ pid }) => isProcessAlive(pid)),
      Effect.orElseSucceed(() => false),
    );
    return { home, stateDir, database: database.value, running };
  });

  const requireSpace = Effect.fn("T3CodeImport.requireSpace")(function* (bytes: number) {
    const free = yield* Effect.tryPromise({
      try: () => NodeFSP.statfs(config.stateDir),
      catch: (cause) => new T3CodeImportError({ reason: "failed", cause }),
    }).pipe(
      Effect.map((stats) => stats.bavail * stats.bsize),
      // Some network drives do not say. A write that fails later is undone like any other.
      Effect.orElseSucceed(() => Number.POSITIVE_INFINITY),
    );
    if (free < bytes + SPARE_BYTES) return yield* new T3CodeImportError({ reason: "disk-full" });
  });

  const sizeOf = (file: string) =>
    fs.stat(file).pipe(
      Effect.map((info) => Number(info.size)),
      Effect.orElseSucceed(() => 0),
    );

  type Report = (phase: T3CodeImportPhase, done: number, total: number) => Effect.Effect<void>;

  const plan = Effect.fn("T3CodeImport.plan")(function* (
    workDir: string,
    input: T3CodeImportInput,
    report: Report,
  ) {
    const source = yield* findSource();
    const databaseBytes =
      (yield* sizeOf(source.database)) + (yield* sizeOf(`${source.database}-wal`));
    // One copy to work on, and the rows once more in Concordia's own database.
    yield* requireSpace(databaseBytes * 2);
    const copyPath = path.join(workDir, "copy.sqlite");
    yield* report("reading", 0, databaseBytes);
    const progress = yield* Queue.sliding<number>(1);
    yield* Stream.fromQueue(progress).pipe(
      Stream.runForEach((bytes) => report("reading", bytes, databaseBytes)),
      Effect.forkScoped,
    );
    yield* Effect.tryPromise({
      try: (signal) =>
        tryCopyLiveDatabase({
          source: source.database,
          destination: copyPath,
          onBytes: (bytes) => void Queue.offerUnsafe(progress, Math.min(bytes, databaseBytes)),
          signal,
        }),
      catch: (cause) =>
        new T3CodeImportError({ reason: isDiskFull(cause) ? "disk-full" : "unreadable", cause }),
    }).pipe(
      Effect.filterOrFail(
        (copied) => copied,
        () => new T3CodeImportError({ reason: "busy" }),
      ),
      Effect.retry({
        while: (error) => error.reason === "busy",
        schedule: Schedule.exponential("200 millis"),
        times: 5,
      }),
    );
    yield* report("preparing", 0, 0);
    const copyLayer = StagedDatabase.layerFor(copyPath);

    const { projects, chats, sessions } = yield* Effect.gen(function* () {
      yield* StagedDatabase.upgrade();
      yield* StagedDatabase.checkStoredShapes();
      return {
        projects: yield* StagedDatabase.readProjects(),
        chats: yield* StagedDatabase.readChats(source.running),
        sessions: yield* StagedDatabase.readProviderSessions(),
      };
    }).pipe(Effect.provide(copyLayer, { local: true }));

    const ids = yield* sql<{ readonly id: string }>`
      SELECT thread_id AS id FROM orchestration_v2_projection_threads
    `.pipe(NodeSqliteClient.readOnly);
    const runIds = StagedDatabase.encodeIds(chats.flatMap((chat) => chat.forkedFrom?.runId ?? []));
    const runs = yield* sql<{ readonly id: string }>`
      SELECT run_id AS id FROM orchestration_v2_projection_runs
      WHERE run_id IN (SELECT value FROM json_each(${runIds}))
    `.pipe(NodeSqliteClient.readOnly);
    const ownSessions = new Map(
      (yield* StagedDatabase.readProviderSessions().pipe(NodeSqliteClient.readOnly)).map(
        ({ key, chatId }) => [key, chatId],
      ),
    );
    const target = yield* liveProjects.list({ includeDeleted: true });
    const ownScratch = scratchFolderRoot(config.baseDir, path);
    const selection = selectChats({
      projects,
      scratchRoots: { t3Code: scratchFolderRoot(source.home, path), own: ownScratch },
      chats,
      target: {
        projects: target.map((row) => ({
          id: row.projectId,
          workspaceRoot: row.workspaceRoot,
          deleted: row.deletedAt !== null,
        })),
        chatIds: new Set(ids.map(({ id }) => id)),
        runIds: new Set(runs.map(({ id }) => id)),
        ownedElsewhere: new Set(
          sessions.flatMap(({ key, chatId }) => {
            const owner = ownSessions.get(key);
            return owner === undefined || owner === chatId ? [] : [chatId];
          }),
        ),
      },
    });

    const referenced = yield* StagedDatabase.readAttachmentIds(selection.chatIds).pipe(
      Effect.provide(NodeSqliteClient.layer({ filename: copyPath }), { local: true }),
    );
    const segments = new Set(
      selection.chatIds.flatMap((id) => toSafeThreadAttachmentSegment(id) ?? []),
    );
    const ownAttachments = new Set(yield* listNames(config.attachmentsDir));
    const attachments = (yield* listNames(path.join(source.stateDir, "attachments"))).filter(
      (name) => {
        if (ownAttachments.has(name) || name.endsWith(".part")) return false;
        const id = name.split(".", 1)[0]!;
        const segment = parseThreadSegmentFromAttachmentId(id);
        return referenced.has(id) || (segment !== null && segments.has(segment));
      },
    );

    const recordText = yield* readText(recordPath);
    const record =
      recordText === null
        ? EMPTY_IMPORT_RECORD
        : yield* decodeRecord(recordText).pipe(Effect.orElseSucceed(() => EMPTY_IMPORT_RECORD));
    const current = yield* settings.getSettings;
    const merged = mergeServerSettings({
      t3Code: yield* readTheirJson(path.join(source.stateDir, "settings.json")),
      current,
      record,
      t3CodeHome: source.home,
      homeDirectory,
      projectIds: selection.projectIds as ReadonlyMap<string, ProjectId>,
      isLocked: (key) => isManagedSettingPath(settings.managedPolicy, key),
    });
    const clientSettings = input.clientSettings
      ? copiedClientSettings(
          yield* readTheirJson(path.join(source.stateDir, CLIENT_SETTINGS_FILE_NAME)),
          record,
        )
      : {};
    const asList = (value: unknown) => (Array.isArray(value) ? (value as Array<unknown>) : []);
    const ownKeybindings = yield* readText(config.keybindingsConfigPath);
    const ownRules =
      ownKeybindings === null ? [] : yield* decodeJson(ownKeybindings).pipe(Effect.option);
    // A file Concordia cannot read is the user's to repair, so it is not rewritten here.
    const shortcuts =
      !Array.isArray(ownRules) && Option.isNone(ownRules)
        ? { entries: [], commands: [] }
        : mergeKeybindings({
            t3Code: asList(yield* readTheirJson(path.join(source.stateDir, "keybindings.json"))),
            current: Array.isArray(ownRules) ? [] : asList(ownRules.value),
            record,
          });

    const ownThemes = new Set(yield* listNames(config.environmentThemesDir));
    const themeNames = yield* listNames(path.join(source.stateDir, "themes"));
    const themes = themeNames.flatMap((name) => {
      const id = /^([a-z0-9-]+)\.json$/.exec(name)?.[1];
      return id === undefined || ownThemes.has(name) || record.themes.includes(id) ? [] : [id];
    });
    const themeFiles = themeNames.filter((name) => {
      const match = /^([a-z0-9-]+)\.(json|webp|png|jpe?g)$/.exec(name);
      return match !== null && themes.includes(match[1]!) && !ownThemes.has(name);
    });

    const copies = [
      ...attachments.map((name) => ({
        from: path.join(source.stateDir, "attachments", name),
        to: path.join(config.attachmentsDir, name),
      })),
      ...themeFiles.map((name) => ({
        from: path.join(source.stateDir, "themes", name),
        to: path.join(config.environmentThemesDir, name),
      })),
    ];
    const folders = yield* Effect.forEach(selection.newProjects, (project) =>
      // Concordia makes its own folder for chats without a project when it first needs it.
      project.workspaceRoot === ownScratch
        ? Effect.succeed(true)
        : fs.exists(project.workspaceRoot).pipe(Effect.orElseSucceed(() => false)),
    );
    const summary: T3CodeImportSummary = {
      added: {
        projects: selection.newProjects.length,
        chats: selection.counts.add,
        // `<id>.<extension>` is the attachment; a second extension is text extracted from it.
        attachments: attachments.filter((name) => name.split(".").length === 2).length,
        settings: merged.settings.length + Object.keys(clientSettings).length,
        keybindings: shortcuts.commands.length,
        themes: themes.length,
        accounts: merged.accounts.length,
      },
      alreadyHere: { projects: selection.projectsHere, chats: selection.counts.here },
      workingChats: selection.counts.working,
      unavailableChats: selection.counts.unavailable,
      missingFolders: folders.filter((exists) => !exists).length,
      signInAgain: merged.accounts.flatMap(({ needsSignIn, instanceId, instance }) =>
        needsSignIn ? [instance.displayName ?? instanceId] : [],
      ),
    };
    return {
      copyPath,
      copyLayer,
      selection,
      copies,
      merged,
      clientSettings,
      shortcuts,
      ownKeybindings,
      recordText,
      summary,
      databaseBytes,
      nextRecord: {
        settings: [...record.settings, ...merged.settings],
        clientSettings: record.clientSettings,
        keybindings: [...record.keybindings, ...shortcuts.commands],
        accounts: [...record.accounts, ...merged.accounts.map(({ instanceId }) => instanceId)],
        themes: [...record.themes, ...themes],
      } satisfies ImportRecord,
    };
  });

  const undo = Effect.fn("T3CodeImport.undo")(function* (journal: Journal) {
    yield* Effect.forEach(journal.added, (file) => fs.remove(file, { force: true }), {
      discard: true,
    });
    yield* Effect.forEach(
      journal.replaced,
      ({ path: file, contents }) =>
        contents === null
          ? fs.remove(file, { force: true })
          : writeFileStringAtomically({ filePath: file, contents }),
      { discard: true },
    );
    // Both services keep what they last wrote until told to read the file again.
    if (journal.replaced.some((file) => file.path === config.settingsPath)) {
      yield* settings.updateSettings({});
    }
    yield* keybindings.revalidate;
  });

  const workDirectory = Effect.acquireRelease(
    fs.makeTempDirectory({ directory: config.stateDir, prefix: WORK_PREFIX }),
    (directory) =>
      fs.remove(directory, { recursive: true, force: true }).pipe(Effect.ignore({ log: true })),
  );

  const applyPlan = Effect.fn("T3CodeImport.apply")(function* (
    workDir: string,
    planned: Effect.Success<ReturnType<typeof plan>>,
    report: Report,
  ) {
    const { selection, merged, shortcuts, copies } = planned;
    const importId = yield* random.uuidV4();
    const { projects, threads } = yield* Effect.gen(function* () {
      yield* StagedDatabase.settle(selection);
      const store = yield* ProjectStore.ProjectStoreV2;
      const projectIds = selection.newProjects.map((project) => project.id);
      return {
        projects: projectIds.length === 0 ? [] : yield* store.list({ projectIds }),
        threads: yield* StagedDatabase.readThreads(selection.chatIds),
      };
    }).pipe(Effect.provide(planned.copyLayer, { local: true }));

    const fileBytes = yield* Effect.forEach(copies, ({ from }) => sizeOf(from));
    yield* requireSpace(planned.databaseBytes + fileBytes.reduce((sum, bytes) => sum + bytes, 0));
    const stagedFiles = path.join(workDir, "files");
    yield* fs.makeDirectory(stagedFiles);
    yield* Effect.forEach(
      copies,
      ({ from }, index) =>
        fs
          .copyFile(from, path.join(stagedFiles, String(index)))
          .pipe(Effect.andThen(report("files", index + 1, copies.length))),
      { discard: true },
    );

    const changesSettings = merged.settings.length > 0 || merged.accounts.length > 0;
    const journal: Journal = {
      importId,
      added: copies.map(({ to }) => to),
      replaced: [
        ...(changesSettings
          ? [{ path: config.settingsPath, contents: yield* readText(config.settingsPath) }]
          : []),
        ...(shortcuts.commands.length > 0
          ? [{ path: config.keybindingsConfigPath, contents: planned.ownKeybindings }]
          : []),
        { path: recordPath, contents: planned.recordText },
      ],
    };
    const changes = Effect.gen(function* () {
      yield* fs.makeDirectory(config.environmentThemesDir, { recursive: true });
      yield* Effect.forEach(
        copies,
        ({ to }, index) => fs.rename(path.join(stagedFiles, String(index)), to),
        { discard: true },
      );
      if (merged.settings.length > 0) yield* settings.updateSettings(merged.patch);
      yield* Effect.forEach(
        merged.accounts,
        ({ instanceId, instance }) =>
          settings.updateProviderInstance({ operation: "create", instanceId, instance }).pipe(
            // An administrator's policy can rule out one provider; the rest still comes over.
            Effect.catchIf(
              (error) => error.operation === "use-disallowed-provider",
              () => Effect.void,
            ),
          ),
        { discard: true },
      );
      if (shortcuts.commands.length > 0) {
        yield* writeFileStringAtomically({
          filePath: config.keybindingsConfigPath,
          contents: `${yield* encodeRules(shortcuts.entries)}\n`,
        });
        yield* keybindings.revalidate;
      }
      yield* writeFileStringAtomically({
        filePath: recordPath,
        contents: yield* encodeRecord(planned.nextRecord),
      });
      yield* report("chats", 0, threads.length);
      // Last, because this is the one step that cannot be taken back.
      yield* mergeRows({
        importId,
        copyPath: planned.copyPath,
        sink,
        projects,
        threads,
        ceiling: settings.managedPolicy?.limits?.maxRuntimeMode,
        onChats: (done) => report("chats", done, threads.length),
      });
    });

    const journalPath = path.join(workDir, JOURNAL);
    yield* writeFileStringAtomically({
      filePath: journalPath,
      contents: yield* encodeJournal(journal),
    });
    yield* Effect.uninterruptible(
      changes.pipe(
        Effect.tapCause(() =>
          undo(journal).pipe(
            Effect.tapError((cause) =>
              Effect.logError("Could not undo a T3 Code import", { cause }),
            ),
            Effect.ignore,
          ),
        ),
        Effect.tap(() =>
          fs.remove(journalPath, { force: true }).pipe(Effect.ignore({ log: true })),
        ),
      ),
    );
  });

  /**
   * The window applies these itself, from the last event. One that closed or loaded again before
   * that has interrupted the run by now, so they stay unrecorded and the next import offers them.
   */
  const recordClientSettings = Effect.fn("T3CodeImport.recordClientSettings")(
    function* ({ nextRecord, clientSettings }: Effect.Success<ReturnType<typeof plan>>) {
      const names = Object.keys(clientSettings);
      if (names.length === 0) return;
      yield* writeFileStringAtomically({
        filePath: recordPath,
        contents: yield* encodeRecord({
          ...nextRecord,
          clientSettings: [...nextRecord.clientSettings, ...names],
        }),
      });
    },
    Effect.ignore({ log: true }),
  );

  /** Previews wait their turn: two open windows each ask for one. */
  const inTurn = <A, E>(effect: Effect.Effect<A, E, Requirements>) =>
    oneAtATime.withPermit(effect).pipe(
      Effect.provide(services),
      Effect.mapError(toImportError),
      Effect.tapError((error) =>
        error.reason === "not-found"
          ? Effect.void
          : Effect.logWarning("T3 Code import did not finish", {
              reason: error.reason,
              cause: error.cause,
            }),
      ),
    );

  const preview: T3CodeImport["Service"]["preview"] = (input) =>
    inTurn(
      Effect.gen(function* () {
        yield* findSource();
        const { summary } = yield* plan(yield* workDirectory, input, () => Effect.void);
        return { status: "found" as const, summary };
      }).pipe(Effect.scoped),
    ).pipe(
      Effect.catchIf(
        (error) => error.reason === "not-found",
        () => Effect.succeed({ status: "none" as const }),
      ),
      Effect.withSpan("T3CodeImport.preview"),
    );

  const run: T3CodeImport["Service"]["run"] = (input) =>
    Stream.callback<T3CodeImportEvent, T3CodeImportError>((queue) =>
      inTurn(
        Effect.gen(function* () {
          const report: Report = (phase, done, total) =>
            Queue.offer(queue, { type: "progress", phase, done, total }).pipe(Effect.asVoid);
          const workDir = yield* workDirectory;
          const planned = yield* plan(workDir, input, report);
          yield* applyPlan(workDir, planned, report);
          yield* Queue.offer(queue, {
            type: "finished",
            summary: planned.summary,
            clientSettings: planned.clientSettings,
          });
          yield* recordClientSettings(planned);
        }).pipe(Effect.scoped),
      ).pipe(
        oneRun.withPermitsIfAvailable(1),
        Effect.filterOrFail(
          Option.isSome,
          () => new T3CodeImportError({ reason: "already-running" }),
        ),
        Effect.withSpan("T3CodeImport.run"),
        Effect.matchCauseEffect({
          onFailure: (cause) => Queue.failCause(queue, cause),
          onSuccess: () => Queue.end(queue),
        }),
      ),
    );

  // Only this server uses its state directory, so any folder still here is from one that stopped.
  const finishInterrupted = Effect.fn("T3CodeImport.finishInterrupted")(function* () {
    for (const name of yield* listNames(config.stateDir)) {
      if (!name.startsWith(WORK_PREFIX)) continue;
      const directory = path.join(config.stateDir, name);
      const text = yield* readText(path.join(directory, JOURNAL));
      if (text !== null) {
        const journal = yield* decodeJournal(text);
        const committed = yield* sql`
          SELECT 1 FROM orchestration_events
          WHERE event_id GLOB ${`${eventPrefix(journal.importId)}*`} LIMIT 1
        `;
        if (committed.length === 0) yield* undo(journal);
      }
      yield* fs.remove(directory, { recursive: true, force: true });
    }
  });
  yield* finishInterrupted().pipe(Effect.ignoreCause({ log: true }));

  return T3CodeImport.of({ preview, run });
});

export const layer = Layer.effect(T3CodeImport, make);
