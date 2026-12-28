// Keeps project folders out of Windows file search. Not supported yet: macOS, where Spotlight takes
// exclusions only from its settings page, and Linux, where every desktop has its own indexer.
import type { FileSearchStatus, ServerSettings } from "@concordia/contracts";
import { writeFileStringAtomically } from "@concordia/shared/atomicWrite";
import * as HostProcess from "@concordia/shared/HostProcess";
import * as NodeSqliteClient from "@concordia/shared/nodeSqliteClient";
import {
  isNetworkPath,
  isSameOrInsideProjectPath,
  normalizeProjectPathForComparison,
} from "@concordia/shared/path";
import { resolveProjectSettings } from "@concordia/shared/projectSettings";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../config.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ResourceMonitorBinary from "../resourceTelemetry/ResourceMonitorBinary.ts";
import { forkParked } from "../serverActivation.ts";
import * as Settings from "../serverSettings.ts";
import { makeIsManagedWorktreePath } from "../worktreesDirectory.ts";

export class WindowsFileSearch extends Context.Service<
  WindowsFileSearch,
  {
    /** Brings the rules in step with `keepOutOfFileSearch`, then asks Windows what it does. */
    readonly read: Effect.Effect<FileSearchStatus>;
  }
>()("concordia/workspace/WindowsFileSearch") {}

const NativeRequest = Schema.Struct({
  release: Schema.Array(Schema.String),
  exclude: Schema.Array(Schema.String),
  read: Schema.Array(Schema.String),
});
const NativeAnswer = Schema.Struct({
  type: Schema.Literal("fileSearch"),
  folders: Schema.Array(
    Schema.Struct({ path: Schema.String, searched: Schema.Boolean, added: Schema.Boolean }),
  ),
  problem: Schema.optionalKey(Schema.Literals(["off", "refused"])),
  code: Schema.optionalKey(Schema.String),
});
type NativeAnswer = typeof NativeAnswer.Type;
const encodeRequest = Schema.encodeEffect(Schema.fromJsonString(NativeRequest));
const decodeAnswer = Schema.decodeUnknownOption(Schema.fromJsonString(NativeAnswer));

/**
 * Every folder that was dealt with. `own`: Concordia made its rule. `other`: it was left out
 * already, so Concordia never takes that back. `trying`: noted before Windows is asked for a rule,
 * so that one made just before a crash is still known as Concordia's.
 */
const FolderRecord = Schema.Struct({
  path: Schema.String,
  rule: Schema.Literals(["own", "other", "trying"]),
});
type FolderRecord = typeof FolderRecord.Type;
const RecordsFile = Schema.fromJsonString(Schema.Array(FolderRecord));
const decodeRecords = Schema.decodeUnknownEffect(RecordsFile);
const encodeRecords = Schema.encodeEffect(RecordsFile);

const UNSUPPORTED: FileSearchStatus = { supported: false, problem: null, projects: [] };
// Finds deleted projects and worktrees that something else removed. It starts no program for it.
const CHECK_INTERVAL = "1 minute";

const usesRules = (settings: ServerSettings) =>
  settings.keepOutOfFileSearch ||
  Object.values(settings.projectSettingsOverrides).some((entry) => entry.keepOutOfFileSearch);

const make = Effect.gen(function* () {
  if ((yield* HostProcess.Platform) !== "win32") {
    return WindowsFileSearch.of({ read: Effect.succeed(UNSUPPORTED) });
  }
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const settings = yield* Settings.ServerSettingsService;
  const projectStore = yield* ProjectStore.ProjectStoreV2;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const sql = yield* SqlClient.SqlClient;
  const binary = yield* ResourceMonitorBinary.ResourceMonitorBinary;
  const processRunner = yield* ProcessRunner.ProcessRunner;
  const isManagedWorktreePath = yield* makeIsManagedWorktreePath;
  const lock = yield* Semaphore.make(1);
  const recordsPath = path.join(config.stateDir, "file-search-rules.json");
  const key = normalizeProjectPathForComparison;
  /** What Windows did not do at the last try, so that the regular check does not ask every minute. */
  let failed: string | null = null;

  /** None: this monitor program does not know the command. */
  const askWindows = Effect.fn("WindowsFileSearch.askWindows")(function* (
    request: Partial<typeof NativeRequest.Type>,
  ) {
    const command = yield* binary.resolve;
    const stdin = yield* encodeRequest({ release: [], exclude: [], read: [], ...request });
    const answer = yield* processRunner
      .run({ command, args: ["file-search"], stdin, timeout: "20 seconds" })
      .pipe(
        Effect.map(({ stdout }) =>
          Option.firstSomeOf(stdout.split("\n").map((line) => decodeAnswer(line))),
        ),
        Effect.catch((error) =>
          Effect.logWarning("Windows file search did not answer", error).pipe(
            Effect.as(
              Option.some<NativeAnswer>({ type: "fileSearch", folders: [], problem: "refused" }),
            ),
          ),
        ),
      );
    if (Option.isSome(answer) && answer.value.problem !== undefined) {
      yield* Effect.logWarning("Windows file search did not do what was asked", {
        problem: answer.value.problem,
        code: answer.value.code,
      });
    }
    return answer;
  });

  const readRecords = Effect.gen(function* () {
    if (!(yield* fileSystem.exists(recordsPath))) return [];
    return yield* decodeRecords(yield* fileSystem.readFileString(recordsPath));
  }).pipe(
    Effect.catchTags({
      SchemaError: (error) =>
        Effect.logWarning("The list of file search rules is damaged", error).pipe(
          Effect.as<ReadonlyArray<FolderRecord>>([]),
        ),
    }),
  );
  const saveRecords = Effect.fnUntraced(function* (records: ReadonlyArray<FolderRecord>) {
    yield* writeFileStringAtomically({
      filePath: recordsPath,
      contents: yield* encodeRecords(records),
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
    );
  });

  const readProjects = Effect.fn("WindowsFileSearch.readProjects")(function* () {
    const current = yield* settings.getSettings;
    const threads = yield* sql<{ readonly worktreePath: string; readonly projectId: string }>`
      SELECT DISTINCT
        CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.worktreePath') END AS "worktreePath",
        project_id AS "projectId"
      FROM orchestration_v2_projection_threads
      WHERE deleted_at IS NULL
        AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.worktreePath') END IS NOT NULL
    `.pipe(NodeSqliteClient.readOnly);
    const worktrees = yield* Effect.filter(threads, ({ worktreePath }) =>
      isManagedWorktreePath(worktreePath).pipe(
        Effect.flatMap((managed) =>
          managed ? fileSystem.exists(worktreePath) : Effect.succeed(false),
        ),
        Effect.orElseSucceed(() => false),
      ),
    );
    return (yield* projectStore.listShells()).map((project) => ({
      projectId: project.id,
      keepOut: resolveProjectSettings(current, project.id).settings.keepOutOfFileSearch,
      folders: [
        project.workspaceRoot,
        ...worktrees.flatMap(({ projectId, worktreePath }) =>
          projectId === project.id ? [worktreePath] : [],
        ),
        // Windows never searches network and WSL folders.
      ].filter((folder) => !isNetworkPath(folder)),
    }));
  });
  type ProjectFolders = Effect.Success<ReturnType<typeof readProjects>>[number];

  /** Changes only what is new since the last time, so a rule the person took away stays away. */
  const applyRules = Effect.fn("WindowsFileSearch.applyRules")(function* (
    projects: ReadonlyArray<ProjectFolders>,
    options: { readonly retry: boolean },
  ) {
    const wanted = new Map(
      projects.flatMap(({ keepOut, folders }) =>
        keepOut ? folders.map((folder) => [key(folder), folder] as const) : [],
      ),
    );
    const before = yield* readRecords;
    const released = before.filter(({ path, rule }) => rule !== "other" && !wanted.has(key(path)));
    // A folder that was only left out because of a rule that goes now needs its own.
    const kept = before.filter(
      (record) =>
        wanted.has(key(record.path)) &&
        !(
          record.rule === "other" &&
          released.some((outer) => isSameOrInsideProjectPath(outer.path, record.path))
        ),
    );
    const settled = new Set(
      kept.flatMap(({ path, rule }) => (rule === "trying" ? [] : [key(path)])),
    );
    const fresh = [...wanted].flatMap(([folderKey, folder]) =>
      settled.has(folderKey) ? [] : [folder],
    );
    if (released.length === 0 && fresh.length === 0) {
      failed = null;
      if (kept.length < before.length) yield* saveRecords(kept);
      return null;
    }
    const change = [...released.map(({ path }) => path), "", ...fresh].join("\n");
    if (!options.retry && failed === change) return null;
    failed = change;

    const first = yield* askWindows({ release: released.map(({ path }) => path), read: fresh });
    if (Option.isNone(first)) return "unsupported";
    if (first.value.problem !== undefined && first.value.folders.length === 0) {
      return first.value.problem;
    }
    const tried = new Set(kept.flatMap(({ path, rule }) => (rule === "trying" ? [key(path)] : [])));
    const records: ReadonlyArray<FolderRecord> = [
      // One of them may still have its rule, so all are taken back again next time.
      ...(first.value.problem === undefined ? [] : released),
      ...kept.filter(({ rule }) => rule !== "trying"),
      ...first.value.folders.map(({ path, searched }): FolderRecord => ({
        path,
        rule: searched ? "trying" : tried.has(key(path)) ? "own" : "other",
      })),
    ];
    yield* saveRecords(records);
    const searched = first.value.folders.flatMap((folder) =>
      folder.searched ? [folder.path] : [],
    );
    let problem = first.value.problem ?? null;
    if (searched.length > 0) {
      const second = yield* askWindows({ exclude: searched });
      if (Option.isNone(second)) return "unsupported";
      const results = new Map(second.value.folders.map((folder) => [folder.path, folder]));
      yield* saveRecords(
        records.map((record) => {
          const result = results.get(record.path);
          if (record.rule !== "trying" || result === undefined || result.searched) return record;
          return { ...record, rule: result.added ? "own" : "other" };
        }),
      );
      problem ??=
        second.value.problem ??
        (second.value.folders.some((folder) => folder.searched) ? "refused" : null);
    }
    if (problem === null) failed = null;
    return problem;
  });

  const read: WindowsFileSearch["Service"]["read"] = Effect.gen(function* () {
    const projects = yield* readProjects();
    const applied = yield* applyRules(projects, { retry: true });
    if (applied === "unsupported") return UNSUPPORTED;
    const answer = yield* askWindows({ read: projects.flatMap(({ folders }) => folders) });
    if (Option.isNone(answer)) return UNSUPPORTED;
    const problem = applied ?? answer.value.problem ?? null;
    if (answer.value.problem !== undefined && answer.value.folders.length === 0) {
      return { supported: true, problem, projects: [] };
    }
    const searched = new Set(
      answer.value.folders.flatMap((folder) => (folder.searched ? [folder.path] : [])),
    );
    const own = new Set(
      (yield* readRecords).flatMap(({ path, rule }) => (rule === "own" ? [key(path)] : [])),
    );
    return {
      supported: true,
      problem,
      projects: projects.map(({ projectId, folders }) => ({
        projectId,
        searched: folders.some((folder) => searched.has(folder)),
        ownRule: folders.some((folder) => own.has(key(folder))),
      })),
    };
  }).pipe(
    lock.withPermits(1),
    Effect.catch((error) =>
      Effect.logWarning("Windows file search could not be asked", error).pipe(
        Effect.as(UNSUPPORTED),
      ),
    ),
    Effect.withSpan("WindowsFileSearch.read"),
  );

  const keepInStep = Effect.gen(function* () {
    if (!usesRules(yield* settings.getSettings) && (yield* readRecords).length === 0) return;
    yield* applyRules(yield* readProjects(), { retry: false });
  }).pipe(
    lock.withPermits(1),
    Effect.catchCause((cause) =>
      Effect.logWarning("Could not keep the file search rules in step", cause),
    ),
    Effect.withSpan("WindowsFileSearch.keepInStep"),
  );
  yield* forkParked(keepInStep.pipe(Effect.repeat(Schedule.spaced(CHECK_INTERVAL))));
  const settingsChanges = yield* settings.subscribeChanges;
  yield* forkParked(
    settingsChanges.pipe(
      Stream.buffer({ capacity: 1, strategy: "sliding" }),
      Stream.runForEach(() => keepInStep),
    ),
  );
  // A new worktree fills with files right away, so its rule cannot wait for the regular check.
  yield* forkParked(
    orchestrator.streamDomainEvents.pipe(
      Stream.filter(
        ({ type }) =>
          type === "thread.created" ||
          type === "thread.metadata-updated" ||
          type === "thread.deleted",
      ),
      Stream.buffer({ capacity: 1, strategy: "sliding" }),
      Stream.runForEach(() => keepInStep),
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not follow chats for the file search rules", cause),
      ),
    ),
  );

  return WindowsFileSearch.of({ read });
});

export const layer = Layer.effect(WindowsFileSearch, make);
