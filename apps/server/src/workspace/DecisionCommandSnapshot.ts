// oxlint-disable effecttsgo/node-builtin-import -- opens with O_NOFOLLOW and compares file ids of open handles, which Effect's FileSystem cannot do
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { isSecretPath } from "@concordia/shared/decisionCommand";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/**
 * Copies what a recorded command reads into a folder of the server, so the program never opens a
 * path the agent can change while it runs. Every file is checked through its open handle.
 */

const COPIES_AT_ONCE = 16;
const CHUNK_BYTES = 1 << 20;

export interface SnapshotLimits {
  readonly files: number;
  readonly bytes: number;
}
const SEARCH_LIMITS: SnapshotLimits = { files: 50_000, bytes: 500_000_000 };
const REPOSITORY_LIMITS: SnapshotLimits = { files: 100_000, bytes: 500_000_000 };

export class SnapshotError extends Schema.TaggedError<SnapshotError>()("SnapshotError", {
  /** `elsewhere`: a file is a link, or is also reachable from outside the folder. */
  reason: Schema.Literals(["tooLarge", "elsewhere", "malformed", "failed"]),
  cause: Schema.optionalKey(Schema.Defect()),
  path: Schema.String,
}) {}
const isSnapshotError = Schema.is(SnapshotError);

/** Runs async file work that an interrupt ends, and waits until it has let go of its files. */
export const settled = <A>(work: (signal: AbortSignal) => Promise<A>) =>
  Effect.callback<A, SnapshotError>((resume) => {
    const controller = new AbortController();
    const running = work(controller.signal);
    running.then(
      (value) => resume(Effect.succeed(value)),
      (error: unknown) =>
        resume(
          Effect.fail(
            isSnapshotError(error)
              ? error
              : new SnapshotError({ reason: "failed", path: "", cause: error }),
          ),
        ),
    );
    return Effect.promise(async () => {
      controller.abort();
      await running.catch(() => {});
    });
  });

const READ_FLAGS =
  // O_NONBLOCK keeps a pipe the agent put here from holding a file thread for good.
  NodeFS.constants.O_RDONLY |
  (NodeFS.constants.O_NOFOLLOW ?? 0) |
  (NodeFS.constants.O_NONBLOCK ?? 0);

// What Windows answers when a file system has no number that fits.
const NO_NUMBER: ReadonlySet<bigint> = new Set([0n, -1n, 0xffff_ffff_ffff_ffffn]);

/** Tells an open file or folder from every other one, or returns null when nothing does. */
async function identityOf(handle: NodeFSP.FileHandle): Promise<string | null> {
  const { dev, ino } = await handle.stat({ bigint: true });
  return NO_NUMBER.has(ino) ? null : `${dev}:${ino}`;
}

async function identityAt(target: string): Promise<string | null> {
  const handle = await NodeFSP.open(target, READ_FLAGS).catch(() => null);
  if (handle === null) return null;
  try {
    return await identityOf(handle);
  } finally {
    await handle.close();
  }
}

/**
 * The names that lead from `folder` to `real`, a path without links, or `outside`. It compares open
 * folders and not their names: Windows can have two folders that differ only in case. Null means
 * that nobody can tell, so a caller must refuse.
 */
export async function placeBelow(
  folder: string,
  real: string,
): Promise<ReadonlyArray<string> | "outside" | null> {
  const root = await identityAt(folder);
  const names: string[] = [];
  for (let place = real; root !== null; place = NodePath.dirname(place)) {
    const identity = await identityAt(place);
    if (identity === null) return null;
    if (identity === root) return names;
    if (NodePath.dirname(place) === place) return "outside";
    names.unshift(NodePath.basename(place));
  }
  return null;
}

/**
 * Whether the open file is the one at `target` and has no other name. `target` is spelled as the
 * file system spells it, so a folder on the way that was swapped for a link gives another path.
 */
async function isOpenAt(
  platform: NodeJS.Platform,
  handle: NodeFSP.FileHandle,
  target: string,
): Promise<boolean> {
  const opened = await handle.stat({ bigint: true });
  // A second name can lie outside the folder, and nothing tells where.
  if (!opened.isFile() || opened.nlink !== 1n) return false;
  if (platform === "linux") {
    // The kernel's own answer for this handle, which no later swap changes.
    return (await NodeFSP.readlink(`/proc/self/fd/${handle.fd}`)) === target;
  }
  const identity = await identityOf(handle);
  if (identity === null) return false;
  // Elsewhere only paths can be asked, so ask on both sides of the comparison.
  for (let round = 0; round < 2; round += 1) {
    if ((await NodeFSP.realpath(target)) !== target) return false;
    if ((await identityAt(target)) !== identity) return false;
  }
  return (await NodeFSP.realpath(target)) === target;
}

/** Opens a regular file that lies at exactly this real path, or returns null. */
async function openContained(
  platform: NodeJS.Platform,
  target: string,
): Promise<NodeFSP.FileHandle | null> {
  const handle = await NodeFSP.open(target, READ_FLAGS).catch(() => null);
  if (handle === null) return null;
  const contained = await isOpenAt(platform, handle, target).catch(() => false);
  if (contained) return handle;
  await handle.close();
  return null;
}

/**
 * Reads a small contained file, or returns null when it is missing or a link. `accept` hears its
 * size first, and throws when that is too much.
 */
export async function readContained(
  platform: NodeJS.Platform,
  target: string,
  accept: (bytes: number) => void,
): Promise<string | null> {
  const handle = await openContained(platform, target);
  if (handle === null) return null;
  try {
    const { size } = await handle.stat();
    accept(size);
    // No more than was accepted, also when the file grows meanwhile.
    const { bytesRead, buffer } = await handle.read(Buffer.alloc(size), 0, size, 0);
    return buffer.toString("utf8", 0, bytesRead);
  } finally {
    await handle.close();
  }
}

const namesIn = (folder: string) =>
  NodeFSP.readdir(folder, { withFileTypes: true }).catch((): NodeFS.Dirent[] => []);

class Copier {
  #files = 0;
  #bytes = 0;
  readonly platform: NodeJS.Platform;
  readonly signal: AbortSignal;
  readonly limits: SnapshotLimits;

  constructor(platform: NodeJS.Platform, signal: AbortSignal, limits: SnapshotLimits) {
    this.platform = platform;
    this.signal = signal;
    this.limits = limits;
  }

  /** Counts a file or folder before it is read, so a huge folder ends the walk early. */
  count(target: string) {
    this.signal.throwIfAborted();
    this.#files += 1;
    if (this.#files > this.limits.files) {
      throw new SnapshotError({ reason: "tooLarge", path: target });
    }
  }

  /** Counts bytes before they are written. */
  take(bytes: number, target: string) {
    this.#bytes += bytes;
    if (this.#bytes > this.limits.bytes) {
      throw new SnapshotError({ reason: "tooLarge", path: target });
    }
  }

  /**
   * Returns false, and copies nothing, when the file is not a plain file of the folder, or is a
   * program or library where none may be.
   */
  async copy(target: string, destination: string, allowsPrograms = true): Promise<boolean> {
    const source = await openContained(this.platform, target);
    if (source === null) return false;
    try {
      const { size } = await source.stat();
      const buffer = Buffer.allocUnsafe(Math.min(CHUNK_BYTES, size + 1));
      let { bytesRead } = await source.read(buffer, 0, buffer.length, null);
      if (!allowsPrograms && buffer.toString("latin1", 0, Math.min(bytesRead, 2)) === "MZ") {
        return false;
      }
      await NodeFSP.mkdir(NodePath.dirname(destination), { recursive: true });
      const copy = await NodeFSP.open(destination, "wx", 0o600);
      try {
        while (bytesRead > 0) {
          this.signal.throwIfAborted();
          this.take(bytesRead, target);
          await copy.write(buffer, 0, bytesRead);
          ({ bytesRead } = await source.read(buffer, 0, buffer.length, null));
        }
        return true;
      } finally {
        await copy.close();
      }
    } finally {
      await source.close();
    }
  }

  async all<A>(items: ReadonlyArray<A>, work: (item: A) => Promise<void>) {
    const queue = items.values();
    const lanes = await Promise.allSettled(
      Array.from({ length: COPIES_AT_ONCE }, async () => {
        for (const item of queue) await work(item);
      }),
    );
    for (const lane of lanes) if (lane.status === "rejected") throw lane.reason;
  }
}

/**
 * Copies the files a search may read. Links, hard links, secret files and `node_modules` stay out,
 * and hidden files too unless the search asks for them. `folder` is a real path, and `paths` are
 * real ones below it, named from there.
 */
export const snapshotSearch = (input: {
  readonly folder: string;
  readonly paths: ReadonlyArray<string>;
  readonly includeHidden: boolean;
  readonly destination: string;
  readonly platform: NodeJS.Platform;
  readonly limits?: SnapshotLimits;
}) =>
  settled(async (signal) => {
    const { folder, destination } = input;
    const copier = new Copier(input.platform, signal, input.limits ?? SEARCH_LIMITS);
    const files = new Set<string>();
    const add = (name: string) => {
      if (files.has(name)) return;
      copier.count(name);
      files.add(name);
    };
    const named = new Set<string>();
    const folders: string[] = [];
    for (const name of input.paths) {
      const info = await NodeFSP.lstat(NodePath.join(folder, name));
      if (info.isDirectory()) {
        await NodeFSP.mkdir(NodePath.join(destination, name), { recursive: true });
        folders.push(name);
      } else {
        add(name);
        named.add(name);
      }
    }
    for (let current = folders.pop(); current !== undefined; current = folders.pop()) {
      copier.count(current);
      for (const entry of await namesIn(NodePath.join(folder, current))) {
        if (isSecretPath(entry.name) || (entry.name.startsWith(".") && !input.includeHidden)) {
          continue;
        }
        const name = NodePath.join(current, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== "node_modules") folders.push(name);
        } else if (entry.isFile()) {
          add(name);
        }
      }
    }
    await copier.all([...files], async (name) => {
      const copied = await copier.copy(
        NodePath.join(folder, name),
        NodePath.join(destination, name),
        // The search starts in the copy, and Windows also loads libraries from there.
        input.platform !== "win32" || NodePath.dirname(name) !== ".",
      );
      if (!copied && named.has(name)) {
        throw new SnapshotError({ reason: "elsewhere", path: name });
      }
    });
  });

const HASH = "[0-9a-f]{40}(?:[0-9a-f]{24})?";
const REF_NAME = "refs/(?!.*\\.\\.)[^\\s\\\\]+";
const REF_FILE = new RegExp(`^(?:ref: ${REF_NAME}|${HASH})\\r?\\n?$`);
const PACKED_REF = new RegExp(`^(?:#.*|\\^${HASH}|${HASH} ${REF_NAME})?$`);
const REFLOG_LINE = new RegExp(`^(?:${HASH} ${HASH} .*)?$`);
const SMALL_FILE_BYTES = 16_000_000;

/**
 * Builds a bare repository of the server from an agent's: its objects, and the refs that read as
 * refs. Its config is written here, so no include, order file, alternate or filter of the project
 * exists for Git. `gitDirectory` is the chat's own one, which differs in a worktree.
 */
export const snapshotRepository = (input: {
  readonly gitDirectory: string;
  readonly commonDirectory: string;
  readonly includeReflogs: boolean;
  readonly destination: string;
  readonly platform: NodeJS.Platform;
  readonly limits?: SnapshotLimits;
}) =>
  settled(async (signal) => {
    const { gitDirectory, commonDirectory, destination } = input;
    const copier = new Copier(input.platform, signal, input.limits ?? REPOSITORY_LIMITS);
    const elsewhere = (target: string) => new SnapshotError({ reason: "elsewhere", path: target });
    let hashLength = 0;

    /** Copies one text file of Git's when it reads as one. Missing is fine, a link is not. */
    const copyText = async (
      parent: string,
      name: string,
      isValid: (text: string) => boolean,
      onInvalid: "skip" | "refuse",
    ) => {
      const target = NodePath.join(parent, name);
      const info = await NodeFSP.lstat(target).catch(() => null);
      if (info === null) return;
      copier.count(target);
      if (!info.isFile()) throw elsewhere(target);
      const text = await readContained(input.platform, target, (bytes) => {
        if (bytes > SMALL_FILE_BYTES) throw new SnapshotError({ reason: "tooLarge", path: target });
        copier.take(bytes, target);
      });
      if (text === null) throw elsewhere(target);
      if (!isValid(text)) {
        if (onInvalid === "skip") return;
        throw new SnapshotError({ reason: "malformed", path: target });
      }
      hashLength ||= /(?:^|\n)([0-9a-f]{40,64})/.exec(text)?.[1]?.length ?? 0;
      const written = NodePath.join(destination, name);
      await NodeFSP.mkdir(NodePath.dirname(written), { recursive: true });
      await NodeFSP.writeFile(written, text, { flag: "wx", mode: 0o600 });
    };
    const everyLine = (pattern: RegExp) => (text: string) =>
      text.split(/\r?\n/).every((line) => pattern.test(line));

    /** Walks a folder of Git's by real entries only. */
    const walk = async (name: string, visit: (name: string) => Promise<void>) => {
      const folders = [name];
      for (let current = folders.pop(); current !== undefined; current = folders.pop()) {
        copier.count(current);
        const parent = NodePath.join(commonDirectory, current);
        const info = await NodeFSP.lstat(parent).catch(() => null);
        if (info === null) continue;
        if (!info.isDirectory()) throw elsewhere(parent);
        for (const entry of await namesIn(parent)) {
          const child = `${current}/${entry.name}`;
          if (entry.isDirectory()) folders.push(child);
          else if (!entry.name.endsWith(".lock")) await visit(child);
        }
      }
    };

    for (const name of ["alternates", "http-alternates"]) {
      const target = NodePath.join(commonDirectory, "objects/info", name);
      if (await NodeFSP.lstat(target).catch(() => null)) throw elsewhere(target);
    }
    await NodeFSP.mkdir(NodePath.join(destination, "objects"), { recursive: true });
    await NodeFSP.mkdir(NodePath.join(destination, "refs"), { recursive: true });

    const isRef = (text: string) => REF_FILE.test(text);
    await copyText(gitDirectory, "HEAD", isRef, "refuse");
    await copyText(commonDirectory, "packed-refs", everyLine(PACKED_REF), "refuse");
    await copyText(commonDirectory, "shallow", everyLine(new RegExp(`^(?:${HASH})?$`)), "refuse");
    await walk("refs", (name) => copyText(commonDirectory, name, isRef, "skip"));
    if (input.includeReflogs) {
      await copyText(gitDirectory, "logs/HEAD", everyLine(REFLOG_LINE), "skip");
      await walk("logs/refs", (name) =>
        copyText(commonDirectory, name, everyLine(REFLOG_LINE), "skip"),
      );
    }

    const objects: string[] = [];
    await walk("objects", async (name) => {
      if (
        !/^objects\/(?:[0-9a-f]{2}\/[0-9a-f]{38}(?:[0-9a-f]{24})?|pack\/pack-[0-9a-f]+\.(?:pack|idx))$/.test(
          name,
        )
      ) {
        return;
      }
      copier.count(name);
      objects.push(name);
    });
    await copier.all(objects, async (name) => {
      const target = NodePath.join(commonDirectory, name);
      if (!(await copier.copy(target, NodePath.join(destination, name)))) throw elsewhere(target);
    });
    await NodeFSP.writeFile(
      NodePath.join(destination, "config"),
      hashLength === 64
        ? "[core]\n\trepositoryformatversion = 1\n\tbare = true\n[extensions]\n\tobjectformat = sha256\n"
        : "[core]\n\trepositoryformatversion = 0\n\tbare = true\n",
      { flag: "wx", mode: 0o600 },
    );
  });
