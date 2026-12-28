import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Hash from "effect/Hash";
import * as Option from "effect/Option";
import type * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import type * as VcsDriver from "./VcsDriver.ts";
import * as VcsProcess from "./VcsProcess.ts";

/**
 * Each checkpoint scope keeps the scratch index of its last capture, so the next capture's
 * `git add` trusts the stat data of files it already hashed instead of rehashing every untracked
 * or modified file. The index lives in the common Git directory, never in the worktree.
 */
const DIRECTORY = "t3-checkpoint-indexes";
// Archived threads stop capturing; their indexes age out instead of waiting for a delete.
const IDLE_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_INDEXES = 32;
const LIST_MAX_OUTPUT_BYTES = 16 * 1024 * 1024;

const operation = VcsProcess.CHECKPOINT_CAPTURE_OPERATION;

// What decides the blobs of unchanged files, which untracked files are ignored, and where the
// working tree is.
const CONFIG_KEYS = [
  "autocrlf",
  "eol",
  "sparsecheckout",
  "filemode",
  "symlinks",
  "ignorecase",
  "precomposeunicode",
  "checkstat",
  "trustctime",
  "ignorestat",
  "attributesfile",
  "excludesfile",
  "checkroundtripencoding",
  "worktree",
];
export const CONFIG_PATTERN = `^(core\\.(${CONFIG_KEYS.join("|")})|filter\\..*)$`;

/**
 * Has a Git command report the config it read, on stderr, so that needs no `git config` as well.
 * Git writes these events before any other work of the command.
 */
const TRACE_CONFIG_ENV: NodeJS.ProcessEnv = {
  GIT_TRACE2_EVENT: "2",
  GIT_TRACE2_EVENT_NESTING: "1",
  GIT_TRACE2_CONFIG_PARAMS: [...CONFIG_KEYS.map((key) => `core.${key}`), "filter.*"].join(),
};
const TraceEvent = Schema.fromJsonString(
  Schema.Struct({
    event: Schema.String,
    sid: Schema.String,
    param: Schema.optionalKey(Schema.String),
    value: Schema.optionalKey(Schema.String),
  }),
);
const decodeTraceEvent = Schema.decodeUnknownOption(TraceEvent);

/**
 * The traced config as `git config --null --get-regexp` prints it, less the `-c core.ignorestat`
 * of `indexConfig`, which Git reads last. Undefined when the command traced nothing usable.
 */
const tracedConfig = (stderr: string) => {
  const records: string[] = [];
  let ownSession: string | undefined;
  for (const line of stderr.split("\n")) {
    if (!/^\{"event":"(?:version|def_param)"/.test(line)) continue;
    const event = Option.getOrUndefined(decodeTraceEvent(line));
    if (event === undefined) return undefined;
    // A filter's own Git commands trace here too, each under a session of its own.
    ownSession ??= event.sid;
    if (event.event !== "def_param" || event.sid !== ownSession) continue;
    if (event.param === undefined || event.value === undefined) return undefined;
    records.push(`${event.param}\n${event.value}\0`);
  }
  return records.pop() === "core.ignorestat\nfalse\0" ? records.join("") : undefined;
};

/** `git config` reports no match as exit 1, and the fingerprint keeps its exit code. */
export const configFingerprint = (exitCode: number, stdout: string) => `${exitCode}\0${stdout}`;

// Git up to at least 2.43 crashes when it traces a key written without a value.
const hasValuelessKey = (fingerprint: string) =>
  /(?:^|\0)(?:core|filter)\.[^\n\0]*\0/.test(fingerprint);

const MAX_IGNORE_FILES = 256;
const MAX_IGNORE_BYTES = 128 * 1024;

const Meta = Schema.Struct({
  scope: Schema.String,
  cwd: Schema.String,
  tree: Schema.String,
  checksum: Schema.optionalKey(Schema.NullOr(Schema.String)),
  fingerprint: Schema.String,
});
const MetaJson = Schema.fromJsonString(Meta);
const decodeMeta = Schema.decodeEffect(MetaJson);
const encodeMeta = Schema.encodeEffect(MetaJson);

/** The capture index no longer matches what a rebuilt index would stage; capture again without it. */
export class StaleCaptureIndex extends Schema.TaggedError<StaleCaptureIndex>()(
  "StaleCaptureIndex",
  {},
) {}

/** Refs of one scope differ only in their last segment, the ordinal. */
export const scopeOf = (checkpointRef: string) =>
  checkpointRef.slice(0, checkpointRef.lastIndexOf("/") + 1);

const hex = (value: string) => (Hash.string(value) >>> 0).toString(16).padStart(8, "0");

/** Names every capture index of a scope, whatever folder it captured. */
export const scopeDirectoryPrefix = (scopeRefPrefix: string) => `${hex(scopeRefPrefix)}-`;

export const storeRoot = (path: Path.Path, gitCommonDir: string) =>
  path.join(gitCommonDir, DIRECTORY);

/** Removes the capture indexes of scopes whose refs were deleted. */
export const removeForScopes = Effect.fn("GitVcsDriver.checkpoints.removeCaptureIndexes")(
  function* (
    fileSystem: FileSystem.FileSystem,
    path: Path.Path,
    gitCommonDir: string,
    scopeRefPrefixes: Iterable<string>,
  ) {
    const root = storeRoot(path, gitCommonDir);
    const prefixes = [...scopeRefPrefixes].map(scopeDirectoryPrefix);
    const entries = yield* fileSystem.readDirectory(root);
    yield* Effect.forEach(
      entries.filter((entry) => prefixes.some((prefix) => entry.startsWith(prefix))),
      (entry) => fileSystem.remove(path.join(root, entry), { recursive: true, force: true }),
      { discard: true },
    );
  },
  (effect) => Effect.ignore(effect),
);

/**
 * The value Git uses for `key` in `git config --null --get-regexp` output: the last one, as local
 * config follows global and system. Null marks a key written without a value.
 */
export const lastConfigValue = (stdout: string, key: string) => {
  let value: string | null | undefined;
  for (const record of stdout.split("\0")) {
    const newline = record.indexOf("\n");
    if ((newline === -1 ? record : record.slice(0, newline)) === key)
      value = newline === -1 ? null : record.slice(newline + 1);
  }
  return value;
};

/**
 * Git's boolean rules: a valueless key is true, an empty value false, and an integer true unless
 * zero. Integers parse as strtoimax base 0 does (leading space, 0x hex, 0 octal), then a k/m/g unit.
 */
export const gitBool = (value: string | null) => {
  if (value === null) return true;
  if (/^(?:true|yes|on)$/i.test(value)) return true;
  const integer = /^\s*[+-]?(?:0x([\da-f]+)|([1-9]\d*|0[0-7]*))[kmg]?$/i.exec(value);
  return integer !== null && /[1-9a-f]/i.test(integer[1] ?? integer[2]!);
};

const MEMO_CAPACITY = 1_024;
/** Keeps the most recently stored entries. */
export const remember = <A>(memo: Map<string, A>, key: string, value: A) => {
  memo.delete(key);
  if (memo.size >= MEMO_CAPACITY) memo.delete(memo.keys().next().value!);
  memo.set(key, value);
};

const statSignature = (fileSystem: FileSystem.FileSystem, file: string) =>
  fileSystem.stat(file).pipe(
    Effect.map(
      (info) =>
        `${Option.match(info.mtime, { onNone: () => "", onSome: (at) => at.getTime() })}:${info.size}:${Option.getOrElse(info.ino, () => "")}`,
    ),
    Effect.orElseSucceed(() => "-"),
  );

/**
 * Where Git may keep a user-level file such as `attributes` or `ignore`. Without HOME, Git for
 * Windows picks HOMEDRIVE and HOMEPATH or USERPROFILE, so both count.
 */
const userGitFiles = (path: Path.Path, env: NodeJS.ProcessEnv, name: string) => {
  if (env.XDG_CONFIG_HOME) return [path.join(env.XDG_CONFIG_HOME, "git", name)];
  const homes = env.HOME
    ? [env.HOME]
    : [
        ...(env.HOMEDRIVE && env.HOMEPATH ? [`${env.HOMEDRIVE}${env.HOMEPATH}`] : []),
        ...(env.USERPROFILE ? [env.USERPROFILE] : []),
      ];
  return homes.map((home) => path.join(home, ".config", "git", name));
};

export const make = (
  execute: VcsDriver.VcsDriver["Service"]["execute"],
  fileSystem: FileSystem.FileSystem,
  path: Path.Path,
) => {
  const checksum = Effect.fn("GitVcsDriver.checkpoints.indexChecksum")(
    function* (indexPath: string) {
      const file = yield* fileSystem.open(indexPath, { flag: "r" });
      const { size } = yield* file.stat;
      // Header is 12 bytes; the trailer is a SHA-1 or SHA-256 digest, read as the last 32 bytes.
      if (size < 44n) return null;
      const tail = yield* file.readAlloc(32, { position: size - 32n });
      if (Option.isNone(tail) || tail.value.length !== 32) return null;
      // `index.skipHash` writes a zero trailer, which identifies nothing.
      if (tail.value.subarray(12).every((byte) => byte === 0)) return null;
      return Buffer.from(tail.value).toString("hex");
    },
    (effect) =>
      effect.pipe(
        Effect.scoped,
        Effect.orElseSucceed(() => null),
      ),
  );

  const locate = (input: {
    readonly gitCommonDir: string;
    readonly checkpointRef: string;
    readonly cwd: string;
  }) => {
    const scope = scopeOf(input.checkpointRef);
    const directory = path.join(
      storeRoot(path, input.gitCommonDir),
      `${scopeDirectoryPrefix(scope)}${hex(input.cwd)}`,
    );
    return { scope, cwd: input.cwd, directory };
  };
  type Location = ReturnType<typeof locate>;
  let lastSaved: Location | undefined;

  // Git expands ~, ~user and %(prefix) itself, and the answer holds as long as the value does.
  const expandedPaths = new Map<string, string>();
  const configuredPath = Effect.fnUntraced(function* (cwd: string, key: string, value: string) {
    const memo = `${key}\0${value}`;
    const known = expandedPaths.get(memo);
    if (known !== undefined) return known;
    const expanded = (yield* execute({
      operation,
      cwd,
      args: ["config", "--type=path", "--get", key],
      allowNonZeroExit: true,
    })).stdout.replace(/\n$/, "");
    // `:(optional)` answers by whether the file exists.
    if (!value.startsWith(":(")) expandedPaths.set(memo, expanded);
    return expanded;
  });

  /**
   * What decides the blob `git add` records for a file whose stat is unchanged, outside the files
   * a capture stages: conversion config and attribute files above the folder or outside the tree.
   */
  const fingerprint = Effect.fn("GitVcsDriver.checkpoints.captureIndexFingerprint")(
    function* (input: {
      readonly cwd: string;
      readonly config: string;
      readonly gitCommonDir: string;
      readonly topLevel: string;
      readonly prefix: string;
      readonly hostEnv: NodeJS.ProcessEnv;
    }) {
      const configured = lastConfigValue(input.config, "core.attributesfile");
      const globalAttributes =
        configured === undefined
          ? userGitFiles(path, input.hostEnv, "attributes")
          : [yield* configuredPath(input.cwd, "core.attributesFile", configured ?? "")];
      // Files inside the folder are staged, so a change to a tracked or untracked .gitattributes
      // there shows in the tree; an ignored one above it, the root included, does not.
      const parents = [""];
      for (
        let end = input.prefix.indexOf("/");
        end !== -1;
        end = input.prefix.indexOf("/", end + 1)
      ) {
        if (end + 1 < input.prefix.length) parents.push(input.prefix.slice(0, end + 1));
      }
      const signatures = yield* Effect.forEach(
        [
          path.join(input.gitCommonDir, "info", "attributes"),
          // Git reads relative paths after moving to the working-tree root.
          ...(globalAttributes.length === 0 ? [""] : globalAttributes).map((file) =>
            file === "" ? "" : path.resolve(input.topLevel, file),
          ),
          ...parents.map((parent) => path.join(input.topLevel, parent, ".gitattributes")),
        ],
        (file) => (file === "" ? Effect.succeed("-") : statSignature(fileSystem, file)),
      );
      return `${input.config}\0${signatures.join("\0")}`;
    },
  );

  /**
   * The files whose rules decide whether Git ignores `paths`, by content. Undefined when that
   * cannot be told from here.
   */
  const readIgnoreRules = Effect.fn("GitVcsDriver.checkpoints.readIgnoreRules")(
    function* (input: {
      readonly cwd: string;
      readonly config: string;
      readonly gitCommonDir: string;
      readonly topLevel: string;
      readonly hostEnv: NodeJS.ProcessEnv;
      readonly folders: Iterable<string>;
    }) {
      const configured = lastConfigValue(input.config, "core.excludesfile");
      const userFiles =
        configured === undefined
          ? userGitFiles(path, input.hostEnv, "ignore")
          : [yield* configuredPath(input.cwd, "core.excludesFile", configured ?? "")];
      if (userFiles.length === 0) return undefined;
      const files = new Set([
        path.join(input.gitCommonDir, "info", "exclude"),
        ...userFiles
          .filter((file) => file !== "")
          .map((file) => path.resolve(input.topLevel, file)),
        path.join(input.topLevel, ".gitignore"),
      ]);
      for (const folder of input.folders) {
        for (let end = folder.length; end > 0; end = folder.lastIndexOf("/", end - 1)) {
          files.add(path.join(input.topLevel, folder.slice(0, end), ".gitignore"));
        }
        if (files.size > MAX_IGNORE_FILES) return undefined;
      }
      let bytes = 0;
      const rules = new Map<string, string>();
      for (const file of files) {
        // Git does not follow a .gitignore that is a symlink.
        if (yield* Effect.isSuccess(fileSystem.readLink(file))) return undefined;
        const content = yield* fileSystem.readFile(file).pipe(
          Effect.map((data) => `+${Buffer.from(data).toString("latin1")}`),
          Effect.catchIf(
            (cause) => cause.reason._tag === "NotFound",
            () => Effect.succeed("-"),
          ),
        );
        if ((bytes += content.length) > MAX_IGNORE_BYTES) return undefined;
        rules.set(file, content);
      }
      return rules;
    },
    Effect.orElseSucceed(() => undefined),
  );

  const parentFolders = (paths: Iterable<string>) => {
    const folders = new Set<string>();
    for (const entryPath of paths) {
      const end = entryPath.lastIndexOf("/");
      if (end > 0) folders.add(entryPath.slice(0, end));
    }
    return folders;
  };

  // Per capture index, the ignore rules under which Git staged its untracked files, read before it
  // did. While they stand, those files need no `git check-ignore` to be known as still staged.
  interface StagedUnder {
    readonly head: string;
    readonly rules: ReadonlyMap<string, string>;
  }
  const stagedUnder = new Map<string, StagedUnder>();
  // Folders seen holding untracked files, by checkout: whose rules the next capture should read.
  const untrackedFolders = new Map<string, Set<string>>();
  const noteUntracked = (cwd: string, paths: Iterable<string>) => {
    const folders = parentFolders(paths);
    if (folders.size > 0) remember(untrackedFolders, cwd, folders);
  };
  const noteIgnoreRules = Effect.fnUntraced(function* (
    location: Location,
    head: string,
    input: Omit<Parameters<typeof readIgnoreRules>[0], "folders">,
  ) {
    const folders = new Set(untrackedFolders.get(input.cwd));
    const before = stagedUnder.get(location.directory);
    for (const file of before?.rules.keys() ?? []) {
      const relative = path.relative(input.topLevel, path.dirname(file));
      if (relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative))
        folders.add(relative.split(path.sep).join("/"));
    }
    stagedUnder.delete(location.directory);
    const rules = yield* readIgnoreRules({ ...input, folders });
    if (rules !== undefined) remember(stagedUnder, location.directory, { head, rules });
    return before;
  });
  /** Whether the rules that `paths` were staged under are the ones read since, for every folder. */
  const rulesStandFor = (
    before: StagedUnder | undefined,
    now: StagedUnder | undefined,
    topLevel: string,
    paths: Iterable<string>,
  ) =>
    before !== undefined &&
    now !== undefined &&
    before.head === now.head &&
    [...now.rules].every(([file, content]) => before.rules.get(file) === content) &&
    [...parentFolders(paths)].every((folder) =>
      folder
        .split("/")
        .every((_name, index, names) =>
          now.rules.has(path.join(topLevel, ...names.slice(0, index + 1), ".gitignore")),
        ),
    );

  /** Whether a capture stages a path, given from the working-tree root. Undefined to rebuild. */
  const stagedPaths = (input: {
    readonly prefix: string;
    readonly excludePaths: ReadonlyArray<string>;
  }) => {
    const excluded = input.excludePaths.map(
      (entry) => `${input.prefix}${entry.replace(/^\.\//, "").replace(/\/+$/, "")}`,
    );
    if (excluded.some((entry) => entry === input.prefix || /(?:^|\/)\.\.(?:\/|$)/.test(entry))) {
      return undefined;
    }
    return (entryPath: string) =>
      entryPath.startsWith(input.prefix) &&
      !excluded.some((entry) => entryPath === entry || entryPath.startsWith(`${entry}/`));
  };

  /**
   * Of captured paths HEAD lacks, the ones `git add -A` would leave out of a rebuilt index, where
   * they are untracked: it skips them once ignored, and stages a directory that became a
   * repository as one gitlink. Undefined when Git cannot say.
   */
  const noLongerStaged = Effect.fnUntraced(function* (
    topLevel: string,
    paths: ReadonlyArray<string>,
    /** The caller knows none of them is ignored. */
    noneIgnored = false,
  ) {
    // ./ avoids leading : pathspec magic; check-ignore rejects --literal-pathspecs.
    const stdin = noneIgnored ? "" : paths.map((entryPath) => `./${entryPath}\0`).join("");
    const ignored = noneIgnored
      ? { exitCode: 0, stdout: "" }
      : yield* execute({
          operation,
          cwd: topLevel,
          args: ["check-ignore", "--no-index", "-z", "--stdin"],
          stdin,
          allowNonZeroExit: true,
          maxOutputBytes: Buffer.byteLength(stdin),
          outputMode: "error",
        });
    if (ignored.exitCode > 1) return undefined;
    const ignoredPaths = new Set(
      ignored.stdout.split("\0").map((entryPath) => entryPath.replace(/^\.\//, "")),
    );
    const directories = new Set<string>();
    for (const entryPath of paths) {
      for (
        let end = entryPath.lastIndexOf("/");
        end > 0 && !directories.has(entryPath.slice(0, end));
        end = entryPath.lastIndexOf("/", end - 1)
      ) {
        directories.add(entryPath.slice(0, end));
      }
    }
    const repositories = new Set<string>();
    yield* Effect.forEach(
      directories,
      (directory) =>
        fileSystem.exists(path.join(topLevel, directory, ".git")).pipe(
          Effect.map((exists) => {
            if (exists) repositories.add(directory);
          }),
        ),
      { concurrency: 64, discard: true },
    );
    const insideRepository = (entryPath: string) => {
      for (
        let end = entryPath.lastIndexOf("/");
        end > 0;
        end = entryPath.lastIndexOf("/", end - 1)
      ) {
        if (repositories.has(entryPath.slice(0, end))) return true;
      }
      return false;
    };
    return new Set(
      paths.filter((entryPath) => ignoredPaths.has(entryPath) || insideRepository(entryPath)),
    );
  });

  /**
   * Of captured paths HEAD lacks, the ones no longer spelled as on disk. Where the filesystem
   * ignores case or Unicode normalization, `git add -A` matches a renamed file to the kept entry
   * and keeps its old spelling; a rebuilt index records the new one.
   */
  const respelled = Effect.fn("GitVcsDriver.checkpoints.respelledCapturePaths")(function* (
    topLevel: string,
    paths: ReadonlyArray<string>,
    fingerprint: string,
    head: string,
  ) {
    // The fingerprint starts with the capture's Git config.
    const ignoreCase = lastConfigValue(fingerprint, "core.ignorecase");
    const precompose = lastConfigValue(fingerprint, "core.precomposeunicode");
    const ignoresCase = ignoreCase !== undefined && gitBool(ignoreCase);
    if (!ignoresCase && precompose === undefined) {
      return new Set<string>();
    }
    // Git reads names from disk as NFC then, so only a change beyond normalization respells.
    const normalize =
      precompose !== undefined && gitBool(precompose)
        ? (name: string) => name.normalize("NFC")
        : (name: string) => name;
    const directories = new Set([""]);
    for (const entryPath of paths) {
      for (let end = entryPath.indexOf("/"); end !== -1; end = entryPath.indexOf("/", end + 1)) {
        directories.add(entryPath.slice(0, end));
      }
    }
    const listings = new Map<string, Set<string>>();
    yield* Effect.forEach(
      directories,
      (directory) =>
        fileSystem.readDirectory(path.join(topLevel, directory)).pipe(
          Effect.map((names) => {
            listings.set(directory, new Set(names.map(normalize)));
          }),
          Effect.ignore,
        ),
      { concurrency: 64, discard: true },
    );
    const misspelled = (names: ReadonlyArray<string>, index: number) =>
      !listings.get(names.slice(0, index).join("/"))?.has(normalize(names[index] ?? ""));
    const suspects = paths.filter((entryPath) =>
      entryPath.split("/").some((_name, index, names) => misspelled(names, index)),
    );
    const folders = new Set<string>();
    for (const entryPath of suspects) {
      const names = entryPath.split("/");
      for (let index = 0; index < names.length - 1; index += 1) {
        if (misspelled(names, index)) folders.add(names.slice(0, index + 1).join("/"));
      }
    }
    if (folders.size === 0 || !ignoresCase) return new Set(suspects);
    // With core.ignorecase, Git spells a new file's folders as HEAD does, whatever the disk
    // says, so a folder HEAD tracks under this spelling is not a rename.
    const listed = yield* execute({
      operation,
      cwd: topLevel,
      args: ["ls-tree", "-d", "--name-only", "-z", head, "--", ...folders],
      env: { GIT_LITERAL_PATHSPECS: "1" },
      allowNonZeroExit: true,
      maxOutputBytes: LIST_MAX_OUTPUT_BYTES,
      outputMode: "truncate",
    });
    const tracked = new Set<string>();
    if (listed.exitCode === 0 && !listed.stdoutTruncated) {
      // A folder listed with one beneath it is reported only through the deeper one.
      for (const folder of listed.stdout.split("\0")) {
        for (let end = folder.length; end > 0; end = folder.lastIndexOf("/", end - 1)) {
          tracked.add(folder.slice(0, end));
        }
      }
    }
    return new Set(
      suspects.filter((entryPath) =>
        entryPath
          .split("/")
          .some(
            (_name, index, names) =>
              misspelled(names, index) &&
              (index === names.length - 1 || !tracked.has(names.slice(0, index + 1).join("/"))),
          ),
      ),
    );
  });

  /**
   * Moves the scope's index (or copies this folder's last saved one) to `indexFile` and makes it
   * hold what a rebuilt index would before `git add`: HEAD outside the staged pathspec, and inside
   * it every captured path `git add -A` would still stage, except a gitlink HEAD does not track.
   * Returns the saved tree and index checksum, or undefined to rebuild.
   */
  const claim = Effect.fn("GitVcsDriver.checkpoints.claimCaptureIndex")(
    function* (input: {
      readonly location: Location;
      readonly fingerprint: string;
      readonly topLevel: string;
      readonly prefix: string;
      readonly excludePaths: ReadonlyArray<string>;
      readonly head: string;
      readonly indexFile: string;
      readonly env: NodeJS.ProcessEnv;
      readonly indexConfig: ReadonlyArray<string>;
      /** What `noteIgnoreRules` replaced: the rules this scope's last capture staged under. */
      readonly stagedBefore: StagedUnder | undefined;
      /** Whether a checkpoint of the scope still holds the tree, and so every blob in it. */
      readonly isHeld: (scope: string, tree: string) => Effect.Effect<boolean>;
    }) {
      const { location } = input;
      const recent = lastSaved;
      const source =
        recent !== undefined &&
        recent.cwd === location.cwd &&
        recent.directory !== location.directory &&
        path.dirname(recent.directory) === path.dirname(location.directory) &&
        !(yield* fileSystem.exists(path.join(location.directory, "meta.json")))
          ? recent
          : location;
      const metaFile = path.join(source.directory, "meta.json");
      const raw = yield* fileSystem.readFileString(metaFile);
      // Claimed before use: a capture that fails from here on leaves nothing to trust.
      if (source === location) yield* fileSystem.remove(metaFile);
      const meta = yield* decodeMeta(raw);
      if (
        meta.scope !== source.scope ||
        meta.cwd !== location.cwd ||
        meta.fingerprint !== input.fingerprint
      ) {
        return undefined;
      }
      const index = path.join(source.directory, `index.${meta.tree}`);
      if (source === location) {
        // A rename keeps the index's timestamp, which Git's racy-entry check depends on.
        yield* fileSystem.rename(index, input.indexFile);
      } else {
        // Leave the other scope's index available for its own diff and next capture. A copy
        // advances the timestamp Git uses to detect racy edits, so round it down to the source's.
        const { mtime } = yield* fileSystem.stat(index);
        if (Option.isNone(mtime)) return undefined;
        const at = Math.floor((mtime.value.getTime() - 1) / 1000);
        if (at <= 0) return undefined;
        yield* fileSystem.copyFile(index, input.indexFile);
        yield* fileSystem.utimes(input.indexFile, at, at);
      }
      const staged = stagedPaths(input);
      if (staged === undefined) return undefined;

      const diff = yield* execute({
        operation,
        cwd: input.topLevel,
        args: [
          "diff-tree",
          "-r",
          "-z",
          "--raw",
          "--no-abbrev",
          "--no-renames",
          meta.tree,
          input.head,
        ],
        maxOutputBytes: LIST_MAX_OUTPUT_BYTES,
        outputMode: "error",
      });
      // Records are ":<old mode> <new mode> <old oid> <new oid> <status> NUL <path> NUL".
      const fields = diff.stdout.split("\0");
      const updates: string[] = [];
      const candidates: Array<{ path: string; oid: string }> = [];
      const kept = new Set<string>();
      for (let field = 0; field + 1 < fields.length; field += 2) {
        const [oldMode = "", newMode = "", oldOid = "", newOid = ""] =
          fields[field]!.slice(1).split(" ");
        const entryPath = fields[field + 1]!;
        // U+FFFD marks a name that is not UTF-8 and so cannot be fed back to Git from here.
        if (entryPath.includes("�")) return undefined;
        if (
          !staged(entryPath) ||
          oldMode === "000000" ||
          // A kept gitlink HEAD lacks makes add -A run git status inside that nested checkout.
          (oldMode === "160000" && newMode === "000000")
        ) {
          // HEAD's entry, as a rebuilt index holds it; add -A then decides as it would there.
          updates.push(
            newMode === "000000"
              ? `0 ${oldOid}\t${entryPath}`
              : `${newMode} ${newOid}\t${entryPath}`,
          );
        } else if (newMode === "000000") {
          candidates.push({ path: entryPath, oid: oldOid });
        } else if (oldMode !== "160000") {
          kept.add(oldOid);
        }
      }

      if (candidates.length > 0) {
        const candidatePaths = candidates.map((entry) => entry.path);
        noteUntracked(location.cwd, candidatePaths);
        const rulesStand = rulesStandFor(
          source === location ? input.stagedBefore : stagedUnder.get(source.directory),
          stagedUnder.get(location.directory),
          input.topLevel,
          candidatePaths,
        );
        const dropped = yield* noLongerStaged(input.topLevel, candidatePaths, rulesStand);
        if (dropped === undefined) return undefined;
        const renamed = yield* respelled(
          input.topLevel,
          candidatePaths,
          input.fingerprint,
          input.head,
        );
        for (const entry of candidates) {
          if (dropped.has(entry.path) || renamed.has(entry.path)) {
            updates.push(`0 ${entry.oid}\t${entry.path}`);
          } else {
            kept.add(entry.oid);
          }
        }
      }

      if (kept.size > 0 && !(yield* input.isHeld(source.scope, meta.tree))) {
        // Only refs keep objects from gc; a blob whose checkpoint was deleted may be gone.
        const objects = yield* execute({
          operation,
          cwd: input.topLevel,
          args: ["cat-file", "--batch-check=%(objectname) %(objecttype)"],
          stdin: `${[...kept].join("\n")}\n`,
          maxOutputBytes: kept.size * 128,
          outputMode: "error",
        });
        const present = new Set(objects.stdout.split("\n"));
        for (const oid of kept) if (!present.has(`${oid} blob`)) return undefined;
      }

      if (updates.length > 0) {
        // Restore the timestamp Git's racy check reads; update-index advances it.
        const { mtime } = yield* fileSystem.stat(input.indexFile);
        const indexTime = Option.isSome(mtime) ? Math.floor(mtime.value.getTime() / 1000) : 0;
        if (indexTime <= 0) return undefined;
        yield* execute({
          operation,
          cwd: input.topLevel,
          args: [...input.indexConfig, "update-index", "-z", "--index-info"],
          stdin: `${updates.join("\0")}\0`,
          env: input.env,
        });
        yield* fileSystem.utimes(input.indexFile, indexTime, indexTime);
      }
      return { tree: meta.tree, checksum: meta.checksum };
    },
    Effect.orElseSucceed(() => undefined),
  );

  /**
   * Whether a capture now would write `tree` again. One status decides: Git compares every file
   * with the index that wrote the tree, rereading those its timestamps cannot vouch for, and
   * reports the config it did that under. It only reads, so the index stays for the next capture.
   * "unknown" when no kept index can say.
   */
  const unchanged = Effect.fn("GitVcsDriver.checkpoints.captureIndexUnchanged")(
    function* <E>(input: {
      readonly location: Location;
      /** From the config that `git config` or the status itself reported; undefined to ask Git. */
      readonly fingerprint: (config: string | undefined) => Effect.Effect<string, E>;
      /** Git's trace leaves out per-worktree config, so a checkout with its own asks Git. */
      readonly traceConfig: boolean;
      readonly gitCommonDir: string;
      readonly hostEnv: NodeJS.ProcessEnv;
      readonly topLevel: string;
      readonly prefix: string;
      readonly excludePaths: ReadonlyArray<string>;
      /** The commit the index was captured on. */
      readonly head: string;
      readonly tree: string;
      readonly indexConfig: ReadonlyArray<string>;
    }) {
      const { directory } = input.location;
      const meta = yield* decodeMeta(
        yield* fileSystem.readFileString(path.join(directory, "meta.json")),
      );
      if (
        meta.tree !== input.tree ||
        meta.scope !== input.location.scope ||
        meta.cwd !== input.location.cwd
      ) {
        return "unknown";
      }
      const staged = stagedPaths(input);
      if (staged === undefined) return "unknown";
      const traceConfig = input.traceConfig && !hasValuelessKey(meta.fingerprint);
      // The first column compares the index with HEAD, the second the files with the index.
      const status = yield* execute({
        operation,
        cwd: input.location.cwd,
        args: [
          ...input.indexConfig,
          "status",
          "--porcelain=v2",
          "--branch",
          "-z",
          "--no-renames",
          "--untracked-files=all",
          // A gitlink records the commit a nested checkout is on, not the files in it.
          "--ignore-submodules=dirty",
          "--",
          ".",
        ],
        // A status that refreshes the index would rewrite the timestamp its racy check reads.
        env: {
          GIT_INDEX_FILE: path.join(directory, `index.${meta.tree}`),
          GIT_OPTIONAL_LOCKS: "0",
          ...(traceConfig ? TRACE_CONFIG_ENV : {}),
        },
        maxOutputBytes: LIST_MAX_OUTPUT_BYTES,
        outputMode: "truncate",
      });
      if (status.stdoutTruncated) return "unknown";
      const traced =
        traceConfig && !status.stderrTruncated ? tracedConfig(status.stderr) : undefined;
      if (
        (traced === undefined ||
          meta.fingerprint !==
            (yield* input.fingerprint(configFingerprint(traced === "" ? 1 : 0, traced)))) &&
        meta.fingerprint !== (yield* input.fingerprint(undefined))
      ) {
        return "changed";
      }
      let head: string | undefined;
      const added: string[] = [];
      const deleted: string[] = [];
      const untracked: string[] = [];
      let changed = false;
      for (const record of status.stdout.split("\0")) {
        if (record === "") continue;
        if (record.startsWith("# ")) {
          if (record.startsWith("# branch.oid ")) head = record.slice(13);
          continue;
        }
        if (record.startsWith("? ")) {
          if (staged(record.slice(2))) untracked.push(record.slice(2));
          continue;
        }
        // "1 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <path>"; an unmerged entry is a change.
        const fields = record.split(" ");
        if (fields[0] !== "1" || fields.length < 9) return "changed";
        const [, state = "", , , indexMode] = fields;
        const entryPath = fields.slice(8).join(" ");
        if (!staged(entryPath)) {
          // A capture holds HEAD's entry for a path it does not stage.
          if (state[0] !== ".") return "changed";
          continue;
        }
        if (state[1] !== ".") changed = true;
        if (state[0] !== "A" && state[0] !== "D") continue;
        // U+FFFD marks a name that is not UTF-8, which the checks below could not look up.
        if (entryPath.includes("\uFFFD")) return "changed";
        if (state[0] === "D") {
          deleted.push(entryPath);
          continue;
        }
        // A rebuilt index stages a nested checkout HEAD lacks afresh; claim drops it for that.
        if (indexMode === "160000") return "changed";
        added.push(entryPath);
      }
      if (changed || untracked.length > 0) {
        noteUntracked(input.location.cwd, [...untracked, ...added]);
        return "changed";
      }
      if (head !== input.head) return "changed";
      // Status lists a file that came back as untracked, unless it is ignored; add -A stages it
      // either way, since HEAD tracks it.
      const restored = yield* Effect.forEach(
        deleted,
        (entryPath) => {
          const file = path.join(input.topLevel, entryPath);
          return fileSystem.exists(file).pipe(
            // A dangling symlink does not exist to a stat that follows it.
            Effect.flatMap((exists) =>
              exists ? Effect.succeed(true) : Effect.isSuccess(fileSystem.readLink(file)),
            ),
          );
        },
        { concurrency: 64 },
      );
      if (restored.includes(true)) return "changed";
      if (added.length === 0) return "unchanged";
      if ((yield* respelled(input.topLevel, added, meta.fingerprint, input.head)).size > 0)
        return "changed";
      const before = stagedUnder.get(directory);
      const rules = yield* readIgnoreRules({
        cwd: input.location.cwd,
        config: meta.fingerprint,
        gitCommonDir: input.gitCommonDir,
        topLevel: input.topLevel,
        hostEnv: input.hostEnv,
        folders: parentFolders(added),
      });
      const rulesStand =
        before !== undefined &&
        rules !== undefined &&
        [...rules].every(([file, content]) => before.rules.get(file) === content);
      const dropped = yield* noLongerStaged(input.topLevel, added, rulesStand);
      if (dropped === undefined) return "unknown";
      if (dropped.size > 0) return "changed";
      if (rules !== undefined && !rulesStand)
        remember(stagedUnder, directory, { head: input.head, rules });
      return "unchanged";
    },
    Effect.orElseSucceed(() => "unknown" as const),
  );

  /** Throws a capture's index away when `git add` may have trusted stale conversion rules. */
  const attributesChanged = (input: {
    readonly cwd: string;
    readonly previousTree: string;
    readonly tree: string;
    /** The capture's environment, whose private object store holds the new tree. */
    readonly env: NodeJS.ProcessEnv;
  }) =>
    execute({
      operation,
      cwd: input.cwd,
      env: input.env,
      args: [
        "diff-tree",
        "-r",
        "-z",
        "--name-only",
        "--no-renames",
        input.previousTree,
        input.tree,
        "--",
        ":(top,glob)**/.gitattributes",
      ],
      maxOutputBytes: 1,
      outputMode: "truncate",
    }).pipe(Effect.map((result) => result.stdout.length > 0));

  /** Keeps a published capture's index, hard-linked before anything else rewrote it, for the next. */
  const save = Effect.fn("GitVcsDriver.checkpoints.saveCaptureIndex")(
    function* (input: {
      readonly location: Location;
      readonly indexFile: string;
      readonly tree: string;
      readonly fingerprint: string;
    }) {
      const { directory } = input.location;
      const root = path.dirname(directory);
      yield* fileSystem.makeDirectory(directory, { recursive: true });
      const indexChecksum = yield* checksum(input.indexFile);
      // Named by its tree, so a racing save can never pair one capture's index with another's meta.
      const indexName = `index.${input.tree}`;
      yield* fileSystem.rename(input.indexFile, path.join(directory, indexName));
      const metaFile = path.join(directory, "meta.json");
      yield* fileSystem.writeFileString(
        `${metaFile}.tmp`,
        yield* encodeMeta({
          scope: input.location.scope,
          cwd: input.location.cwd,
          tree: input.tree,
          checksum: indexChecksum,
          fingerprint: input.fingerprint,
        }),
      );
      yield* fileSystem.rename(`${metaFile}.tmp`, metaFile);
      lastSaved = input.location;
      yield* Effect.forEach(
        (yield* fileSystem.readDirectory(directory)).filter(
          (entry) => entry.startsWith("index.") && entry !== indexName,
        ),
        (entry) => fileSystem.remove(path.join(directory, entry), { force: true }),
        { discard: true },
      );

      const now = yield* Clock.currentTimeMillis;
      const others = yield* Effect.forEach(
        (yield* fileSystem.readDirectory(root)).filter(
          (entry) => path.join(root, entry) !== directory,
        ),
        (entry) =>
          fileSystem.stat(path.join(root, entry)).pipe(
            Effect.map((info) => ({
              entry,
              at: Option.match(info.mtime, { onNone: () => 0, onSome: (at) => at.getTime() }),
            })),
            Effect.orElseSucceed(() => ({ entry, at: 0 })),
          ),
      );
      const stale = others
        .toSorted((left, right) => right.at - left.at)
        .filter((other, index) => index >= MAX_INDEXES - 1 || now - other.at > IDLE_MS);
      yield* Effect.forEach(
        stale,
        ({ entry }) =>
          fileSystem
            .remove(path.join(root, entry), { recursive: true, force: true })
            .pipe(Effect.ignore),
        { discard: true },
      );
    },
    (effect, input) =>
      effect.pipe(
        Effect.ignore,
        Effect.ensuring(fileSystem.remove(input.indexFile, { force: true }).pipe(Effect.ignore)),
      ),
  );

  return {
    locate,
    checksum,
    fingerprint,
    claim,
    unchanged,
    noteUntracked,
    noteIgnoreRules,
    attributesChanged,
    save,
  };
};
