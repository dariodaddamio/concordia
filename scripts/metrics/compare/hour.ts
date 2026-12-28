// What the app does by itself: programs started, processor time and questions to GitHub in an hour
// in which somebody only looks at the window, and while four agents work. Real server, real window,
// four checkouts with eight chats, a stand-in GitHub, `gh`, Claude and Codex, and a fast clock.
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console, effecttsgo/global-fetch -- plain promises, see app.ts.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";

import { type FakeGitHub, serveFakeGitHub } from "../core/forge.ts";
import { accountSettings } from "./accounts.ts";
import {
  App,
  type Chats,
  createHome,
  paths,
  readLog,
  scriptedSettings,
  sideOf,
  wait,
  wallNow,
  writeRepository,
} from "./app.ts";
import { launch, Window } from "./window.ts";

const HELP = `node scripts/metrics/compare/hour.ts [options]

  --checkout <path>  a built checkout (default this one)
  --phases <list>    idle, hidden (the same with the window minimized), busy (default idle,busy)
  --pressure         as on a computer whose processors are all busy
  --speed <n>        how many times as fast the app's clock runs (default 20)
  --minutes <n>      minutes of the app's clock an idle phase lasts (default 20)
  --out <file>       write the numbers as JSON
  --work <path>      where the app's folders go (default: a folder in the system's temp)

Twenty idle minutes take a minute. Counts are the result; compare them between two checkouts.`;

const { values: options } = NodeUtil.parseArgs({
  options: {
    help: { type: "boolean" },
    checkout: { type: "string" },
    phases: { type: "string" },
    pressure: { type: "boolean" },
    speed: { type: "string" },
    minutes: { type: "string" },
    out: { type: "string" },
    work: { type: "string" },
  },
});

const here = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const CLOCK = NodePath.join(here, "fast-clock.mjs");
const { speedUp } = (await import(NodeURL.pathToFileURL(CLOCK).href)) as {
  speedUp: (from: number, speed: number) => void;
};
const CHECKOUTS = ["app", "site", "docs", "tools"];
const CHATS_PER_CHECKOUT = 2;
const WORKING_CHATS = 4;
const BUSY_ROUNDS = 6;
/** How long `gh` takes, in real time: seconds on the fast clock, as on a slow computer. */
const GH_SECONDS = 0.1;

const CLAUDE = `#!/usr/bin/env node
import * as readline from "node:readline";
if (process.argv.includes("--version")) { console.log("2.1.300 (Claude Code)"); process.exit(0); }
const lines = readline.createInterface({ input: process.stdin });
lines.on("line", (line) => {
  const { type, request_id, request } = JSON.parse(line);
  if (type !== "control_request") return;
  const response = request.subtype === "initialize"
    ? { commands: [], agents: [], models: [], output_style: "default", available_output_styles: [], account: { email: "bench@example.invalid", subscriptionType: "max" } }
    : request.subtype === "list_cloud_sessions" ? { status: "ok", sessions: [] } : {};
  process.stdout.write(JSON.stringify({ type: "control_response", response: { subtype: "success", request_id, response } }) + "\\n");
});
lines.on("close", () => process.exit(0));
`;

function settingsOf(home: string) {
  const base = scriptedSettings(home);
  const codex = accountSettings(home);
  // The SDK starts a script by its name and the health check starts it as a program.
  const claudeFile = NodePath.join(home, "bin", "claude-stub.mjs");
  NodeFS.mkdirSync(NodePath.dirname(claudeFile), { recursive: true });
  NodeFS.writeFileSync(claudeFile, CLAUDE, { mode: 0o755 });
  const claude = (id: string, name: string) => ({
    [id]: {
      driver: "claudeAgent",
      displayName: name,
      enabled: true,
      usageAccess: "allowed",
      config: {
        binaryPath: claudeFile,
        homePath: NodePath.join(home, "accounts", id),
      },
    },
  });
  return {
    ...codex,
    defaultModelSelection: base.defaultModelSelection,
    providerInstances: {
      ...codex.providerInstances,
      ...claude("claudeAgent", "Work"),
      ...claude("claude_second", "Personal"),
    },
  };
}

function writePrograms(home: string) {
  const file = NodePath.join(home, "bin", "gh");
  NodeFS.writeFileSync(
    file,
    `#!/bin/sh
sleep ${GH_SECONDS}
case "$1 $2 $3" in
  "config get user") echo bench ;;
  "config get "*) ;;
  "auth token "*) echo ghp_bench_fake ;;
  "--version  ") echo "gh version 2.80.0 (2026-01-01)" ;;
  *) exit 1 ;;
esac
`,
  );
  NodeFS.chmodSync(file, 0o755);
  // A computer without the service behind it refuses each time, and the app would ask again.
  const inhibit = NodePath.join(home, "bin", "systemd-inhibit");
  NodeFS.writeFileSync(
    inhibit,
    `#!/bin/sh
while [ "\${1#--}" != "$1" ]; do shift; done
exec "$@"
`,
  );
  NodeFS.chmodSync(inhibit, 0o755);
}

/** The program and its first word that says what it does, such as `git status`. */
function nameOf({ command = "", args = [] }: { command?: string; args?: ReadonlyArray<string> }) {
  if (command !== "git") {
    const stub = args.find((arg) => /-stub\.mjs$/.test(arg));
    return stub ? NodePath.basename(stub, "-stub.mjs") : [command, args[0]].join(" ").slice(0, 60);
  }
  for (let index = 0; index < args.length; index++) {
    if (["-c", "-C", "--git-dir"].includes(args[index]!)) index++;
    else if (!args[index]!.startsWith("-")) return `git ${args[index]}`;
  }
  return "git";
}

const counted = (names: ReadonlyArray<string>) => {
  const counts: Record<string, number> = {};
  for (const name of names) counts[name] = (counts[name] ?? 0) + 1;
  return Object.fromEntries(Object.entries(counts).sort((a, b) => b[1] - a[1]));
};

async function run(forge: FakeGitHub, home: string) {
  const speed = Number(options.speed ?? 20);
  const side = sideOf(
    "hour",
    NodePath.resolve(options.checkout ?? NodePath.join(here, "../../..")),
  );
  createHome(home, settingsOf);
  writePrograms(home);
  const [first, ...others] = CHECKOUTS.map((name) => NodePath.join(home, name));
  writeRepository(first!, 40);
  await Effect.runPromise(forge.setupProject(first!).pipe(Effect.provide(NodeServices.layer)));
  for (const folder of others) NodeFS.cpSync(first!, folder, { recursive: true });

  // The login comes from `gh`, as on a person's computer.
  const { GH_ENTERPRISE_TOKEN: _token, ...forgeEnv } = forge.env;
  const extra = {
    ...forgeEnv,
    PATH: `${NodePath.join(home, "bin")}${NodePath.delimiter}${process.env.PATH}`,
  };
  let app = await App.start(side, home, extra);
  let chats: Chats;
  try {
    await app.listening();
    for (const folder of [first!, ...others]) await app.cli("project", "add", folder);
    const ids: Record<string, string> = {};
    const plans = [first!, ...others].flatMap((folder) =>
      Array.from({ length: CHATS_PER_CHECKOUT }, (_, index) => ({
        name: `${NodePath.basename(folder)} ${index + 1}`,
        folder,
      })),
    );
    await Promise.all(
      plans.map(async ({ name, folder }) => {
        ids[name] = await app.started(folder, "bench:seed 0", name, "scripted", "scripted", true);
      }),
    );
    const { environmentId } = (await (
      await fetch(`${app.origin}/.well-known/t3/environment`)
    ).json()) as { environmentId: string };
    chats = { environmentId, ids };
    await wait(2_000);
  } finally {
    await app.stop();
  }

  const from = Math.floor(wallNow());
  const clock = {
    FAST_CLOCK_SPEED: `${speed}`,
    FAST_CLOCK_FROM: `${from}`,
    ...(options.pressure ? { FAST_CLOCK_PRESSURE: "1" } : {}),
  };
  const browser = await launch();
  const context = await browser.newContext({ viewport: { width: 1512, height: 900 } });
  await context.addInitScript(`(${speedUp.toString()})(${from}, ${speed})`);
  app = await App.start(side, home, { ...extra, ...clock }, undefined, [CLOCK]);
  // Somebody reads: the pointer moves now and then.
  let reading = true;
  let hand = Promise.resolve();
  try {
    await app.listening();
    const window = await Window.paired(context, app, chats);
    await window.open(`${CHECKOUTS[0]} 1`);
    hand = (async () => {
      for (let step = 0; reading; step++) {
        await window.page.mouse.move(700 + (step % 5) * 10, 400);
        await wait(500);
      }
    })().catch(() => {});
    const trace = NodePath.join(paths(home).base, "userdata/logs/server.trace.ndjson");
    const measure = async (work: () => Promise<void>) => {
      const start = wallNow();
      const before = app.cost();
      const requested = forge.requests.length;
      await work();
      const end = wallNow();
      const spawns = app.spawnsBetween(start, end);
      const [spanFrom, spanTo] = [start, end].map((at) => from + (at - from) * speed);
      const spans: Record<string, { count: number; seconds: number }> = {};
      // The file is written every few seconds of the fast clock.
      await wait(500);
      const logs = NodeFS.readdirSync(NodePath.dirname(trace))
        .filter((name) => name.startsWith(NodePath.basename(trace)))
        .map((name) => NodePath.join(NodePath.dirname(trace), name));
      for (const file of logs) {
        for (const line of NodeFS.readFileSync(file, "utf8").split("\n").filter(Boolean)) {
          const span = JSON.parse(line) as {
            name: string;
            durationMs: number;
            startTimeUnixNano: string;
          };
          const at = Number(span.startTimeUnixNano) / 1e6;
          if (at < spanFrom! || at >= spanTo!) continue;
          const sum = (spans[span.name] ??= { count: 0, seconds: 0 });
          sum.count += 1;
          sum.seconds += span.durationMs / 1000;
        }
      }
      return {
        processes: spawns.length,
        byProgram: counted(spawns.map(nameOf)),
        cpuSeconds: Math.round((app.cost().cpuSeconds - before.cpuSeconds) * 100) / 100,
        gitHubRequests: counted(
          forge.requests
            .slice(requested)
            .map((request) => request.operation ?? request.path.replace(/\?.*/, "")),
        ),
        databaseTrips: app.databaseTripsBetween(start, end),
        minutes: Math.round(((end - start) * speed) / 60_000),
        spans: Object.fromEntries(
          Object.entries(spans)
            .sort((a, b) => b[1].seconds - a[1].seconds)
            .slice(0, 60)
            .map(([name, { count, seconds }]) => [name, { count, seconds: Math.round(seconds) }]),
        ),
      };
    };
    const phases = (options.phases ?? "idle,busy").split(",");
    const results: Record<string, Awaited<ReturnType<typeof measure>>> = {};
    // Checks that follow a start are over by then.
    await wait((5 * 60_000) / speed);
    if (phases.includes("idle"))
      results.idle = await measure(() => wait((Number(options.minutes ?? 20) * 60_000) / speed));
    if (phases.includes("hidden")) {
      reading = false;
      await hand;
      // What Chromium reports for a minimized window; a headless one has no other way to be hidden.
      await window.page.evaluate(`(() => {
        for (const [name, value] of [["visibilityState", "hidden"], ["hidden", true]])
          Object.defineProperty(document, name, { get: () => value, configurable: true });
        document.hasFocus = () => false;
        document.dispatchEvent(new Event("visibilitychange"));
        window.dispatchEvent(new Event("blur"));
      })()`);
      await wait((3 * 60_000) / speed);
      results.hidden = await measure(() => wait((Number(options.minutes ?? 20) * 60_000) / speed));
    }
    if (phases.includes("busy")) {
      const names = Object.keys(chats.ids)
        .filter((_, index) => index % CHATS_PER_CHECKOUT === 0)
        .slice(0, WORKING_CHATS);
      const ended = () =>
        readLog(paths(home).agentLog).filter(({ event }) => event === "end").length;
      results.busy = await measure(async () => {
        for (let round = 0; round < BUSY_ROUNDS; round++) {
          const before = ended();
          await Promise.all(
            names.map((name) =>
              app.cli(
                "thread",
                "send",
                chats.ids[name]!,
                round % 3 === 2 ? `bench:commit ${round}` : "bench:edit",
                "--json",
              ),
            ),
          );
          for (const until = wallNow() + 30_000; ended() < before + names.length;) {
            if (wallNow() > until) throw new Error("the agents never ended their turns");
            await wait(50);
          }
          await wait(3_000);
        }
      });
    }
    return results;
  } finally {
    reading = false;
    await hand;
    await browser.close();
    await app.stop();
  }
}

if (options.help) console.log(HELP);
else {
  const work = NodePath.resolve(
    options.work ?? NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "concordia-hour-")),
  );
  const results = await Effect.runPromise(
    serveFakeGitHub().pipe(
      Effect.flatMap((forge) => Effect.promise(() => run(forge, NodePath.join(work, "home")))),
      Effect.scoped,
      Effect.provide(NodeServices.layer),
    ),
  );
  const text = JSON.stringify(results, null, 2);
  if (options.out) NodeFS.writeFileSync(options.out, text);
  console.log(text);
  if (options.work === undefined) NodeFS.rmSync(work, { recursive: true, force: true });
  process.exit();
}
