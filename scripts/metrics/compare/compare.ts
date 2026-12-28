#!/usr/bin/env node
// Runs the comparison README.md lists: Concordia against T3 Code v0.1.17, alternating.
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console, effecttsgo/global-date-in-effect -- the measuring half is plain promises, see app.ts.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";

import { loadWarnings, type MachineState } from "../core/report.ts";
import { MetricsError, watchMachine } from "../core/run.ts";
import { accountSettings } from "./accounts.ts";
import { machine, seed, sideOf, type Side } from "./app.ts";
import { cold, cost, FULL, guard, HOMES, type Numbers, SHORT, start, waiting } from "./measure.ts";
import { build, commitOf, fetchT3Code, T3_COMMIT } from "./prepare.ts";
import { type Runs, table, tableOfThree } from "./report.ts";
import { launch } from "./window.ts";
import { work as offYourHands } from "./work.ts";

const HELP = `node scripts/metrics/compare/compare.ts [options]

  --short             one round with small chats and short windows, a few minutes after the builds;
                      shows that everything runs, its numbers prove nothing
  --guard             Concordia alone, about eight minutes: fails when a message or an idle minute
                      starts more programs, asks the database more often or writes more than the
                      limits in measure.ts. Counts only, so a busy machine does not matter
  --rounds <n>        rounds, each T3 Code twice and every Concordia once (default 10)
  --more              add the rounds to the results already in --out, for a night in pieces; use an
                      even number of rounds a piece so both sides keep going first equally often
  --parts <list>      waiting,one,many,eight,work (default all; with --short waiting,many,limit),
                      or start, limit, cold and cold-codex, which measure that alone
  --concordia <path>  checkout to measure (default this one)
  --before <path>     an older Concordia, measured in the same rounds as a third column
  --runs <n>          stop after so many runs of one app, for a night in pieces; --more goes on
                      with the next one
  --t3 <path>         T3 Code v0.1.17 checkout (default: fetched into --work)
  --work <path>       builds, seeded folders and runs (default: a folder in the system's temp)
  --out <path>        results.json and results.md (default: --work/results)
  --report <files>    print the table of results.json files, separated by commas; a later file
                      replaces the measurements it repeats

Nothing else may run meanwhile. COMPARE_CHROMIUM names a browser to use instead of Playwright's.`;

const { values: options } = NodeUtil.parseArgs({
  options: {
    help: { type: "boolean" },
    short: { type: "boolean" },
    guard: { type: "boolean" },
    more: { type: "boolean" },
    rounds: { type: "string" },
    parts: { type: "string" },
    concordia: { type: "string" },
    before: { type: "string" },
    runs: { type: "string" },
    t3: { type: "string" },
    work: { type: "string" },
    out: { type: "string" },
    report: { type: "string" },
  },
});

type Part =
  | "cold"
  | "cold-codex"
  | "start"
  | "limit"
  | "waiting"
  | "one"
  | "many"
  | "eight"
  | "work";
interface OneRun {
  readonly numbers: Numbers;
  /** Attempts that broke off and were repeated; a part that broke three times has no numbers. */
  readonly failures?: ReadonlyArray<string>;
  readonly machine: MachineState;
  readonly at: string;
}
type Column = keyof Runs;
const COLUMNS = ["t3", "again", "before", "concordia"] as const satisfies ReadonlyArray<Column>;
/**
 * Who goes when: each order is followed by its reverse, so every app goes before every other one
 * equally often, and over four rounds every app has every place once.
 */
const ORDERS: ReadonlyArray<ReadonlyArray<Column>> = [
  ["t3", "before", "again", "concordia"],
  ["concordia", "again", "before", "t3"],
  ["before", "t3", "concordia", "again"],
  ["again", "concordia", "t3", "before"],
];
interface Results {
  readonly machine: ReturnType<typeof machine>;
  readonly t3Commit: string;
  readonly concordiaCommit: string;
  readonly beforeCommit?: string;
  readonly short: boolean;
  readonly rounds: Record<Column, OneRun[]>;
}
const runsOf = ({ rounds }: Results): Runs => ({
  t3: rounds.t3.map((run) => run.numbers),
  again: rounds.again.map((run) => run.numbers),
  concordia: rounds.concordia.map((run) => run.numbers),
  before: (rounds.before ?? []).map((run) => run.numbers),
});

const printed = (files: ReadonlyArray<Runs>) =>
  files.some((runs) => runs.before?.length) ? tableOfThree(files) : table(files);

const promised = <A>(evaluate: () => Promise<A>) =>
  Effect.tryPromise({
    try: evaluate,
    catch: (cause) =>
      new MetricsError({
        message: cause instanceof Error ? (cause.stack ?? cause.message) : `${cause}`,
        cause,
      }),
  });

async function guarded(side: Side, work: string) {
  const folders = (kind: "one" | "many") => ({
    home: NodePath.join(work, "live", side.name, kind),
    saved: NodePath.join(work, "seeds-guard", kind),
  });
  for (const kind of ["one", "many"] as const) {
    const { home, saved } = folders(kind);
    NodeFS.rmSync(saved, { recursive: true, force: true });
    await seed(side, home, HOMES(SHORT)[kind]!);
    NodeFS.mkdirSync(NodePath.dirname(saved), { recursive: true });
    NodeFS.renameSync(home, saved);
  }
  const browser = await launch();
  const counts = await guard({ side, browser }, folders).finally(() => browser.close());
  for (const { id, count, limit, over } of counts)
    console.log(
      `${over ? "OVER " : "ok   "} ${id}: ${Math.round(count * 10) / 10} (limit ${limit})`,
    );
  if (counts.some(({ over }) => over)) process.exitCode = 1;
}

async function main() {
  if (options.help) return console.log(HELP);
  if (options.report) {
    const files = options.report
      .split(",")
      .map((name) => runsOf(JSON.parse(NodeFS.readFileSync(name, "utf8")) as Results));
    return console.log(printed(files));
  }
  const short = options.short ?? false;
  const size = short ? SHORT : FULL;
  const work = NodePath.resolve(options.work ?? NodePath.join(NodeOS.tmpdir(), "compare-t3code"));
  const out = NodePath.resolve(options.out ?? NodePath.join(work, "results"));
  const parts = (options.parts?.split(",") ??
    (short ? ["waiting", "many", "limit"] : ["waiting", "one", "many", "eight", "work"])) as Part[];
  const concordiaCheckout = NodePath.resolve(
    options.concordia ??
      NodePath.join(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "../../.."),
  );
  if (options.guard) {
    build(concordiaCheckout);
    return guarded(sideOf("concordia", concordiaCheckout), work);
  }
  const t3Checkout = NodePath.resolve(options.t3 ?? NodePath.join(work, "t3code"));
  if (!options.t3) fetchT3Code(t3Checkout);
  if (commitOf(t3Checkout) !== T3_COMMIT) throw new Error(`${t3Checkout} is not at v0.1.17`);
  build(t3Checkout);
  build(concordiaCheckout);
  const beforeCheckout = options.before && NodePath.resolve(options.before);
  if (beforeCheckout) build(beforeCheckout);

  const t3 = sideOf("t3", t3Checkout);
  const concordia = sideOf("concordia", concordiaCheckout);
  const before = beforeCheckout ? sideOf("before", beforeCheckout) : undefined;
  // `start` and `cold` begin from the chats of `waiting`.
  const seededFor = (part: Part) =>
    part === "start" || part === "cold" ? "waiting" : part === "cold-codex" ? "codex" : part;
  const folders = (side: Side, part: string) => {
    const build = `${side.name}-${commitOf(side.checkout).slice(0, 12)}`;
    return {
      // The same for every run, because the seeded database names it.
      home: NodePath.join(work, "live", side.name, part),
      saved: NodePath.join(work, short ? "seeds-short" : "seeds", build, part),
    };
  };
  await Promise.all(
    [t3, concordia, ...(before ? [before] : [])].map(async (side) => {
      for (const part of new Set(parts.map(seededFor))) {
        const { home, saved } = folders(side, part);
        // The scenarios of part 3 start from an empty folder and make what they need.
        if (part === "work" || part === "limit" || NodeFS.existsSync(saved)) continue;
        console.error(`${side.name}: seeding ${part}`);
        await seed(side, home, HOMES(size)[part]!, part === "codex" ? accountSettings : undefined);
        NodeFS.mkdirSync(NodePath.dirname(saved), { recursive: true });
        NodeFS.renameSync(home, saved);
      }
    }),
  );

  const results: Results = {
    machine: machine(),
    t3Commit: commitOf(t3Checkout),
    concordiaCommit: commitOf(concordiaCheckout),
    ...(beforeCheckout ? { beforeCommit: commitOf(beforeCheckout) } : {}),
    short,
    rounds: { t3: [], again: [], before: [], concordia: [] },
  };
  const file = NodePath.join(out, "results.json");
  if (options.more && NodeFS.existsSync(file)) {
    const earlier = JSON.parse(NodeFS.readFileSync(file, "utf8")) as Results;
    if (
      earlier.concordiaCommit !== results.concordiaCommit ||
      earlier.beforeCommit !== results.beforeCommit ||
      earlier.short !== short
    ) {
      throw new Error(`${file} measured something else`);
    }
    if (NodeUtil.isDeepStrictEqual(earlier.machine, results.machine) === false)
      throw new Error(`${file} comes from another machine; start a file of its own here`);
    for (const column of COLUMNS) results.rounds[column].push(...(earlier.rounds[column] ?? []));
  }
  NodeFS.mkdirSync(out, { recursive: true });
  const save = () => {
    NodeFS.writeFileSync(
      NodePath.join(out, "results.json"),
      `${JSON.stringify(results, null, 2)}\n`,
    );
    NodeFS.writeFileSync(NodePath.join(out, "results.md"), `${printed([runsOf(results)])}\n`);
  };

  const measure = async (side: Side) => {
    const numbers: Numbers = {};
    const failures: string[] = [];
    const browser = await launch();
    try {
      for (const part of parts) {
        const run = { side, ...folders(side, seededFor(part)), browser, size };
        const once = () => {
          if (part === "work") return offYourHands(run);
          if (part === "limit") return offYourHands({ ...run, only: ["limit"] });
          if (part === "start") return start(run);
          if (part === "cold") return cold(run, "acp");
          if (part === "cold-codex") return cold(run, "codex");
          return part === "waiting" ? waiting(run) : cost(run, part);
        };
        // A hiccup in a long night costs that part and a repeat, not the night. Both are recorded.
        for (let attempt = 1; attempt <= 3; attempt++) {
          try {
            Object.assign(numbers, await once());
            break;
          } catch (error) {
            const message = `${part}, attempt ${attempt}: ${error instanceof Error ? error.message : String(error)}`;
            console.error(`${side.name} failed ${message}`);
            failures.push(message);
          }
        }
      }
    } finally {
      await browser.close();
    }
    return { numbers, failures };
  };
  const watched = Effect.fn("compare.run")(function* (side: Side, column: keyof Runs) {
    const machineNow = yield* watchMachine;
    const measured = yield* promised(() => measure(side));
    results.rounds[column].push({
      ...measured,
      machine: yield* machineNow,
      at: new Date().toISOString(),
    });
    save();
  }, Effect.scoped);

  const rounds = Number(options.rounds ?? (short ? 1 : 10));
  const wanted = COLUMNS.filter(
    (column) => (column !== "before" || before) && !(short && column === "again"),
  );
  // What earlier pieces of the night already measured is left out, also from a round cut short.
  const missing = Array.from({ length: rounds }, (_, round) =>
    ORDERS[round % ORDERS.length]!.filter(
      (column) => wanted.includes(column) && results.rounds[column].length <= round,
    ).map((column) => ({ round, column })),
  ).flat();
  const sides = { t3, again: t3, before: before!, concordia };
  for (const { round, column } of missing.slice(0, Number(options.runs ?? missing.length))) {
    console.error(`round ${round + 1}/${rounds}: ${column}`);
    await Effect.runPromise(
      watched(sides[column], column).pipe(Effect.provide(NodeServices.layer)),
    );
  }
  for (const [name, runs] of Object.entries(results.rounds)) {
    for (const warning of loadWarnings(name, { meta: { cpus: results.machine.cores }, runs }))
      console.error(warning);
  }
  console.log(printed([runsOf(results)]));
  console.log(`\nraw runs: ${NodePath.join(out, "results.json")}`);
}

await main();
process.exit();
