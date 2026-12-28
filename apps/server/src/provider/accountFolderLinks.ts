// oxlint-disable effecttsgo/node-builtin-import -- needs directory entry types, which Effect's FileSystem does not have
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as HostProcess from "@concordia/shared/HostProcess";
import * as Effect from "effect/Effect";

/** For all searched folders together. Past either limit the answer is "cannot be told". */
const LIMITS = { entries: 500_000, milliseconds: 20_000 };

const isGone = (cause: unknown) => {
  const code = (cause as NodeJS.ErrnoException).code;
  return code === "ENOENT" || code === "ENOTDIR";
};

/** Every place a link leads through that can be told from its text and from where it ends. */
async function targetsOf(link: string): Promise<ReadonlyArray<string>> {
  const direct = NodePath.resolve(NodePath.dirname(link), await NodeFSP.readlink(link));
  // What a link names can be missing now and come back, so a dead one counts by its parent.
  const ifThere = (path: string) =>
    NodeFSP.realpath(path).catch((cause: unknown) => {
      if (isGone(cause) || (cause as NodeJS.ErrnoException).code === "ELOOP") return undefined;
      throw cause;
    });
  const parent = await ifThere(NodePath.dirname(direct));
  const end = await ifThere(link);
  return [
    direct,
    ...(parent === undefined ? [] : [NodePath.join(parent, NodePath.basename(direct))]),
    ...(end === undefined ? [] : [end]),
  ];
}

async function search(
  folder: string,
  others: ReadonlyArray<string>,
  ignoresCase: boolean,
  limits: typeof LIMITS,
  signal: AbortSignal,
): Promise<boolean | undefined> {
  const fold = (path: string) => (ignoresCase ? path.toLowerCase() : path);
  const wanted = fold(folder);
  const isInside = (path: string) =>
    fold(path) === wanted || fold(path).startsWith(wanted + NodePath.sep);
  const stopAt = performance.now() + limits.milliseconds;
  const pending = [...others];
  let entries = 0;
  let unclear = false;
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const directory = next;
    signal.throwIfAborted();
    // The folder can be inside another account's. Links it has to itself keep nothing alive.
    if (isInside(directory)) continue;
    if (entries > limits.entries || performance.now() > stopAt) return undefined;
    const children = await NodeFSP.readdir(directory, { withFileTypes: true }).catch(
      (cause: unknown) => {
        // A directory that went away meanwhile holds no link any more.
        unclear ||= !isGone(cause);
        return [];
      },
    );
    entries += children.length;
    for (const child of children) {
      const path = NodePath.join(directory, child.name);
      if (child.isDirectory()) pending.push(path);
      if (!child.isSymbolicLink()) continue;
      const targets = await targetsOf(path).catch((cause: unknown) => {
        unclear ||= !isGone(cause);
        return [];
      });
      if (targets.some(isInside)) return true;
    }
  }
  return unclear ? undefined : false;
}

/**
 * Whether a link at any depth in the `others` leads into `folder`, all real paths without links.
 * Undefined when that cannot be told, which must count as yes. Reads names and links only, and does
 * not go on behind a link: what a link outside these folders leads to is not searched.
 */
export const isLinkedInto = Effect.fn("accountFolderLinks.isLinkedInto")(function* (
  folder: string,
  others: ReadonlyArray<string>,
  limits = LIMITS,
) {
  const platform = yield* HostProcess.Platform;
  const ignoresCase = platform === "win32" || platform === "darwin";
  return yield* Effect.promise((signal) => search(folder, others, ignoresCase, limits, signal));
});
