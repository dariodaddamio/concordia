// oxlint-disable effecttsgo/node-builtin-import -- One lstat with nanoseconds per changed file, which the FileSystem service does not report.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";

const MAX_ENTRIES = 20_000;
// One lstat takes microseconds, and twenty times the processor time as a promise.
const ENTRIES_AT_ONCE = 200;
// FAT keeps times to two seconds. A file touched later than this could change again unseen.
const SETTLED_MS = 3_000;

/**
 * Identifies changed files and all inside changed folders without reading them, as Git's index
 * does, change times included. Undefined for too many files. `settled` is whether a later edit of
 * any of them is sure to give another stamp.
 */
export async function stampChangedFiles(
  root: string,
  paths: Iterable<string>,
  now: number,
): Promise<{ readonly stamp: string; readonly settled: boolean } | undefined> {
  const stamped = new Map<string, string>();
  const pending = new Set<string>([".gitattributes"]);
  for (const path of paths) {
    pending.add(path.replace(/\/$/, ""));
    for (let end = path.indexOf("/"); end !== -1; end = path.indexOf("/", end + 1))
      pending.add(`${path.slice(0, end)}/.gitattributes`);
  }
  let latest = 0;
  while (pending.size > 0) {
    if (stamped.size + pending.size > MAX_ENTRIES) return undefined;
    const batch = [...pending];
    pending.clear();
    for (const [index, path] of batch.entries()) {
      if (index > 0 && index % ENTRIES_AT_ONCE === 0) await NodeTimersPromises.setImmediate();
      const file = NodePath.join(root, path);
      try {
        const info = NodeFS.lstatSync(file, { bigint: true, throwIfNoEntry: false });
        if (info === undefined) {
          stamped.set(path, "-");
          continue;
        }
        if (info.isDirectory()) {
          const names = NodeFS.readdirSync(file);
          stamped.set(path, `/${names.length}`);
          for (const name of names) pending.add(`${path}/${name}`);
          continue;
        }
        latest = Math.max(latest, Number(info.mtimeMs), Number(info.ctimeMs));
        stamped.set(
          path,
          [info.mode, info.size, info.dev, info.ino, info.mtimeNs, info.ctimeNs].join(":"),
        );
      } catch (cause) {
        const code = (cause as NodeJS.ErrnoException).code;
        if (code !== "ENOENT" && code !== "ENOTDIR") throw cause;
        stamped.set(path, "-");
      }
    }
  }
  return {
    stamp: [...stamped]
      .toSorted(([left], [right]) => (left < right ? -1 : 1))
      .map(([path, state]) => `${path}\0${state}`)
      .join("\0"),
    settled: latest < now - SETTLED_MS,
  };
}
