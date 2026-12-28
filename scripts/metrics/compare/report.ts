// The table of a finished comparison: medians, middle halves, and which differences are larger
// than what two equal sides show.
import { bootstrapMedianDifference, median, round } from "../core/report.ts";
import type { Numbers } from "./measure.ts";

export interface Runs {
  /** T3 Code, the same T3 Code again, and Concordia; each run is one sample. */
  readonly t3: ReadonlyArray<Numbers>;
  readonly again: ReadonlyArray<Numbers>;
  readonly concordia: ReadonlyArray<Numbers>;
  /** An older Concordia measured in the same rounds. */
  readonly before?: ReadonlyArray<Numbers>;
}

const quantile = (values: ReadonlyArray<number>, q: number) => {
  const sorted = values.toSorted((a, b) => a - b);
  const at = (sorted.length - 1) * q;
  const low = Math.floor(at);
  return sorted[low]! + (sorted[Math.ceil(at)]! - sorted[low]!) * (at - low);
};
const digitsOf = (id: string) =>
  /cpu/.test(id) ? 2 : /steps|processes|ms$|-to-|open|switch|send|done/.test(id) ? 0 : 0;
const shown = (id: string, values: ReadonlyArray<number>) => {
  const digits = Math.max(digitsOf(id), median(values)! < 20 ? 1 : 0);
  const [low, middle, high] = [quantile(values, 0.25), median(values)!, quantile(values, 0.75)].map(
    (value) => round(value, digits),
  );
  return `${middle} (${low}–${high})`;
};

export function unitOf(id: string) {
  if (id.startsWith("cpu-")) return "s of processor time";
  if (id.startsWith("processes-") || id.endsWith("-agents")) return "processes";
  if (id.startsWith("database-")) return "trips to the database";
  if (id.startsWith("written-")) return "KB";
  if (id.includes("memory-")) return "MB";
  if (id.endsWith("steps")) return "steps";
  return "ms";
}

export interface Row {
  readonly id: string;
  readonly t3: number;
  readonly concordia: number;
  readonly differencePct: number | null;
  readonly interval: readonly [number, number] | null;
  /** The difference between the medians of the two equal sides. */
  readonly equalSides: number | null;
  readonly verdict: "faster or less" | "slower or more" | "within the noise" | "not judged";
  readonly cells: readonly [string, string];
}

export function rowsOf(runs: Runs): ReadonlyArray<Row> {
  const ids = [...new Set([...runs.t3, ...runs.concordia].flatMap((run) => Object.keys(run)))];
  const column = (side: ReadonlyArray<Numbers>, id: string) =>
    side.map((run) => run[id]).filter((value) => value !== undefined);
  return ids.flatMap((id): ReadonlyArray<Row> => {
    const [a, again, b] = [column(runs.t3, id), column(runs.again, id), column(runs.concordia, id)];
    if (a.length === 0 || b.length === 0) return [];
    const [t3, concordia] = [median(a)!, median(b)!];
    const difference = concordia - t3;
    const interval = a.length > 1 && b.length > 1 ? bootstrapMedianDifference(a, b) : null;
    const equalSides = again.length > 0 ? Math.abs(median(again)! - t3) : null;
    const judged = interval !== null && equalSides !== null;
    const clear =
      judged && (interval[0] > 0 || interval[1] < 0) && Math.abs(difference) > equalSides;
    const same = a.every((value) => value === t3) && b.every((value) => value === t3);
    return [
      {
        id,
        t3,
        concordia,
        differencePct: t3 === 0 ? null : (difference / t3) * 100,
        interval,
        equalSides,
        verdict: !judged
          ? "not judged"
          : same || !clear
            ? "within the noise"
            : difference < 0
              ? "faster or less"
              : "slower or more",
        cells: [
          shown(id, a) + (a.length < runs.t3.length ? `, ${a.length} runs` : ""),
          shown(id, b) + (b.length < runs.concordia.length ? `, ${b.length} runs` : ""),
        ],
      },
    ];
  });
}

/** Every side's median, whole range and middle half, with the new Concordia against both others. */
export function tableOfThree(files: ReadonlyArray<Runs>) {
  const lines = new Map<string, string>();
  for (const runs of files) {
    const before = runs.before ?? [];
    const older = new Map(rowsOf({ ...runs, t3: before }).map((row) => [row.id, row] as const));
    for (const row of rowsOf(runs)) {
      const old = older.get(row.id);
      const range = (side: ReadonlyArray<Numbers>) => {
        const values = side.map((run) => run[row.id]).filter((value) => value !== undefined);
        const digits = Math.max(digitsOf(row.id), median(values)! < 20 ? 1 : 0);
        return `${shown(row.id, values)} [${round(Math.min(...values), digits)}–${round(Math.max(...values), digits)}] n=${values.length}`;
      };
      const against = (compared: Row | undefined) => {
        if (!compared) return "| | |";
        const { differencePct, interval } = compared;
        const difference = compared.concordia - compared.t3;
        // The equal sides are two T3 Codes, so they stand for the noise of the machine here too.
        const clear =
          interval !== null &&
          (interval[0] > 0 || interval[1] < 0) &&
          Math.abs(difference) > (row.equalSides ?? 0);
        const percent =
          differencePct === null
            ? ""
            : `${differencePct > 0 ? "+" : ""}${Math.round(differencePct)}%`;
        const bounds = interval?.map((value) => round(value, 2)).join(" to ") ?? "";
        return `${percent} | ${bounds} | ${!clear ? "no clear difference" : difference < 0 ? "better" : "WORSE"} |`;
      };
      const noise = row.equalSides === null ? "" : round(row.equalSides, 2);
      lines.set(
        row.id,
        `| \`${row.id}\` | ${unitOf(row.id)} | ${range(runs.t3)} | ${before.length > 0 ? range(before) : ""} | ${range(runs.concordia)} | ${against(row)} ${noise} | ${against(old)}`,
      );
    }
  }
  return [
    "Median (middle half) [lowest–highest] n = runs. Intervals: 95%, of the difference of the medians.",
    "",
    "| Id | Unit | T3 Code | Concordia before | Concordia | against T3 Code | 95% interval | | T3 Code against itself | against before | 95% interval | |",
    "| :-- | :-- | --: | --: | --: | --: | --: | :-- | --: | --: | --: | :-- |",
    ...lines.values(),
  ].join("\n");
}

/** The rows of several result files; a later file replaces the ids it measured again. */
export function table(files: ReadonlyArray<Runs>) {
  const byId = new Map(files.flatMap((runs) => rowsOf(runs).map((row) => [row.id, row] as const)));
  const rows = [...byId.values()].map((row) => {
    const percent =
      row.differencePct === null
        ? ""
        : `${row.differencePct > 0 ? "+" : ""}${Math.round(row.differencePct)}%`;
    const interval =
      row.interval === null ? "" : row.interval.map((value) => round(value, 1)).join(" to ");
    const noise = row.equalSides === null ? "" : `${round(row.equalSides, 1)}`;
    return `| \`${row.id}\` | ${unitOf(row.id)} | ${row.cells[0]} | ${row.cells[1]} | ${percent} | ${interval} | ${noise} | ${row.verdict} |`;
  });
  return [
    files
      .map(
        (runs) =>
          `${runs.t3.length} runs of T3 Code, ${runs.concordia.length} of Concordia, ${runs.again.length} of T3 Code against itself.`,
      )
      .join(" Measured again: ") + " Median (middle half).",
    "",
    "| Id | Unit | T3 Code v0.1.17 | Concordia | Difference | 95% interval | Equal sides differ by | |",
    "| :-- | :-- | --: | --: | --: | --: | --: | :-- |",
    ...rows,
  ].join("\n");
}
