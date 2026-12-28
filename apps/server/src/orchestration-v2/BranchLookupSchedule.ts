import * as Context from "effect/Context";
import * as Layer from "effect/Layer";

const RECHECK_MIN_MS = 30 * 60 * 1_000;
const RECHECK_MAX_MS = 24 * 60 * 60 * 1_000;
const RECHECK_IDLE_DIVISOR = 12;
const RECHECKS_PER_SWEEP = 4;
// GitManager answers a branch again from memory for five minutes, so a second sweep asking within
// this starts no process. Kept shorter, since the lookup begins after its branch is selected.
const ANSWER_SHARED_MS = 4 * 60 * 1_000;

export interface SweepBranchLookups {
  /**
   * The branches a scheduled sweep looks up now: every one that last had a pull request, those
   * another sweep just looked up, and the few longest unread that had none and are due. One idle
   * a day is due every two hours.
   */
  readonly select: (
    nowMs: number,
    branches: ReadonlyArray<{ readonly key: string; readonly activityAtMs: number }>,
  ) => ReadonlySet<string>;
  readonly record: (key: string, nowMs: number, found: boolean) => void;
  readonly retain: (keys: ReadonlySet<string>) => void;
}

/**
 * Schedules the sweeps' branch lookups, so their git work does not grow with the number of idle
 * threads. GitManager's caches cannot: they expire in minutes and evict past a few thousand
 * branches. The sweeps share it, so a branch both follow is read once and answers both.
 */
export class BranchLookupSchedule extends Context.Service<
  BranchLookupSchedule,
  { readonly forSweep: (sweep: string) => SweepBranchLookups }
>()("concordia/orchestration-v2/BranchLookupSchedule") {}

/** Names a branch the same way in every sweep. */
export const branchLookupKey = (cwd: string, branch: string) => JSON.stringify([cwd, branch]);

/** @public */
export const make = (): BranchLookupSchedule["Service"] => {
  const reads = new Map<
    string,
    { readonly readAtMs: number; readonly found: boolean; readonly seenBy: ReadonlySet<string> }
  >();
  const followed = new Map<string, ReadonlySet<string>>();
  return {
    forSweep: (sweep) => {
      const answeredByAnother = new Set<string>();
      return {
        select: (nowMs, branches) => {
          const selected = new Set<string>();
          const due: Array<{ key: string; activityAtMs: number; readAtMs: number }> = [];
          answeredByAnother.clear();
          for (const branch of branches) {
            const read = reads.get(branch.key);
            if (read?.found === true) {
              selected.add(branch.key);
              continue;
            }
            if (
              read !== undefined &&
              !read.seenBy.has(sweep) &&
              nowMs - read.readAtMs < ANSWER_SHARED_MS
            ) {
              selected.add(branch.key);
              answeredByAnother.add(branch.key);
              reads.set(branch.key, { ...read, seenBy: new Set([...read.seenBy, sweep]) });
              continue;
            }
            const delayMs = Math.min(
              Math.max((nowMs - branch.activityAtMs) / RECHECK_IDLE_DIVISOR, RECHECK_MIN_MS),
              RECHECK_MAX_MS,
            );
            if (read !== undefined && nowMs - read.readAtMs < delayMs) continue;
            due.push({ ...branch, readAtMs: read?.readAtMs ?? Number.NEGATIVE_INFINITY });
          }
          due.sort((left, right) =>
            left.readAtMs === right.readAtMs
              ? right.activityAtMs - left.activityAtMs
              : left.readAtMs - right.readAtMs,
          );
          // Stamped before the lookup, so one that keeps failing cannot hold a place in every sweep.
          for (const { key } of due.slice(0, RECHECKS_PER_SWEEP)) {
            selected.add(key);
            reads.set(key, { readAtMs: nowMs, found: false, seenBy: new Set([sweep]) });
          }
          return selected;
        },
        record: (key, nowMs, found) => {
          const read = reads.get(key);
          reads.set(
            key,
            read !== undefined && answeredByAnother.delete(key)
              ? { ...read, found }
              : { readAtMs: nowMs, found, seenBy: new Set([sweep]) },
          );
        },
        retain: (keys) => {
          followed.set(sweep, keys);
          for (const key of reads.keys()) {
            if (![...followed.values()].some((followedKeys) => followedKeys.has(key)))
              reads.delete(key);
          }
        },
      };
    },
  };
};

export const layer = Layer.sync(BranchLookupSchedule, make);
