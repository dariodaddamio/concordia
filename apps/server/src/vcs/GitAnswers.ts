// oxlint-disable-next-line effecttsgo/node-builtin-import -- Dozens of tiny reads per question; the FileSystem service builds an error for each missing file, and most are missing.
import * as NodeFSP from "node:fs/promises";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- A synchronous digest of ref files already in memory.
import * as NodeCrypto from "node:crypto";
import * as NodeZlib from "node:zlib";

import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as HostProcess from "@concordia/shared/HostProcess";

import { CHECKPOINT_REFS_PREFIX, T3_CODE_CHECKPOINT_REFS_PREFIX } from "./gitRefs.ts";

export interface GitQuestion {
  readonly cwd: string;
  readonly args: ReadonlyArray<string>;
  /** The whole environment Git would get. */
  readonly env: NodeJS.ProcessEnv;
  readonly maxOutputBytes: number;
}

interface GitOutput {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly stdoutTruncated: boolean;
}

/** A config key as Git lists it, and its value; null for a key written without one. */
type ConfigEntry = readonly [key: string, value: string | null];

interface Repository {
  readonly gitDir: string;
  readonly commonDir: string;
  /** Tells apart what Git would find from the same folder at another time. */
  readonly identity: string;
}

/** The files Git reads config from, as they were when it listed `entries`. */
interface ConfigSnapshot {
  readonly files: ReadonlyMap<string, string | null>;
  readonly entries: ReadonlyArray<ConfigEntry>;
  readonly listedAt: number;
  /** Answers given under this config, by question and the inputs beside config. */
  readonly answers: Map<string, GitOutput>;
  /** Commands Git has carried out under this config, which it refuses to do when a value is invalid. */
  readonly accepted: Set<string>;
}

const MAX_ANSWERS = 512;
const MAX_SNAPSHOTS = 256;
/** With more refs in files of their own than this, Git lists them sooner than this reads them. */
const MAX_LOOSE_REFS = 500;
const MAX_ANSWER_LENGTH = 256 * 1024;
const MAX_LOOSE_COMMIT_BYTES = 16 * 1024;
const MAX_INPUT_BYTES = 4 * 1024 * 1024;
// Only a config file in a place no earlier listing named can be missed; this bounds for how long.
const SNAPSHOT_MAX_AGE_MS = 60 * 60_000;
// A file changed this shortly before Git read it may have changed again without a new timestamp.
const SETTLED_MS = 3_000;

const SYSTEM_CONFIG_FILES = [
  "/etc/gitconfig",
  "/usr/local/etc/gitconfig",
  "/opt/homebrew/etc/gitconfig",
];

// Every other GIT_* variable may change an answer, so its presence sends the question to Git.
const HARMLESS_GIT_ENV =
  /^GIT_(?:OPTIONAL_LOCKS|TERMINAL_PROMPT|TRACE_BARE|TRACE2_BRIEF|TRACE2_PERF_BRIEF|ASKPASS|SSH|SSH_COMMAND|SSH_VARIANT|EDITOR|SEQUENCE_EDITOR|PAGER|CEILING_DIRECTORIES|SSL_\w+|HTTP_\w+|PROXY_\w+|(?:AUTHOR|COMMITTER)_\w+|CONFIG_(?:COUNT|KEY_\d+|VALUE_\d+|NOSYSTEM|GLOBAL|SYSTEM))$/;

const OID = /^(?:[\da-f]{40}|[\da-f]{64})$/;
// Names that are spelled the same on disk, in packed-refs and on Git's command line.
const PLAIN_REF = /^refs\/[\w+=,#%@-][\w.+=,#%@-]*(?:\/[\w+=,#%@-][\w.+=,#%@-]*)*$/;
const isPlainRef = (ref: string) =>
  PLAIN_REF.test(ref) &&
  !ref.includes("..") &&
  !ref.includes("@{") &&
  !/(?:\.lock|\.)(?:\/|$)/.test(ref);

/** What an answer is made from, beside config. */
interface Inputs {
  /** The path of the checkout, for answers that print it. */
  readonly location?: true;
  /** What HEAD names, whether or not that branch moved. */
  readonly headName?: true;
  readonly refs?: ReadonlyArray<string>;
  /** Refs no other ref may be nested below, as a listing would then show those. */
  readonly listed?: ReadonlyArray<string>;
  /** Every ref there is, with or without the checkpoints, of which there are many. */
  readonly everyRef?: "all" | "withoutCheckpoints";
  readonly upstreamsOf?: ReadonlyArray<string>;
  /** `%(upstream:short)` is longer when another ref shares the short name. */
  readonly shortUpstream?: true;
  /** Reads commits, whose parents a shallow file, a graft or a replacement can change. */
  readonly history?: true;
  readonly reflog?: true;
  /** `git remote` also reads two old directories. */
  readonly legacyRemotes?: true;
}

const LOCATION_FLAGS = new Set([
  "--path-format=absolute",
  "--git-dir",
  "--absolute-git-dir",
  "--git-common-dir",
  "--show-toplevel",
  "--show-prefix",
  "--is-inside-work-tree",
  "--is-bare-repository",
]);
const LOCATION_PATHS = new Set(["index", "HEAD", "shallow", "info/grafts", "objects"]);
const REF_ATOMS = new Set([
  "refname",
  "objectname",
  "symref",
  "upstream",
  "upstream:short",
  "upstream:remotename",
  "upstream:remoteref",
  "upstream:track,nobracket",
]);
const CHECKPOINT_PREFIXES = [`${CHECKPOINT_REFS_PREFIX}/`, `${T3_CODE_CHECKPOINT_REFS_PREFIX}/`];
const CHECKPOINT_EXCLUDES = CHECKPOINT_PREFIXES.map((prefix) => `--exclude=${prefix}**`);
/** Patterns that list a whole folder, where naming refs one by one would miss a new one. */
const WHOLE_FOLDERS = new Set(["HEAD", "refs/", "refs/heads", "refs/remotes"]);
const CONFIG_READS = /^--(?:get|get-all|get-regexp|list)$/;
const CONFIG_FLAGS =
  /^(?:-z|--null|--includes|--name-only|--show-origin|--show-scope|--bool|--int)$/;

/** An outcome the inputs alone decide: a clean answer, or that a named ref does not exist. */
const isRepeatable = ({ exitCode, stderr }: GitOutput) =>
  stderr === ""
    ? exitCode === 0 || exitCode === 1
    : exitCode === 128 &&
      (stderr.startsWith("fatal: ambiguous argument 'refs/") ||
        /^fatal: 'refs\/[^']*' - not a valid ref\n$/.test(stderr));

/** The refs a revision names, or undefined when it can mean more than them. */
const revisionInputs = (revision: string): Inputs | undefined => {
  const refs: string[] = [];
  const upstreamsOf: string[] = [];
  for (const side of revision.split(/\.\.\.?/)) {
    const upstream = /^(.+)@\{upstream\}$/.exec(side);
    if (upstream !== null) {
      if (!isPlainRef(`refs/heads/${upstream[1]!}`)) return undefined;
      upstreamsOf.push(upstream[1]!);
      continue;
    }
    const name = side.replace(/\^(?:\{(?:commit|tree)\}|1)$/, "");
    if (OID.test(name)) continue;
    if (name !== "HEAD" && !isPlainRef(name)) return undefined;
    refs.push(name);
  }
  return { refs, upstreamsOf, history: true };
};

const allRevisions = (revisions: ReadonlyArray<string>): Inputs | undefined => {
  const parts = revisions.map(revisionInputs);
  if (parts.length === 0 || parts.includes(undefined)) return undefined;
  return {
    refs: parts.flatMap((part) => part!.refs ?? []),
    upstreamsOf: parts.flatMap((part) => part!.upstreamsOf ?? []),
    history: true,
  };
};

/** What the answer to a command is made from; undefined for a command this module leaves to Git. */
const inputsOf = (command: ReadonlyArray<string>): Inputs | undefined => {
  const [name, ...args] = command;
  switch (name) {
    case "config": {
      const read = args.findIndex((arg) => CONFIG_READS.test(arg));
      if (read === -1) return undefined;
      const operands = args.slice(read + 1).filter((arg) => !CONFIG_FLAGS.test(arg));
      const known = args.slice(0, read).every((arg) => CONFIG_FLAGS.test(arg));
      return known && operands.length === (args[read] === "--list" ? 0 : 1) ? {} : undefined;
    }
    case "remote":
      return args.length === 0 ||
        (args.length === 1 && args[0] === "-v") ||
        (args.length === 3 && args[0] === "get-url" && args[1] === "--")
        ? { legacyRemotes: true }
        : undefined;
    case "symbolic-ref":
      return args.at(-1) === "HEAD" && args.slice(0, -1).every((arg) => arg === "--quiet")
        ? { headName: true }
        : undefined;
    case "show-ref":
      if (args.length === 1 && args[0] === "--head") return { refs: ["HEAD"], everyRef: "all" };
      return args.length === 3 &&
        args[0] === "--verify" &&
        (args[1] === "--quiet" || args[1] === "--hash") &&
        isPlainRef(args[2]!)
        ? { refs: [args[2]!] }
        : undefined;
    case "merge-base": {
      const operands = args[0] === "--end-of-options" ? args.slice(1) : args;
      return operands.length === 2 && !operands.some((arg) => arg.includes(".."))
        ? allRevisions(operands)
        : undefined;
    }
    case "rev-list": {
      const operands = args.filter(
        (arg) => arg !== "--count" && arg !== "--left-right" && arg !== "--end-of-options",
      );
      return args.includes("--count") && operands.length === 1 ? allRevisions(operands) : undefined;
    }
    case "diff-tree": {
      const operands = args.filter(
        (arg) => !["-r", "-z", "--raw", "--no-abbrev", "--no-renames"].includes(arg),
      );
      return operands.length === 2 && operands.every((operand) => OID.test(operand))
        ? { history: true }
        : undefined;
    }
    case "log": {
      if (args[0] === "--walk-reflogs") {
        return args.length === 7 &&
          args[1] === "-n" &&
          args[3] === "--date=unix" &&
          args[4]!.startsWith("--format=") &&
          args[5] === "HEAD" &&
          args[6] === "--"
          ? { refs: ["HEAD"], reflog: true, history: true }
          : undefined;
      }
      return args.length === 3 && args[0] === "--no-walk" && args[1]!.startsWith("--format=")
        ? allRevisions([args[2]!])
        : undefined;
    }
    case "for-each-ref": {
      const format = args.find((arg) => arg.startsWith("--format="));
      const patterns = args.filter((arg) => arg !== format && arg !== "--" && arg !== "--count=1");
      if (format === undefined || patterns.length === 0) return undefined;
      const atoms = [...format.matchAll(/%\(([^)]*)\)/g)].map((match) => match[1]!);
      if (atoms.some((atom) => !REF_ATOMS.has(atom))) return undefined;
      const wantsUpstream = atoms.some((atom) => atom.startsWith("upstream"));
      const shortUpstream = atoms.includes("upstream:short")
        ? { shortUpstream: true as const }
        : {};
      const flags = new Set(["--include-root-refs", ...CHECKPOINT_EXCLUDES]);
      const folders = patterns.filter((pattern) => !flags.has(pattern));
      if (folders.every((folder) => WHOLE_FOLDERS.has(folder)) && !args.includes("--count=1")) {
        const unseen =
          !folders.includes("refs/") ||
          CHECKPOINT_EXCLUDES.every((exclude) => patterns.includes(exclude));
        return {
          refs: folders.includes("HEAD") ? ["HEAD"] : [],
          everyRef: unseen ? "withoutCheckpoints" : "all",
          history: true,
          ...shortUpstream,
        };
      }
      const replaced = patterns.filter((pattern) => /^refs\/replace\/?$/.test(pattern));
      const refs = patterns.filter((pattern) => !replaced.includes(pattern));
      if (!refs.every((ref) => /^refs\/(?:heads|remotes)\/./.test(ref) && isPlainRef(ref)))
        return undefined;
      return {
        refs,
        listed: refs,
        history: true,
        ...(wantsUpstream
          ? {
              upstreamsOf: refs.flatMap((ref) =>
                ref.startsWith("refs/heads/") ? [ref.slice("refs/heads/".length)] : [],
              ),
            }
          : {}),
        ...shortUpstream,
      };
    }
    case "rev-parse": {
      let index = 0;
      while (index < args.length) {
        if (LOCATION_FLAGS.has(args[index]!)) index += 1;
        else if (args[index] === "--git-path" && LOCATION_PATHS.has(args[index + 1] ?? ""))
          index += 2;
        else break;
      }
      const located = index > 0 ? { location: true as const } : {};
      const rest = args.slice(index);
      if (rest.length === 0) return located.location ? located : undefined;
      const flags = new Set(["--verify", "--quiet", "--symbolic-full-name"]);
      const revisions = rest.filter((arg) => !flags.has(arg));
      if (revisions.some((revision) => revision.startsWith("-"))) return undefined;
      const inputs = allRevisions(revisions);
      return inputs === undefined ? undefined : { ...located, ...inputs };
    }
    default:
      return undefined;
  }
};

/** What `git config` prints for a lookup, picked from all of its entries; undefined to ask Git. */
const lookUpConfig = (
  command: ReadonlyArray<string>,
  entries: ReadonlyArray<ConfigEntry>,
): GitOutput | undefined => {
  if (command[0] !== "config") return undefined;
  const args = command.slice(1);
  const nul = args.some((arg) => arg === "-z" || arg === "--null");
  const [read, operand, ...rest] = args.filter(
    (arg) => arg !== "-z" && arg !== "--null" && arg !== "--includes",
  );
  if (rest.length > 0) return undefined;
  const end = nul ? "\0" : "\n";
  const print = (found: ReadonlyArray<string>): GitOutput => ({
    exitCode: found.length === 0 ? 1 : 0,
    stdout: found.map((record) => `${record}${end}`).join(""),
    stderr: "",
    stdoutTruncated: false,
  });
  const withValue =
    (separator: string) =>
    ([key, value]: ConfigEntry) =>
      value === null ? key : `${key}${separator}${value}`;
  if (read === "--list" && operand === undefined && nul) return print(entries.map(withValue("\n")));
  if (operand === undefined) return undefined;
  if (read === "--get" || read === "--get-all") {
    const key = canonicalKey(operand);
    if (key === undefined) return undefined;
    const values = entries.filter(([entry]) => entry === key).map(([, value]) => value ?? "");
    return print(read === "--get" ? values.slice(-1) : values);
  }
  // Only what POSIX and JavaScript read alike.
  if (read !== "--get-regexp" || !/^(?:[\w^$|()-]|\\\.|\.[*+]|\)\?)+$/.test(operand))
    return undefined;
  if (canonicalKey(operand.replaceAll("\\.", ".")) === undefined || /[A-Z]/.test(operand))
    return undefined;
  const pattern = new RegExp(operand, "s");
  return print(entries.filter(([key]) => pattern.test(key)).map(withValue(nul ? "\n" : " ")));
};

const canonicalKey = (key: string) => {
  const first = key.indexOf(".");
  const last = key.lastIndexOf(".");
  return first === -1
    ? undefined
    : `${key.slice(0, first).toLowerCase()}${key.slice(first, last)}${key.slice(last).toLowerCase()}`;
};

/** The entries of `git config --list --show-origin -z`, with the file each came from. */
const parseListing = (stdout: string) => {
  const fields = stdout.split("\0");
  if (fields.pop() !== "" || fields.length % 2 !== 0) return undefined;
  const listed: Array<{ origin: string; entry: ConfigEntry }> = [];
  for (let index = 0; index < fields.length; index += 2) {
    const record = fields[index + 1]!;
    const newline = record.indexOf("\n");
    listed.push({
      origin: fields[index]!,
      entry:
        newline === -1 ? [record, null] : [record.slice(0, newline), record.slice(newline + 1)],
    });
  }
  return listed;
};

/** One key for a list of strings, each kept apart from the next. */
const joinParts = (parts: ReadonlyArray<string | null | undefined>) =>
  parts.map((part) => (part == null ? "-" : `${part.length}:${part}`)).join("");

const isMissing = (cause: unknown) => {
  const code = (cause as NodeJS.ErrnoException | undefined)?.code;
  return code === "ENOENT" || code === "ENOTDIR";
};

/** Thrown inside this module for whatever only Git can settle. */
class AskGit extends Schema.TaggedError<AskGit>()("AskGit", {}) {}

const readOrNull = async (file: string): Promise<string | null> => {
  try {
    const contents = await NodeFSP.readFile(file);
    if (contents.length > MAX_INPUT_BYTES) throw new AskGit();
    return contents.toString("latin1");
  } catch (cause) {
    if (isMissing(cause)) return null;
    throw cause;
  }
};

/**
 * Gives Git's earlier answer about config, refs or the checkout's path again while everything Git
 * read for it reads the same. No answer rests on a timer: each question rereads those files. What
 * this does not fully understand goes to Git.
 */
export class GitAnswers extends Context.Service<
  GitAnswers,
  {
    /** The answer to `question`: an earlier one that still holds, or what `ask` gets from Git. */
    readonly answer: <A extends GitOutput, E, R>(
      question: GitQuestion,
      ask: (args: ReadonlyArray<string>) => Effect.Effect<A, E, R>,
    ) => Effect.Effect<A | GitOutput, E, R>;
  }
>()("concordia/vcs/GitAnswers") {}

const make = Effect.gen(function* () {
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const isWindows = platform === "win32";
  const snapshots = new Map<string, ConfigSnapshot>();
  const listings = new Map<string, Deferred.Deferred<void>>();
  const asking = new Map<string, Deferred.Deferred<GitOutput | undefined>>();
  const packedRefs = new Map<string, { readonly stamp: string; readonly text: string }>();

  const remember = <A>(memo: Map<string, A>, key: string, value: A, capacity: number) => {
    memo.delete(key);
    if (memo.size >= capacity) memo.delete(memo.keys().next().value!);
    memo.set(key, value);
  };

  /** The variables that choose config files, the config they carry, and the message language. */
  const readEnvironment = (source: NodeJS.ProcessEnv) => {
    const env: Record<string, string> = {};
    for (const name in source) {
      const value = source[name];
      if (value === undefined) continue;
      const known = isWindows ? name.toUpperCase() : name;
      if (known.startsWith("GIT_") && !HARMLESS_GIT_ENV.test(known)) return undefined;
      if (
        /^(?:GIT_CONFIG_.*|HOME|XDG_CONFIG_HOME|USERPROFILE|HOMEDRIVE|HOMEPATH|LANG|LANGUAGE|LC_ALL|LC_MESSAGES)$/.test(
          known,
        )
      )
        env[known] = value;
    }
    const count = env.GIT_CONFIG_COUNT ?? "0";
    if (!/^\d{1,3}$/.test(count)) return undefined;
    const entries: ConfigEntry[] = [];
    for (let index = 0; index < Number(count); index++) {
      const key = canonicalKey(env[`GIT_CONFIG_KEY_${index}`] ?? "");
      const value = env[`GIT_CONFIG_VALUE_${index}`];
      if (key === undefined || value === undefined || key.startsWith("include")) return undefined;
      entries.push([key, value]);
    }
    const homes = env.HOME
      ? [env.HOME]
      : [
          ...(env.HOMEDRIVE && env.HOMEPATH ? [`${env.HOMEDRIVE}${env.HOMEPATH}`] : []),
          ...(env.USERPROFILE ? [env.USERPROFILE] : []),
        ];
    const files = joinParts([
      ...homes,
      "",
      env.XDG_CONFIG_HOME,
      env.GIT_CONFIG_NOSYSTEM,
      env.GIT_CONFIG_GLOBAL,
      env.GIT_CONFIG_SYSTEM,
    ]);
    const language = [env.LANG, env.LANGUAGE, env.LC_ALL, env.LC_MESSAGES];
    return { env, entries, homes, files, language };
  };
  type Environment = NonNullable<ReturnType<typeof readEnvironment>>;

  /** The repository Git finds in `cwd` itself, or the one `--git-dir` names. */
  const findRepository = async (
    cwd: string,
    explicitGitDir: string | undefined,
  ): Promise<Repository> => {
    let gitDir: string;
    let identity: string;
    if (explicitGitDir === undefined) {
      const entry = path.join(cwd, ".git");
      const [real, info] = await Promise.all([NodeFSP.realpath(cwd), NodeFSP.lstat(entry)]);
      if (info.isDirectory()) gitDir = entry;
      else if (info.isFile()) {
        const pointer = await NodeFSP.readFile(entry, "utf8");
        const target = /^gitdir: (.*[^\r\n])[\r\n]*$/s.exec(pointer)?.[1];
        if (target === undefined) throw new AskGit();
        gitDir = path.resolve(cwd, target);
      } else throw new AskGit();
      identity = `${real}\0${gitDir}\0${info.uid}`;
    } else {
      gitDir = path.resolve(cwd, explicitGitDir);
      identity = `--git-dir\0${gitDir}`;
    }
    const common = await readOrNull(path.join(gitDir, "commondir"));
    const commonDir =
      common === null
        ? gitDir
        : path.resolve(
            gitDir,
            Buffer.from(common, "latin1")
              .toString()
              .replace(/[\r\n]+$/, ""),
          );
    return { gitDir, commonDir, identity: `${identity}\0${commonDir}` };
  };

  const baseConfigFiles = (repository: Repository, environment: Environment) => {
    const { env, homes } = environment;
    return [
      path.join(repository.commonDir, "config"),
      path.join(repository.gitDir, "config.worktree"),
      ...(env.GIT_CONFIG_GLOBAL === undefined
        ? homes.flatMap((home) => [
            path.join(home, ".gitconfig"),
            path.join(home, ".config", "git", "config"),
          ])
        : [env.GIT_CONFIG_GLOBAL]),
      ...(env.XDG_CONFIG_HOME ? [path.join(env.XDG_CONFIG_HOME, "git", "config")] : []),
      ...(env.GIT_CONFIG_SYSTEM === undefined ? SYSTEM_CONFIG_FILES : [env.GIT_CONFIG_SYSTEM]),
    ].filter((file) => path.isAbsolute(file));
  };

  const readFiles = async (files: Iterable<string>) =>
    new Map(
      await Promise.all([...files].map(async (file) => [file, await readOrNull(file)] as const)),
    );
  const sameFiles = (
    left: ReadonlyMap<string, string | null>,
    right: ReadonlyMap<string, string | null>,
  ) => [...left].every(([file, contents]) => right.get(file) === contents);

  /** The files a config listing named that `known` does not cover, present or not. */
  const listedFiles = (
    cwd: string,
    listed: NonNullable<ReturnType<typeof parseListing>>,
    known: ReadonlyMap<string, string | null>,
    repository: Repository,
    homes: ReadonlyArray<string>,
  ) => {
    const found = new Set<string>();
    for (const { origin, entry } of listed) {
      if (origin === "command line:") continue;
      if (!origin.startsWith("file:")) throw new AskGit();
      const file = path.resolve(cwd, origin.slice("file:".length));
      found.add(file);
      const [key, value] = entry;
      if (key.startsWith("includeif.onbranch:")) found.add(path.join(repository.gitDir, "HEAD"));
      if (!/^include(?:if\..*)?\.path$/s.test(key)) continue;
      // Git resolves ~user, %(prefix) and :(optional) by rules of its own.
      if (value === null || /^(?:~[^/\\]|%|:)/.test(value)) throw new AskGit();
      if (value.startsWith("~")) {
        for (const home of homes) found.add(path.join(home, value.slice(1)));
      } else found.add(path.resolve(path.dirname(file), value));
    }
    return [...found].filter((file) => !known.has(file));
  };

  const isSettled = async (file: string, before: number) => {
    try {
      const { mtimeMs, ctimeMs } = await NodeFSP.lstat(file);
      return Math.max(mtimeMs, ctimeMs) < before - SETTLED_MS;
    } catch (cause) {
      if (isMissing(cause)) return true;
      throw cause;
    }
  };

  const currentSnapshot = async (key: string, now: number) => {
    const snapshot = snapshots.get(key);
    if (snapshot === undefined || now - snapshot.listedAt > SNAPSHOT_MAX_AGE_MS) return undefined;
    return sameFiles(snapshot.files, await readFiles(snapshot.files.keys())) ? snapshot : undefined;
  };

  const readPackedRefs = async (commonDir: string) => {
    const file = path.join(commonDir, "packed-refs");
    let info;
    try {
      info = await NodeFSP.stat(file, { bigint: true });
    } catch (cause) {
      if (isMissing(cause)) return "";
      throw cause;
    }
    const stamp = [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(":");
    const known = packedRefs.get(file);
    if (known?.stamp === stamp) return known.text;
    const text = (await readOrNull(file)) ?? "";
    // oxlint-disable-next-line effecttsgo/global-date -- Compared with file times, which the system clock sets.
    if (Number(info.mtimeMs) < Date.now() - SETTLED_MS)
      remember(packedRefs, file, { stamp, text }, 32);
    return text;
  };

  /** What a ref holds: another ref's name, an object, or null for no such ref. */
  const readRef = async (repository: Repository, ref: string) => {
    const file =
      ref === "HEAD"
        ? path.join(repository.gitDir, "HEAD")
        : path.join(repository.commonDir, ...ref.split("/"));
    let contents: string | null;
    try {
      // An old Git could make HEAD a symlink, whose target this would read as HEAD.
      if (ref === "HEAD" && !(await NodeFSP.lstat(file)).isFile()) throw new AskGit();
      contents = await readOrNull(file);
    } catch (cause) {
      // A folder other branches are nested in; the ref itself can only be packed.
      if ((cause as NodeJS.ErrnoException).code !== "EISDIR") throw cause;
      contents = null;
    }
    if (contents !== null) {
      const target = /^ref: (\S+)\n?$/.exec(contents)?.[1];
      if (target !== undefined) return { target };
      const oid = contents.replace(/\s+$/, "");
      if (!OID.test(oid)) throw new AskGit();
      return { oid };
    }
    if (ref === "HEAD") throw new AskGit();
    const packed = await readPackedRefs(repository.commonDir);
    const at = packed.indexOf(` ${ref}\n`);
    if (at === -1) return null;
    const oid = packed.slice(packed.lastIndexOf("\n", at) + 1, at);
    if (!OID.test(oid)) throw new AskGit();
    return { oid };
  };

  /** A ref with everything it names in turn. */
  const describeRef = async (repository: Repository, ref: string): Promise<string> => {
    let described = "";
    let name = ref;
    for (let depth = 0; depth < 5; depth++) {
      const held = await readRef(repository, name);
      if (held === null) return `${described}-`;
      if (held.target === undefined) return `${described}${held.oid}`;
      if (!isPlainRef(held.target)) throw new AskGit();
      described += `${held.target}>`;
      name = held.target;
    }
    throw new AskGit();
  };

  /** Every ref below `folder` that has a file of its own, with what the file says. */
  const readLooseRefs = async (
    gitDir: string,
    folder: string,
    skipped: ReadonlyArray<string>,
    found: string[],
  ): Promise<void> => {
    let files;
    try {
      files = await NodeFSP.readdir(path.join(gitDir, ...folder.split("/")), {
        withFileTypes: true,
      });
    } catch (cause) {
      if (isMissing(cause)) return;
      throw cause;
    }
    const refs: string[] = [];
    for (const file of files.toSorted((a, b) => (a.name < b.name ? -1 : 1))) {
      const ref = `${folder}/${file.name}`;
      if (file.isDirectory()) {
        if (!skipped.includes(`${ref}/`)) await readLooseRefs(gitDir, ref, skipped, found);
      } else if (!file.isFile()) throw new AskGit();
      else if (!ref.endsWith(".lock")) refs.push(ref);
    }
    if (found.length + refs.length > MAX_LOOSE_REFS) throw new AskGit();
    found.push(
      ...(await Promise.all(
        refs.map(async (ref) => `${ref}=${await readOrNull(path.join(gitDir, ...ref.split("/")))}`),
      )),
    );
  };

  const describeEveryRef = async (
    { gitDir, commonDir }: Repository,
    entries: ReadonlyArray<ConfigEntry>,
    inputs: Inputs,
  ) => {
    if (entries.some(([key]) => key === "extensions.refstorage")) throw new AskGit();
    if (inputs.shortUpstream) {
      // A file of a followed branch's short name beside HEAD makes Git print the longer one.
      const shorts = new Set(
        entries.flatMap(([key, remote]) => {
          const branch = /^branch\.(.+)\.remote$/s.exec(key)?.[1];
          if (branch === undefined) return [];
          const merge = entries.findLast(([entry]) => entry === `branch.${branch}.merge`)?.[1];
          const name = merge?.replace(/^refs\/heads\//, "");
          return name ? [remote === "." ? name : `${remote}/${name}`] : [];
        }),
      );
      if (shorts.size > MAX_LOOSE_REFS) throw new AskGit();
      const beside = await Promise.all(
        [...shorts].map((short) => readOrNull(path.join(gitDir, ...short.split("/")))),
      );
      if (beside.some((contents) => contents !== null)) throw new AskGit();
    }
    const skipped = inputs.everyRef === "all" ? [] : CHECKPOINT_PREFIXES;
    const found: string[] = [];
    await readLooseRefs(commonDir, "refs", skipped, found);
    // A worktree keeps a few refs of its own, such as those of a bisect.
    if (gitDir !== commonDir) await readLooseRefs(gitDir, "refs", skipped, found);
    const digest = NodeCrypto.createHash("sha256").update(joinParts(found));
    // After the files: packing writes this one first and removes them later.
    return digest.update(await readPackedRefs(commonDir)).digest("hex");
  };

  const requireNothingBelow = async (repository: Repository, ref: string) => {
    if ((await readPackedRefs(repository.commonDir)).includes(` ${ref}/`)) throw new AskGit();
    await requireEmpty(path.join(repository.commonDir, ...ref.split("/")));
  };
  const requireEmpty = async (directory: string) => {
    try {
      if ((await NodeFSP.readdir(directory)).length > 0) throw new AskGit();
    } catch (cause) {
      if (!isMissing(cause)) throw cause;
    }
  };

  /** The ref a branch follows, or null when nothing in config says it follows one. */
  const upstreamOf = (entries: ReadonlyArray<ConfigEntry>, branch: string) => {
    const values = (key: string) =>
      entries.filter(([entry]) => entry === key).map(([, value]) => value);
    const remotes = values(`branch.${branch}.remote`);
    const merges = values(`branch.${branch}.merge`);
    if (remotes.length === 0 && merges.length === 0) return null;
    const remote = remotes.at(-1);
    const merge = merges[0];
    if (!remote || !merge || merges.length > 1 || !isPlainRef(merge)) throw new AskGit();
    if (remote === ".") return merge;
    const fetches = values(`remote.${remote}.fetch`);
    const destination = /^\+?refs\/heads\/\*:(refs\/remotes\/.+\/)\*$/.exec(fetches[0] ?? "")?.[1];
    const tracked = `${destination}${merge.slice("refs/heads/".length)}`;
    if (
      fetches.length !== 1 ||
      destination === undefined ||
      !merge.startsWith("refs/heads/") ||
      !isPlainRef(tracked)
    )
      throw new AskGit();
    return tracked;
  };

  /**
   * What Git prints about a commit still in a file of its own, as every new checkpoint is: its
   * name, or the fields a capture reads of the checkpoint before it. Undefined to ask Git.
   */
  const lookUpCommit = async (
    repository: Repository,
    entries: ReadonlyArray<ConfigEntry>,
    command: ReadonlyArray<string>,
    accepted: ReadonlySet<string>,
  ): Promise<GitOutput | undefined> => {
    const wantsFields = command[0] === "log";
    if (
      wantsFields
        ? command[1] !== "--no-walk" || command[2] !== "--format=%H %T %ct %P%n%B"
        : command[0] !== "rev-parse" || command[1] !== "--verify" || command[2] !== "--quiet"
    )
      return undefined;
    const ref = /^(.+)\^\{commit\}$/.exec(command[3] ?? "")?.[1];
    if (
      command.length !== 4 ||
      ref === undefined ||
      ![CHECKPOINT_REFS_PREFIX, T3_CODE_CHECKPOINT_REFS_PREFIX].some((prefix) =>
        ref.startsWith(`${prefix}/`),
      )
    )
      return undefined;
    const print = (stdout: string, exitCode = 0) => ({
      exitCode,
      stdout,
      stderr: "",
      stdoutTruncated: false,
    });
    const held = await readRef(repository, ref);
    if (held === null) return wantsFields ? undefined : print("", 1);
    if (!accepted.has(command[0]!)) return undefined;
    const { oid } = held;
    if (oid === undefined) return undefined;
    const { commonDir } = repository;
    const compressed = await NodeFSP.readFile(
      path.join(commonDir, "objects", oid.slice(0, 2), oid.slice(2)),
    );
    if (compressed.length > MAX_LOOSE_COMMIT_BYTES) return undefined;
    const object = NodeZlib.inflateSync(compressed, { maxOutputLength: 1 << 20 }).toString();
    const body = object.slice(object.indexOf("\0") + 1);
    if (object !== `commit ${Buffer.byteLength(body)}\0${body}`) return undefined;
    if (!wantsFields) return print(`${oid}\n`);
    // Git can print another history or encoding than the commit's own.
    if (
      (await readOrNull(path.join(commonDir, "shallow"))) !== null ||
      (await readOrNull(path.join(commonDir, "info", "grafts"))) !== null ||
      entries.some(([key]) => key.startsWith("i18n."))
    )
      return undefined;
    const fields =
      /^tree ([\da-f]+)\n((?:parent [\da-f]+\n)*)author [^\n]*\ncommitter [^\n]*> (\d+) [+-]\d{4}\n\n(.*)$/s.exec(
        body,
      );
    if (fields === null || body.includes("\uFFFD")) return undefined;
    const [, tree = "", parents = "", committedAt = "", message = ""] = fields;
    const parentOids = [...parents.matchAll(/parent ([\da-f]+)\n/g)].map((parent) => parent[1]);
    return print(`${oid} ${tree} ${committedAt} ${parentOids.join(" ")}\n${message}\n`);
  };

  /**
   * HEAD's latest moves, as `log --walk-reflogs` prints them from the file it keeps them in.
   * Undefined to ask Git.
   */
  const lookUpHeadMoves = async (
    repository: Repository,
    entries: ReadonlyArray<ConfigEntry>,
    command: ReadonlyArray<string>,
  ): Promise<GitOutput | undefined> => {
    if (
      command[1] !== "--walk-reflogs" ||
      command[5] !== "--format=%H %gd %gs" ||
      entries.some(([key]) => key.startsWith("i18n."))
    )
      return undefined;
    const contents = await readOrNull(path.join(repository.gitDir, "logs", "HEAD"));
    if (!contents?.endsWith("\n") || (await describeRef(repository, "HEAD")).endsWith("-"))
      return undefined;
    const moves: string[] = [];
    for (const line of contents.slice(0, -1).split("\n").slice(-Number(command[3])).toReversed()) {
      const move = /^[\da-f]{40,64} ([\da-f]{40,64}) [^\t]*> (\d+) [+-]\d{4}(?:\t(.*))?$/.exec(
        line,
      );
      if (move === null || /^0+$/.test(move[1]!)) return undefined;
      moves.push(`${move[1]} HEAD@{${move[2]}} ${move[3] ?? ""}\n`);
    }
    const stdout = Buffer.from(moves.join(""), "latin1").toString();
    if (stdout.includes("\uFFFD")) return undefined;
    return { exitCode: 0, stdout, stderr: "", stdoutTruncated: false };
  };

  /** The paths Git printed before, with the commit HEAD is on now in place of the one then. */
  const lookUpPathsAndHead = async (
    repository: Repository,
    paths: GitOutput | undefined,
  ): Promise<GitOutput | undefined> => {
    if (paths === undefined) return undefined;
    const head = (await describeRef(repository, "HEAD")).split(">").at(-1)!;
    // Git prints the paths and then exits 1 on a branch without a commit.
    return head === "-"
      ? { ...paths, exitCode: 1 }
      : { ...paths, stdout: `${paths.stdout}${head}\n` };
  };

  const describeInputs = async (
    repository: Repository,
    entries: ReadonlyArray<ConfigEntry>,
    inputs: Inputs,
  ) => {
    const { gitDir, commonDir } = repository;
    const described: string[] = [];
    if (inputs.headName) {
      const head = await readRef(repository, "HEAD");
      const target = head?.target;
      // The branch HEAD names could itself be a symbolic ref, which Git would follow.
      if (target !== undefined) {
        if (!isPlainRef(target)) throw new AskGit();
        if ((await readRef(repository, target))?.target !== undefined) throw new AskGit();
      }
      described.push(target ?? "detached");
    }
    const refs = new Set(inputs.refs);
    for (const branch of inputs.upstreamsOf ?? []) {
      refs.add(`refs/heads/${branch}`);
      const upstream = upstreamOf(entries, branch);
      if (upstream === null) continue;
      refs.add(upstream);
      if (inputs.shortUpstream) {
        const short = upstream.replace(/^refs\/(?:heads|remotes)\//, "");
        for (const name of [
          `refs/${short}`,
          `refs/tags/${short}`,
          `refs/heads/${short}`,
          `refs/remotes/${short}`,
          `refs/remotes/${short}/HEAD`,
        ]) {
          if (name !== upstream) refs.add(name);
        }
        if ((await readOrNull(path.join(gitDir, ...short.split("/")))) !== null) throw new AskGit();
      }
    }
    if (refs.size > 0) {
      if (entries.some(([key]) => key === "extensions.refstorage")) throw new AskGit();
      described.push(
        ...(await Promise.all(
          [...refs].map(async (ref) => `${ref}=${await describeRef(repository, ref)}`),
        )),
      );
    } else if (inputs.headName && entries.some(([key]) => key === "extensions.refstorage")) {
      throw new AskGit();
    }
    if (inputs.everyRef) described.push(await describeEveryRef(repository, entries, inputs));
    await Promise.all((inputs.listed ?? []).map((ref) => requireNothingBelow(repository, ref)));
    if (inputs.history) {
      await requireNothingBelow(repository, "refs/replace");
      described.push(
        ...(
          await Promise.all([
            readOrNull(path.join(commonDir, "shallow")),
            readOrNull(path.join(commonDir, "info", "grafts")),
          ])
        ).map((contents) => contents ?? "-"),
      );
    }
    if (inputs.reflog) described.push(`${await readOrNull(path.join(gitDir, "logs", "HEAD"))}`);
    if (inputs.legacyRemotes) {
      await requireEmpty(path.join(commonDir, "remotes"));
      await requireEmpty(path.join(commonDir, "branches"));
    }
    return joinParts(described);
  };

  /** Runs file reads whose every failure means only Git can tell. */
  const attempt = <A>(read: () => Promise<A>) =>
    Effect.tryPromise({ try: read, catch: () => new AskGit() }).pipe(
      Effect.orElseSucceed(() => undefined),
    );

  const answer: GitAnswers["Service"]["answer"] = Effect.fnUntraced(function* (question, ask) {
    const command = [...question.args];
    let cwd = question.cwd;
    let explicitGitDir: string | undefined;
    if (command[0] === "-C" && command.length > 2)
      cwd = path.resolve(cwd, command.splice(0, 2)[1]!);
    if (command[0] === "--git-dir" && command.length > 2) explicitGitDir = command.splice(0, 2)[1]!;
    if (command[0] === "-c" && command[1] === "log.showSignature=false") command.splice(0, 2);
    const inputs = inputsOf(command);
    if (inputs === undefined || (inputs.location && explicitGitDir !== undefined))
      return yield* ask(question.args);
    const environment = readEnvironment(question.env);
    if (environment === undefined) return yield* ask(question.args);

    const repository = yield* attempt(() => findRepository(cwd, explicitGitDir));
    if (repository === undefined) return yield* ask(question.args);
    const snapshotKey = `${repository.identity}\0${environment.files}`;

    const listConfig = Effect.gen(function* () {
      const before = yield* attempt(() => readFiles(baseConfigFiles(repository, environment)));
      if (before === undefined) return;
      const startedAt = yield* Clock.currentTimeMillis;
      // oxlint-disable-next-line effecttsgo/global-date-in-effect -- Compared with file times, which the system clock sets.
      const wallStartedAt = Date.now();
      const target =
        explicitGitDir === undefined ? ["-C", cwd] : ["-C", cwd, "--git-dir", explicitGitDir];
      const listing = yield* ask([...target, "config", "--list", "--show-origin", "-z"]).pipe(
        Effect.option,
      );
      if (listing._tag === "None") return;
      const { exitCode, stdout, stderr, stdoutTruncated } = listing.value;
      if (exitCode !== 0 || stderr !== "" || stdoutTruncated || stdout.includes("\uFFFD")) return;
      const listed = parseListing(stdout);
      if (listed === undefined) return;
      yield* attempt(async () => {
        const local = path.join(repository.commonDir, "config");
        const origins = listed.map(({ origin }) => path.resolve(cwd, origin.replace(/^file:/, "")));
        // Git leaves the repository's own config out where it would refuse the repository.
        const realLocal = await NodeFSP.realpath(local);
        let trusted = false;
        for (const origin of new Set(origins)) {
          if (path.basename(origin) !== "config") continue;
          trusted ||= (await NodeFSP.realpath(origin)) === realLocal;
        }
        if (!trusted) return;
        const extra = listedFiles(cwd, listed, before, repository, environment.homes);
        const settled = await Promise.all(extra.map((file) => isSettled(file, wallStartedAt)));
        if (settled.includes(false)) return;
        const files = await readFiles([...before.keys(), ...extra]);
        if (!sameFiles(before, files)) return;
        const entries = listed
          .filter(({ origin }) => origin !== "command line:")
          .map(({ entry }) => entry);
        remember(
          snapshots,
          snapshotKey,
          { files, entries, listedAt: startedAt, answers: new Map(), accepted: new Set<string>() },
          MAX_SNAPSHOTS,
        );
      });
    });

    const readSnapshot = Effect.flatMap(Clock.currentTimeMillis, (now) =>
      attempt(() => currentSnapshot(snapshotKey, now)),
    );
    let snapshot = yield* readSnapshot;
    if (snapshot === undefined) {
      const listing = listings.get(snapshotKey);
      if (listing !== undefined) yield* Deferred.await(listing);
      else {
        const done = Deferred.makeUnsafe<void>();
        listings.set(snapshotKey, done);
        yield* listConfig.pipe(
          Effect.ensuring(
            Effect.sync(() => {
              listings.delete(snapshotKey);
              Deferred.doneUnsafe(done, Effect.void);
            }),
          ),
        );
      }
      snapshot = yield* readSnapshot;
      if (snapshot === undefined) return yield* ask(question.args);
    }
    const { answers, accepted } = snapshot;
    const entries = [...snapshot.entries, ...environment.entries];

    const describe = attempt(() => describeInputs(repository, entries, inputs));
    const described = yield* describe;
    if (described === undefined) return yield* ask(question.args);
    const headFollowsPaths =
      inputs.location === true && command.slice(-3).join(" ") === "--verify --quiet HEAD";
    const asker = joinParts([
      question.cwd,
      ...question.args,
      "",
      ...environment.entries.flat(),
      "",
      ...environment.language,
    ]);
    const key = joinParts([asker, described]);
    const within = (output: GitOutput) => output.stdout.length <= question.maxOutputBytes / 3;
    const known = answers.get(key);
    if (known !== undefined && within(known)) {
      remember(answers, key, known, MAX_ANSWERS);
      return known;
    }
    const found =
      lookUpConfig(command, entries) ??
      (headFollowsPaths
        ? yield* attempt(() => lookUpPathsAndHead(repository, answers.get(asker)))
        : undefined) ??
      (yield* attempt(() => lookUpCommit(repository, entries, command, accepted))) ??
      (command[0] === "log"
        ? yield* attempt(() => lookUpHeadMoves(repository, entries, command))
        : undefined);
    if (found !== undefined && within(found)) return found;
    const askingKey = `${snapshotKey}\0${key}`;
    const asked = asking.get(askingKey);
    if (asked !== undefined) {
      const shared = yield* Deferred.await(asked);
      if (shared !== undefined && within(shared)) return shared;
      return yield* ask(question.args);
    }
    const done = Deferred.makeUnsafe<GitOutput | undefined>();
    asking.set(askingKey, done);
    let settled: GitOutput | undefined;
    return yield* Effect.gen(function* () {
      const output = yield* ask(question.args);
      if (
        isRepeatable(output) &&
        !output.stdoutTruncated &&
        output.stdout.length <= MAX_ANSWER_LENGTH &&
        (yield* readSnapshot) === snapshot &&
        (yield* describe) === described
      ) {
        const { exitCode, stdout, stderr, stdoutTruncated } = output;
        settled = { exitCode, stdout, stderr, stdoutTruncated };
        remember(answers, key, settled, MAX_ANSWERS);
        const headAt = headFollowsPaths ? stdout.search(/[\da-f]{40,64}\n$/) : -1;
        // The paths alone, which stay as they are when HEAD moves.
        if (headAt > 0 && exitCode === 0)
          remember(answers, asker, { ...settled, stdout: stdout.slice(0, headAt) }, MAX_ANSWERS);
        if (exitCode === 0) accepted.add(command[0]!);
      }
      return output;
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          asking.delete(askingKey);
          Deferred.doneUnsafe(done, Effect.succeed(settled));
        }),
      ),
    );
  });

  return GitAnswers.of({ answer });
});

export const layer = Layer.effect(GitAnswers, make);
