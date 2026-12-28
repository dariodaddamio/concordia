import {
  DecisionCommandError,
  type AuthSessionId,
  type DecisionCommandRef,
  DecisionCommandRefusal,
  type DecisionCommandRunInput,
  type DecisionCommandRunResult,
  type DecisionCommandStopInput,
} from "@concordia/contracts";
import {
  type DecisionCommand,
  type DecisionCommandOption,
  decisionCommandVersion,
  isSecretPath,
  parseDecisionCommand,
  SECRET_NAMES,
} from "@concordia/shared/decisionCommand";
import * as HostProcess from "@concordia/shared/HostProcess";
import { GIT_FOR_WINDOWS_BUILDS } from "@concordia/shared/shell";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerConfig from "../config.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import {
  placeBelow,
  readContained,
  SnapshotError,
  settled,
  snapshotRepository,
  snapshotSearch,
} from "./DecisionCommandSnapshot.ts";
import * as ProgramProtection from "./ProgramProtection.ts";

const TIME_LIMIT = "10 seconds";
const SIZE_LIMIT_BYTES = 200_000;
// Git's list of changed files is not shown, so it has a limit of its own.
const LIST_LIMIT_BYTES = 2_000_000;
const LIST_ROUNDS = 10;
// All arguments together must stay below 32,767 characters on Windows.
const EXCLUDED_LIMIT = 16_000;
const LINK_FILE_BYTES = 8_192;
const FORCE_KILL_AFTER = "1 second";
// How long the answer waits for the program to be gone. The next run waits for as long as it takes.
const RELEASE_LIMIT = "3 seconds";

/** Ends a run before a program starts. Refusals are answers for the card, not failures. */
class CommandRefused extends Schema.TaggedError<CommandRefused>()(
  "CommandRefused",
  DecisionCommandRefusal.fields,
) {}

const refuse = (reason: DecisionCommandRefusal["reason"], detail?: string) =>
  Effect.fail(new CommandRefused({ reason, ...(detail === undefined ? {} : { detail }) }));

/**
 * Runs a command an agent recorded on a question card, for the person reading the card. The text
 * and the repository are both the agent's, so neither is trusted: see
 * docs/internals/04_environment-auth.md. No MCP tool reaches this service, on purpose.
 */
export class DecisionCommands extends Context.Service<
  DecisionCommands,
  {
    /** One run at a time per environment. Its output goes back to the caller and nowhere else. */
    readonly run: (
      session: AuthSessionId,
      input: DecisionCommandRunInput,
    ) => Effect.Effect<DecisionCommandRunResult, DecisionCommandError>;
    /** Ends that run, for the session that started it. */
    readonly stop: (session: AuthSessionId, input: DecisionCommandStopInput) => Effect.Effect<void>;
  }
>()("concordia/workspace/DecisionCommands") {}

/**
 * What a run may print, over both streams and every program it starts, shown or not. The output
 * keeps what fits.
 */
class OutputBudget {
  #left: number;
  readonly full: Deferred.Deferred<void>;

  constructor(full: Deferred.Deferred<void>, bytes = SIZE_LIMIT_BYTES) {
    this.full = full;
    this.#left = bytes;
  }

  /** Returns the part of the chunk that still counts. */
  take(chunk: Uint8Array): Uint8Array {
    const kept = chunk.subarray(0, this.#left);
    this.#left -= kept.byteLength;
    if (kept.byteLength < chunk.byteLength) Deferred.doneUnsafe(this.full, Effect.void);
    return kept;
  }
}

/**
 * Reads Git's list of changed files, and keeps the secret ones and the number of commits. The names
 * are the agent's, so `marker`, which stands before each commit, must be one nobody can guess.
 */
class ChangedFiles {
  readonly secrets = new Set<string>();
  /** Commits whose files are all read, once there are more names than a run can show. */
  complete: number | null = null;
  readonly enough: Deferred.Deferred<void>;
  readonly marker: string;
  readonly #decoder = new TextDecoder();
  #rest = "";
  #bytes = 0;
  #commits = 0;
  #startsCommit = false;

  constructor(marker: string, enough: Deferred.Deferred<void>) {
    this.marker = marker;
    this.enough = enough;
  }

  add(chunk: Uint8Array) {
    const names = (this.#rest + this.#decoder.decode(chunk, { stream: true })).split("\0");
    this.#rest = names.pop() ?? "";
    for (const name of names) {
      if (this.complete !== null) return;
      if (name === this.marker) {
        if (this.#bytes >= SIZE_LIMIT_BYTES) {
          this.complete = this.#commits;
          Deferred.doneUnsafe(this.enough, Effect.void);
          return;
        }
        this.#commits += 1;
        this.#startsCommit = true;
      } else {
        // Git puts a line break before the first name of a commit.
        const path = this.#startsCommit ? name.replace(/^\n/, "") : name;
        this.#startsCommit = false;
        if (isSecretPath(path)) this.secrets.add(path);
      }
      this.#bytes += name.length + 1;
    }
  }
}

class OutputBuffer {
  readonly #chunks: Uint8Array[] = [];

  add(chunk: Uint8Array) {
    this.#chunks.push(chunk);
  }

  text(): string {
    // `stream` holds back a character the limit cut in two.
    return new TextDecoder().decode(Buffer.concat(this.#chunks), { stream: true });
  }
}

const GIT_CONFIG: ReadonlyArray<string> = [
  "core.fsmonitor=false",
  "core.untrackedCache=false",
  "core.hooksPath=/dev/null",
  "core.attributesFile=/dev/null",
  "log.showSignature=false",
  "log.mailmap=false",
  // `diff` starts another Git inside a submodule, which would read that one's own config.
  "diff.submodule=short",
  // No Git before 2.44 knows GIT_NO_LAZY_FETCH; without a transport none can fetch.
  "protocol.allow=never",
  "gpg.program=concordia-disabled",
  "gpg.ssh.program=concordia-disabled",
  "gpg.x509.program=concordia-disabled",
];

const ENDS_A_QUESTION: ReadonlySet<string> = new Set([
  "runtime-request.updated",
  "turn-item.updated",
]);

// Its launcher finds the program through a cache in a folder of the user.
const MACOS_GIT_LAUNCHER = "/usr/bin/git";
const MACOS_GIT = "/Library/Developer/CommandLineTools/usr/bin/git";

const optionArguments = (options: ReadonlyArray<DecisionCommandOption>) =>
  options.map(([flag, value]) =>
    value === undefined ? flag : flag.startsWith("--") ? `${flag}=${value}` : `${flag}${value}`,
  );

const PRINTING_FLAGS: ReadonlySet<string> = new Set(["-p", "--stat", "--name-only", "--oneline"]);

const RG_VALUE_FLAGS: Partial<Record<string, string>> = {
  "-g": "--glob",
  "-t": "--type",
  "-e": "--regexp",
};

const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const events = yield* EventSink.EventSinkV2;
  // Not the shared temp folder: a sandboxed agent may often write there, and one that reached a
  // copy while Git reads it could give Git a config that starts a program outside the sandbox.
  const copies = path.join((yield* ServerConfig.ServerConfig).stateDir, "command-runs");
  // A server that was killed leaves its last copy behind.
  yield* fileSystem.remove(copies, { recursive: true, force: true }).pipe(Effect.ignore);
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const random = yield* SecureRandom.SecureRandom;
  const platform = yield* HostProcess.Platform;
  const hostEnvironment = yield* HostProcess.Environment;
  const protection = yield* ProgramProtection.ProgramProtection;
  // Only an administrator can take one of these back out of its protection.
  const protectedPrograms = new Set<string>();
  let active: {
    readonly session: AuthSessionId;
    readonly runId: string;
    readonly stop: Deferred.Deferred<void>;
  } | null = null;

  const loadFailed = (cause: unknown) => new DecisionCommandError({ stage: "load", cause });
  const realPath = (target: string) => fileSystem.realPath(target).pipe(Effect.option);
  const below = (folder: string, real: string) =>
    Effect.promise(() => placeBelow(folder, real).catch(() => null));
  /** The names from `folder` to where `target` really is, or null when that is not below it. */
  const locate = Effect.fnUntraced(function* (folder: string, target: string) {
    const real = yield* realPath(target);
    const names = Option.isNone(real) ? null : yield* below(folder, real.value);
    return names === "outside" ? null : names;
  });
  /** Whether the folder has a `.git` folder of its own and not a link to one. */
  const hasGitFolder = Effect.fnUntraced(function* (folder: string) {
    const dotGit = path.join(folder, ".git");
    if ((yield* locate(folder, dotGit))?.join("/") !== ".git") return false;
    const info = yield* fileSystem.stat(dotGit).pipe(Effect.option);
    return Option.isSome(info) && info.value.type === "Directory";
  });

  const readLinkFile = (target: string) =>
    settled(() =>
      readContained(platform, target, (bytes) => {
        if (bytes > LINK_FILE_BYTES) throw new SnapshotError({ reason: "malformed", path: target });
      }),
    ).pipe(Effect.orElseSucceed(() => null));

  const snapshotFailed =
    (program: "rg" | "git") =>
    (error: SnapshotError): Effect.Effect<never, CommandRefused | DecisionCommandError> => {
      if (error.reason === "failed") {
        return Effect.fail(new DecisionCommandError({ stage: "start", cause: error.cause }));
      }
      if (error.reason === "tooLarge") return refuse("tooLarge");
      return program === "git" ? refuse("repository") : refuse("path", error.path);
    };

  /** The stored command and the chat's folder, while its question is still open. */
  const load = Effect.fn("DecisionCommands.load")(function* (
    ref: DecisionCommandRef & { readonly version: string },
  ) {
    const context = yield* projections
      .getRuntimeResponseContext(ref.threadId, ref.requestId)
      .pipe(Effect.mapError(loadFailed));
    const { request, item } = context;
    if (request?.status !== "pending" || item?.type !== "user_input_request") {
      return yield* refuse("closed");
    }
    const block = item.questions.find(({ id }) => id === ref.questionId)?.evidence?.blocks?.[
      ref.blockIndex
    ];
    if (block?._tag !== "command") return yield* refuse("closed");
    if (decisionCommandVersion(block.command) !== ref.version) return yield* refuse("changed");
    const thread = yield* projections.getThread(ref.threadId).pipe(Effect.mapError(loadFailed));
    if (thread.deletedAt !== null || thread.archivedAt !== null) return yield* refuse("closed");
    const project = yield* projects.get(thread.projectId).pipe(Effect.mapError(loadFailed));
    if (Option.isNone(project)) return yield* refuse("folder");
    const projectRoot = yield* realPath(project.value.workspaceRoot);
    const folder = yield* realPath(thread.worktreePath ?? project.value.workspaceRoot);
    if (Option.isNone(projectRoot) || Option.isNone(folder)) return yield* refuse("folder");
    return { text: block.command, folder: folder.value, projectRoot: projectRoot.value };
  });

  const isProtected = Effect.fnUntraced(function* (program: string) {
    if (protectedPrograms.has(program)) return true;
    const answer = yield* protection({ program, platform, environment: hostEnvironment }).pipe(
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
    );
    if (answer) protectedPrograms.add(program);
    return answer;
  });

  /** Finds the exact file to start on PATH, and only one that no agent can change. */
  const findProgram = Effect.fn("DecisionCommands.findProgram")(function* (
    program: "rg" | "git",
    roots: ReadonlyArray<string>,
  ) {
    const entry = Object.entries(hostEnvironment).find(([name]) =>
      platform === "win32" ? name.toLowerCase() === "path" : name === "PATH",
    );
    const fileName = platform === "win32" ? `${program}.exe` : program;
    const outside = Effect.fnUntraced(function* (place: string) {
      const places = yield* Effect.forEach(roots, (root) => below(root, place));
      return places.every((names) => names === "outside");
    });
    const resolveProgram = Effect.fnUntraced(function* (candidate: string) {
      const real = yield* realPath(candidate);
      if (Option.isNone(real) || !(yield* outside(real.value))) return null;
      // A shim under another name picks its program from the name it is started by.
      const name = path.basename(real.value);
      if ((platform === "win32" ? name.toLowerCase() : name) !== fileName) return null;
      const info = yield* fileSystem.stat(real.value).pipe(Effect.option);
      if (Option.isNone(info) || info.value.type !== "File") return null;
      if (platform !== "win32" && (info.value.mode & 0o111) === 0) return null;
      return real.value;
    });
    /** The Git a launcher starts. Which one that is must not be left to the launcher. */
    const behindLauncher = Effect.fnUntraced(function* (found: string) {
      if (platform === "darwin" && found === MACOS_GIT_LAUNCHER) {
        return yield* resolveProgram(MACOS_GIT);
      }
      if (platform !== "win32") return found;
      const folder = path.dirname(found);
      const install = path.dirname(folder);
      const builds: ReadonlyArray<string> = GIT_FOR_WINDOWS_BUILDS;
      if (
        path.basename(folder).toLowerCase() === "bin" &&
        builds.includes(path.basename(install).toLowerCase())
      ) {
        return found;
      }
      for (const build of builds) {
        const behind = path.join(install, build, "bin", fileName);
        if (yield* fileSystem.exists(behind).pipe(Effect.orElseSucceed(() => false))) {
          return yield* resolveProgram(behind);
        }
      }
      return null;
    });
    let unsafe = false;
    for (const directory of (entry?.[1] ?? "").split(platform === "win32" ? ";" : ":")) {
      const unquoted = directory.replace(/^"(.*)"$/, "$1");
      if (!path.isAbsolute(unquoted)) continue;
      const directoryReal = yield* realPath(unquoted);
      if (Option.isNone(directoryReal) || !(yield* outside(directoryReal.value))) continue;
      const found = yield* resolveProgram(path.join(unquoted, fileName));
      if (found === null) continue;
      const started = program === "git" ? yield* behindLauncher(found) : found;
      if (started === null) continue;
      if (yield* isProtected(started)) return started;
      unsafe = true;
    }
    return yield* refuse(unsafe ? "programUnsafe" : "programMissing", program);
  });

  const cleanEnvironment = (programPath: string) => {
    const kept = Object.entries(hostEnvironment).filter(
      ([name, value]) =>
        value !== undefined &&
        platform === "win32" &&
        ["systemroot", "windir", "temp", "tmp"].includes(name.toLowerCase()),
    );
    return {
      ...Object.fromEntries(kept),
      ...(platform === "win32"
        ? {
            PATH: path.dirname(programPath),
            PATHEXT: ".EXE",
            NoDefaultCurrentDirectoryInExePath: "1",
          }
        : { PATH: "/usr/bin:/bin", LC_ALL: "C.UTF-8" }),
    };
  };

  /**
   * The Git folder to copy from. It is the chat folder's own, or the project's own when the chat
   * has a worktree of it. The snapshot refuses anything in it that leads to another place.
   */
  const findRepository = Effect.fn("DecisionCommands.findRepository")(function* (
    folder: string,
    projectRoot: string,
  ) {
    const dotGit = path.join(folder, ".git");
    if (yield* hasGitFolder(folder)) return { gitDirectory: dotGit, commonDirectory: dotGit };
    const link = yield* readLinkFile(dotGit);
    const target = /^gitdir: (.+?)\r?\n?$/.exec(link ?? "")?.[1];
    if (target === undefined || !(yield* hasGitFolder(projectRoot))) {
      return yield* refuse("repository");
    }
    const commonDirectory = path.join(projectRoot, ".git");
    const [parent, name, ...rest] =
      (yield* locate(commonDirectory, path.resolve(folder, target))) ?? [];
    if (parent !== "worktrees" || name === undefined || rest.length > 0) {
      return yield* refuse("repository");
    }
    const gitDirectory = path.join(commonDirectory, parent, name);
    // The worktree must be this folder's, not another chat's.
    const back = yield* readLinkFile(path.join(gitDirectory, "gitdir"));
    const owner = yield* locate(folder, path.resolve(gitDirectory, back?.trim() ?? ""));
    if (owner?.join("/") !== ".git") return yield* refuse("repository");
    return { gitDirectory, commonDirectory };
  });

  /** Feeds one program's output into `onOutput` and returns its exit code. */
  const execute = Effect.fn("DecisionCommands.execute")(function* (input: {
    readonly program: string;
    readonly args: ReadonlyArray<string>;
    readonly cwd: string;
    readonly env: Record<string, string | undefined>;
    readonly budget: OutputBudget;
    readonly onOutput: (stream: "stdout" | "stderr", chunk: Uint8Array) => void;
  }) {
    const child = yield* spawner
      .spawn(
        ChildProcess.make(input.program, input.args, {
          cwd: input.cwd,
          env: input.env,
          extendEnv: false,
          shell: false,
          stdin: "ignore",
          windowsHide: true,
          forceKillAfter: FORCE_KILL_AFTER,
        }),
      )
      .pipe(Effect.mapError((cause) => new DecisionCommandError({ stage: "start", cause })));
    const read = (stream: "stdout" | "stderr") =>
      child[stream].pipe(
        Stream.runForEach((chunk) =>
          Effect.sync(() => input.onOutput(stream, input.budget.take(chunk))),
        ),
      );
    return yield* Effect.all([child.exitCode, read("stdout"), read("stderr")], {
      concurrency: "unbounded",
    }).pipe(
      Effect.map(([exitCode]) => Number(exitCode)),
      Effect.mapError((cause) => new DecisionCommandError({ stage: "read", cause })),
    );
  }, Effect.scoped);

  interface Run {
    readonly folder: string;
    readonly projectRoot: string;
    /** A new folder of the server, the only one the program is told about. */
    readonly snapshot: string;
    readonly budget: OutputBudget;
    readonly onOutput: (stream: "stdout" | "stderr", chunk: Uint8Array) => void;
  }

  const runRipgrep = Effect.fn("DecisionCommands.runRipgrep")(function* (
    command: Extract<DecisionCommand, { program: "rg" }>,
    { folder, projectRoot, snapshot, budget, onOutput }: Run,
  ) {
    const program = yield* findProgram("rg", [folder, projectRoot]);
    const targets = yield* Effect.forEach(
      command.paths,
      Effect.fnUntraced(function* (named) {
        const place = (yield* locate(folder, path.resolve(folder, named)))?.join("/");
        if (place === undefined) return yield* refuse("path", named);
        // A link inside the folder can lead to a secret file under another name.
        if (isSecretPath(place)) return yield* refuse("secret", named);
        const info = yield* fileSystem.stat(path.join(folder, place)).pipe(Effect.option);
        if (
          Option.isNone(info) ||
          (info.value.type !== "File" && info.value.type !== "Directory")
        ) {
          return yield* refuse("path", named);
        }
        return place || ".";
      }),
    );
    yield* snapshotSearch({
      folder,
      paths: targets.length === 0 ? ["."] : targets,
      // A glob of the command can name hidden files, and only then does ripgrep show them.
      includeHidden: command.options.some(([flag]) => flag === "-g"),
      destination: snapshot,
      platform,
    }).pipe(Effect.catchTags({ SnapshotError: snapshotFailed("rg") }));
    return yield* execute({
      program,
      cwd: snapshot,
      env: cleanEnvironment(program),
      budget,
      onOutput,
      args: [
        "--no-config",
        // An ignore file is the agent's, and could hide a match from the person who checks it.
        "--no-ignore",
        "--color=never",
        "--no-follow",
        "--no-heading",
        // A fixed order, so the output compares with the recorded one.
        "--sort=path",
        ...command.options.map(([flag, value]) =>
          value === undefined
            ? flag
            : `${RG_VALUE_FLAGS[flag] ?? flag}${RG_VALUE_FLAGS[flag] ? "=" : ""}${value}`,
        ),
        ...(command.pattern === null ? [] : [`--regexp=${command.pattern}`]),
        "--",
        ...(targets.length === 0 ? ["."] : targets),
      ],
    });
  });

  const runGit = Effect.fn("DecisionCommands.runGit")(function* (
    command: Extract<DecisionCommand, { program: "git" }>,
    { folder, projectRoot, snapshot, budget, onOutput }: Run,
  ) {
    const program = yield* findProgram("git", [folder, projectRoot]);
    const repository = yield* findRepository(folder, projectRoot);
    yield* snapshotRepository({
      ...repository,
      includeReflogs: command.revisions.some((name) => name.includes("@{")),
      destination: snapshot,
      platform,
    }).pipe(Effect.catchTags({ SnapshotError: snapshotFailed("git") }));
    // What Git says about a problem stays here: it quotes lines of files, which can be links.
    const git = (
      args: ReadonlyArray<string>,
      sink: (chunk: Uint8Array) => void,
      limit: OutputBudget = budget,
    ) =>
      execute({
        program,
        // Bare and outside the checkout, Git reads no file of it: no filter or attribute applies.
        cwd: snapshot,
        budget: limit,
        env: {
          ...cleanEnvironment(program),
          GIT_DIR: snapshot,
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_ATTR_NOSYSTEM: "1",
          GIT_NO_LAZY_FETCH: "1",
          GIT_NO_REPLACE_OBJECTS: "1",
          GIT_OPTIONAL_LOCKS: "0",
          GIT_TERMINAL_PROMPT: "0",
          GIT_ALLOW_PROTOCOL: "none",
          GIT_PAGER: "",
        },
        onOutput: (stream, chunk) => {
          if (stream === "stdout") sink(chunk);
        },
        args: ["--no-pager", "--bare", ...GIT_CONFIG.flatMap((entry) => ["-c", entry]), ...args],
      });

    /** What Git prints for a question of our own, or null when it fails. */
    const read = Effect.fnUntraced(function* (args: ReadonlyArray<string>) {
      const printed = new OutputBuffer();
      const exitCode = yield* git(args, (chunk) => printed.add(chunk));
      return exitCode === 0 ? printed.text().trim() : null;
    });

    /** Turns a name into a commit id, so nothing the command wrote reaches Git as a revision. */
    const commitOf = Effect.fnUntraced(function* (name: string) {
      const id = yield* read([
        "rev-parse",
        "--verify",
        "--quiet",
        "--end-of-options",
        `${name}^{commit}`,
      ]);
      if (id === null || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(id)) {
        return yield* refuse("revision", name);
      }
      return id;
    });
    let listsFolder = false;
    const revisions = yield* Effect.forEach(
      command.revisions,
      Effect.fnUntraced(function* (raw) {
        const colon = raw.indexOf(":");
        if (colon >= 0) {
          const file = raw.slice(colon + 1);
          const name = `${yield* commitOf(raw.slice(0, colon))}:${file === "." ? "" : file}`;
          const type = yield* read(["cat-file", "-t", name]);
          if (type === null) return yield* refuse("notInCommit", file);
          listsFolder = type === "tree";
          return [name];
        }
        const range = /^(.*?)(\.{2,3})(.*)$/.exec(raw);
        if (range === null) return [yield* commitOf(raw)];
        const [, from = "", dots, to = ""] = range;
        return [`${yield* commitOf(from || "HEAD")}${dots}${yield* commitOf(to || "HEAD")}`];
      }),
    );
    const names = command.revisions.length === 0 ? ["HEAD"] : revisions.flat();
    const namesFile = names.some((name) => name.includes(":"));
    const flags = new Set(command.options.map(([flag]) => flag));
    const showsFiles =
      command.subcommand !== "log" ||
      flags.has("-p") ||
      flags.has("--stat") ||
      flags.has("--name-only");
    const paths = command.paths.filter((named) => named !== ".");
    const print = (chunk: Uint8Array) => onOutput("stdout", chunk);
    const decoder = new TextDecoder();
    let line = "";
    // A folder's list is one name a line, and no pathspec takes a name out of it.
    const printNames = (chunk: Uint8Array) => {
      const lines = (line + decoder.decode(chunk, { stream: true })).split("\n");
      line = lines.pop() ?? "";
      const kept = lines.filter((name) => !isSecretPath(name)).map((name) => `${name}\n`);
      return print(new TextEncoder().encode(kept.join("")));
    };
    const selection = [
      "--end-of-options",
      ...names,
      "--",
      ...(namesFile
        ? []
        : [
            ...paths.map((named) => `:(top,literal)${named}`),
            // Git's idea of case is not isSecretPath's, so this only keeps the list below short.
            ...(showsFiles
              ? SECRET_NAMES.flatMap((name) => [
                  `:(top,exclude,icase,glob)**/${name}`,
                  `:(top,exclude,icase,glob)**/${name}/**`,
                ])
              : []),
          ]),
    ];
    const showsPatches = showsFiles && !namesFile;
    const walk = [
      "--no-ext-diff",
      "--no-textconv",
      "--no-color",
      "--submodule=short",
      ...(command.subcommand === "diff" ? [] : ["--no-show-signature", "--no-notes"]),
      // Leaving files out must not leave out the commits that changed only them.
      ...(showsPatches && command.subcommand !== "diff" && paths.length === 0
        ? ["--full-history", "--sparse"]
        : []),
    ];

    /** Lists the files that the same command would show, and finds the secret ones by name. */
    const listChanges = Effect.fnUntraced(function* (excluded: ReadonlyArray<string>) {
      const list = new ChangedFiles(yield* random.uuidV4(), yield* Deferred.make<void>());
      const tooLong = yield* Deferred.make<void>();
      const exitCode = yield* Effect.raceAllFirst([
        git(
          [
            command.subcommand,
            ...walk,
            ...optionArguments(command.options.filter(([flag]) => !PRINTING_FLAGS.has(flag))),
            "--name-only",
            // Both names of a moved file count, and every parent of a merge.
            "--no-renames",
            "-z",
            ...(command.subcommand === "diff" ? [] : [`--format=tformat:${list.marker}`]),
            ...(command.subcommand === "show" ? ["-m"] : []),
            ...selection,
            ...excluded,
          ],
          (chunk) => list.add(chunk),
          new OutputBudget(tooLong, LIST_LIMIT_BYTES),
        ),
        // Only a log has commits that can wait: the other two show what they name.
        command.subcommand === "log"
          ? Deferred.await(list.enough).pipe(Effect.as(0))
          : Effect.never,
        Deferred.await(tooLong).pipe(Effect.andThen(refuse("tooLarge"))),
      ]);
      return { exitCode, list };
    });

    const excluded: string[] = [];
    let complete: number | null = null;
    // Leaving a file out can leave out its commit, and then an older one moves up. So a patch is
    // drawn only for a selection whose own list has no secret file.
    for (let round = 0, checked = !showsPatches; !checked; round += 1) {
      const { exitCode, list } = yield* listChanges(excluded);
      if (exitCode !== 0) return exitCode;
      const secrets = [...list.secrets];
      // Bytes that are no text cannot be handed back to Git as they were.
      const unnamable = secrets.find((name) => name.includes("\ufffd"));
      if (unnamable !== undefined) return yield* refuse("secret", unnamable);
      excluded.push(...secrets.map((name) => `:(top,exclude,literal)${name}`));
      if (round === LIST_ROUNDS || excluded.join(" ").length > EXCLUDED_LIMIT) {
        return yield* refuse("tooLarge");
      }
      checked = secrets.length === 0;
      if (command.subcommand === "log") complete = list.complete;
    }

    const exitCode = yield* git(
      [
        command.subcommand,
        ...walk,
        // Without a format of its own Git takes format.pretty, where %G? starts a program.
        ...(command.subcommand === "diff" || flags.has("--oneline") ? [] : ["--format=medium"]),
        ...optionArguments(command.options),
        // The last count wins. Nobody has checked the files of the commits after it.
        ...(complete === null ? [] : [`-n${complete}`]),
        ...selection,
        ...excluded,
      ],
      listsFolder ? printNames : print,
    );
    if (complete !== null) yield* Deferred.succeed(budget.full, undefined);
    return exitCode;
  });

  /** Ends once the question is closed, the chat is put away, or the command is another one. */
  const untilClosed = (input: DecisionCommandRunInput, afterSequence: number) =>
    events.stream({ threadId: input.threadId, afterSequence }).pipe(
      Stream.filter(
        ({ event }) => event.type.startsWith("thread.") || ENDS_A_QUESTION.has(event.type),
      ),
      Stream.runForEach(() => load(input)),
      Effect.andThen(Effect.never),
      // A lost stream cannot tell that the question closed, so it counts as closed.
      Effect.catchTags({
        EventSinkWriteError: () => refuse("closed"),
        EventSinkStreamError: () => refuse("closed"),
      }),
    );

  const execution = Effect.fnUntraced(function* (
    input: DecisionCommandRunInput,
    budget: OutputBudget,
    onOutput: Run["onOutput"],
    onCommand: (command: DecisionCommand) => void,
  ) {
    const { text, folder, projectRoot } = yield* load(input);
    const parsed = parseDecisionCommand(text);
    if (!parsed.ok) return yield* new CommandRefused(parsed.refusal);
    const { command } = parsed;
    onCommand(command);
    yield* Effect.annotateCurrentSpan("decision.command.program", command.program);
    const snapshot = yield* fileSystem.makeDirectory(copies, { recursive: true, mode: 0o700 }).pipe(
      Effect.andThen(fileSystem.makeTempDirectoryScoped({ directory: copies })),
      Effect.flatMap((created) => fileSystem.realPath(created)),
      Effect.mapError((cause) => new DecisionCommandError({ stage: "start", cause })),
    );
    for (const root of [folder, projectRoot]) {
      if ((yield* below(root, snapshot)) !== "outside") return yield* refuse("folder");
    }
    const run: Run = { folder, projectRoot, snapshot, budget, onOutput };
    const exitCode =
      command.program === "rg" ? yield* runRipgrep(command, run) : yield* runGit(command, run);
    // It could have closed after the last event this run saw.
    yield* load(input);
    return exitCode;
  }, Effect.scoped);

  const settle = Effect.fnUntraced(function* (
    input: DecisionCommandRunInput,
    stop: Deferred.Deferred<void>,
    release: () => void,
  ) {
    const stdout = new OutputBuffer();
    const stderr = new OutputBuffer();
    let command: DecisionCommand | null = null;
    const full = yield* Deferred.make<void>();
    const sequence = yield* events.latestSequence({ threadId: input.threadId }).pipe(
      Effect.mapError(loadFailed),
      Effect.onError(() => Effect.sync(release)),
    );
    // Detached, so a caller that goes away does not free the slot before the program is gone.
    const fiber = yield* Effect.forkDetach(
      Effect.interruptible(
        execution(
          input,
          new OutputBudget(full),
          (stream, chunk) => (stream === "stdout" ? stdout : stderr).add(chunk),
          (parsed) => {
            command = parsed;
          },
        ),
      ).pipe(Effect.ensuring(Effect.sync(release))),
    );
    const gone = Fiber.interrupt(fiber).pipe(
      Effect.forkDetach,
      Effect.flatMap(Fiber.await),
      Effect.timeoutOption(RELEASE_LIMIT),
    );
    const end = yield* Effect.interruptible(
      Effect.raceAllFirst([
        Fiber.join(fiber).pipe(Effect.map((exitCode) => ({ kind: "exited" as const, exitCode }))),
        Effect.sleep(TIME_LIMIT).pipe(Effect.as({ kind: "time" as const })),
        Deferred.await(full).pipe(Effect.as({ kind: "size" as const })),
        Deferred.await(stop).pipe(Effect.as({ kind: "stopped" as const })),
        untilClosed(input, sequence),
      ]),
    ).pipe(Effect.ensuring(gone));
    const ran = command as DecisionCommand | null;
    // Ripgrep itself leaves this prefix out when a command names no path.
    const output =
      ran?.program === "rg" && ran.paths.length === 0
        ? stdout.text().replace(/^\.[\\/]/gm, "")
        : stdout.text();
    if (end.kind === "stopped") {
      return { _tag: "ran", outcome: "stopped", output, exitCode: null } as const;
    }
    if (end.kind !== "exited" || Deferred.isDoneUnsafe(full)) {
      const limit = end.kind === "time" ? "time" : "size";
      return { _tag: "ran", outcome: "partial", limit, output, exitCode: null } as const;
    }
    const { exitCode } = end;
    // Ripgrep ends with 1 when it found nothing.
    const succeeded = exitCode === 0 || (ran?.program === "rg" && exitCode === 1);
    if (!succeeded) {
      return {
        _tag: "ran",
        outcome: "failed",
        output: [output, stderr.text()].filter(Boolean).join("\n"),
        exitCode,
      } as const;
    }
    const outcome = output === "" ? "noOutput" : "done";
    return { _tag: "ran", outcome, output, exitCode } as const;
  });

  const run = Effect.fn("DecisionCommands.run")(function* (
    session: AuthSessionId,
    input: DecisionCommandRunInput,
  ) {
    const stop = yield* Deferred.make<void>();
    const mine = { session, runId: input.runId, stop };
    return yield* Effect.suspend(() => {
      if (active !== null) return refuse("busy");
      active = mine;
      return settle(input, stop, () => {
        if (active === mine) active = null;
      });
    }).pipe(
      Effect.uninterruptible,
      Effect.catchTags({
        CommandRefused: ({ reason, detail }) =>
          Effect.succeed<DecisionCommandRunResult>({
            _tag: "refused",
            reason,
            ...(detail === undefined ? {} : { detail }),
          }),
      }),
    );
  });

  const stop = Effect.fn("DecisionCommands.stop")(function* (
    session: AuthSessionId,
    { runId }: DecisionCommandStopInput,
  ) {
    if (active?.session !== session || active.runId !== runId) return;
    yield* Deferred.succeed(active.stop, undefined);
  });

  return DecisionCommands.of({ run, stop });
});

export const layer = Layer.effect(DecisionCommands, make);
