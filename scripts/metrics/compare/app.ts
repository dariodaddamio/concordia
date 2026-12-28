// One measured app: its data folder, its seeded chats, its server process and what that costs.
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-timers, effecttsgo/global-fetch -- a stand-alone harness that must also start checkouts whose Effect version differs.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type * as NodeStream from "node:stream";
import * as NodeURL from "node:url";

import * as HostProcess from "@concordia/shared/HostProcess";

const here = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const AGENT = NodePath.join(here, "agent.mjs");
const COUNTER = NodePath.join(here, "count-spawns.mjs");
const windows = HostProcess.Platform.defaultValue() === "win32";

export const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** Wall-clock milliseconds with fractions: the page and the agent read the same clock. */
export const wallNow = () => performance.timeOrigin + performance.now();

export interface Side {
  readonly name: string;
  readonly checkout: string;
  /** How this app's environment variables start. */
  readonly prefix: "T3CODE" | "CONCORDIA";
}

export function sideOf(name: string, checkout: string): Side {
  const bin = NodePath.join(checkout, "apps/server/dist/bin.mjs");
  if (!NodeFS.existsSync(bin)) throw new Error(`${bin} is missing; build the checkout first`);
  const { bin: commands } = JSON.parse(
    NodeFS.readFileSync(NodePath.join(checkout, "apps/server/package.json"), "utf8"),
  ) as { bin: Record<string, string> };
  const concordia = "concordia" in commands;
  return { name, checkout, prefix: concordia ? "CONCORDIA" : "T3CODE" };
}

const git = (cwd: string, ...args: ReadonlyArray<string>) =>
  NodeChildProcess.execFileSync(
    "git",
    ["-c", "user.name=bench", "-c", "user.email=bench@example.invalid", ...args],
    { cwd, stdio: "pipe" },
  );

const REPOSITORIES = 14;
const sourceFile = (index: number) =>
  Array.from({ length: 60 }, (_, line) => `export const value${index}_${line} = ${line};`).join(
    "\n",
  ) + "\n";

export function writeRepository(folder: string, files: number) {
  NodeFS.mkdirSync(NodePath.join(folder, "src"), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(folder, "README.md"), "# bench\n");
  for (let index = 0; index < files; index++) {
    NodeFS.writeFileSync(NodePath.join(folder, `src/module${index}.ts`), sourceFile(index));
  }
  git(folder, "init", "-q", "-b", "main");
  git(folder, "add", ".");
  git(folder, "commit", "-qm", "init");
}

/** One repository, and a folder of 14: one the agent changes, five clean, eight with open work. */
function writeProjects(home: string) {
  const one = NodePath.join(home, "one");
  const many = NodePath.join(home, "many");
  writeRepository(one, 40);
  for (let index = 0; index < REPOSITORIES; index++) {
    const folder = NodePath.join(many, `repo-${String(index).padStart(2, "0")}`);
    writeRepository(folder, 40);
    if (index > 5) {
      NodeFS.writeFileSync(NodePath.join(folder, "README.md"), "# uncommitted\n");
      NodeFS.writeFileSync(NodePath.join(folder, "untracked.md"), "untracked\n");
    }
  }
  return { one, many };
}

/** Variables a run must not inherit: other profiles, and proxies, so neither app reaches the net. */
const INHERITED = [
  "PATH",
  "Path",
  "SystemRoot",
  "SYSTEMROOT",
  "ComSpec",
  "COMSPEC",
  "PATHEXT",
  "TEMP",
  "TMP",
  "LANG",
  "windir",
  "ProgramFiles",
  "NUMBER_OF_PROCESSORS",
];

export function environmentOf(side: Side, home: string, extra: Record<string, string> = {}) {
  const env: Record<string, string> = {};
  for (const name of INHERITED) if (process.env[name] !== undefined) env[name] = process.env[name];
  const data = NodePath.join(home, "appdata");
  return {
    ...env,
    HOME: home,
    USERPROFILE: home,
    APPDATA: data,
    LOCALAPPDATA: data,
    TZ: "UTC",
    OTEL_SDK_DISABLED: "true",
    [`${side.prefix}_TELEMETRY_ENABLED`]: "false",
    [`${side.prefix}_DEV_SEED`]: "0",
    [`${side.prefix}_AUTO_BOOTSTRAP_PROJECT_FROM_CWD`]: "0",
    [`${side.prefix}_ENVIRONMENT_LABEL`]: "Laptop",
    ...extra,
  };
}

export const paths = (home: string) => ({
  base: NodePath.join(home, "base"),
  agentLog: NodePath.join(home, "agent.jsonl"),
  codexLog: NodePath.join(home, "codex.jsonl"),
  spawnLog: NodePath.join(home, "spawns.jsonl"),
  one: NodePath.join(home, "one"),
  many: NodePath.join(home, "many"),
});

const OFF = [
  "codex",
  "claudeAgent",
  "cursor",
  "muse",
  "pi",
  "opencode",
  "antigravity",
  "grok",
  "kiro",
];

export type Settings = Record<string, unknown> & { providerInstances?: Record<string, unknown> };

/** Every real provider off, the scripted agent on. Same file for both apps. */
export function scriptedSettings(home: string): Settings {
  return {
    defaultModelSelection: { instanceId: "scripted", model: "scripted" },
    providerInstances: {
      ...Object.fromEntries(OFF.map((driver) => [driver, { driver, enabled: false }])),
      scripted: {
        displayName: "Scripted agent",
        driver: "acpRegistry",
        config: {
          source: "local",
          commandPath: process.execPath,
          commandArgs: [AGENT, paths(home).agentLog],
        },
      },
    },
  };
}

export function createHome(
  home: string,
  settingsOf: (home: string) => Settings = scriptedSettings,
) {
  NodeFS.rmSync(home, { recursive: true, force: true });
  NodeFS.mkdirSync(NodePath.join(paths(home).base, "userdata"), { recursive: true });
  NodeFS.mkdirSync(NodePath.join(home, "appdata"), { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(paths(home).base, "userdata/settings.json"),
    JSON.stringify(settingsOf(home)),
  );
  writeProjects(home);
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = NodeNet.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => resolve(typeof address === "object" && address ? address.port : 0));
    });
  });

export interface Entry {
  readonly at: number;
  readonly event?: string;
  readonly text?: string;
  readonly pid?: number;
  readonly sessionId?: string;
  readonly length?: number;
  readonly command?: string;
  readonly args?: ReadonlyArray<string>;
}
export const readLog = (file: string): ReadonlyArray<Entry> =>
  NodeFS.existsSync(file)
    ? NodeFS.readFileSync(file, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Entry)
    : [];

/** The first entry of a log that fits, waited for: another process writes it. */
export async function logged(
  file: string,
  fits: (entry: Entry) => boolean,
  what: string,
  ms = 60_000,
) {
  const until = wallNow() + ms;
  for (;;) {
    const entry = readLog(file).find(fits);
    if (entry) return entry;
    if (wallNow() > until) throw new Error(`the agent never logged: ${what}`);
    await wait(20);
  }
}

interface ProcessRow {
  readonly pid: number;
  readonly parent: number;
  readonly seconds: number;
}
function processTable(): ReadonlyArray<ProcessRow> {
  const rows: ProcessRow[] = [];
  for (const entry of NodeFS.readdirSync("/proc")) {
    if (!/^\d+$/.test(entry)) continue;
    let stat: string;
    try {
      stat = NodeFS.readFileSync(`/proc/${entry}/stat`, "utf8");
    } catch {
      continue;
    }
    // After the name: state 3, parent 4, then utime 14, stime 15 and the reaped children's 16, 17.
    const fields = stat.slice(stat.lastIndexOf(") ") + 2).split(" ");
    const ticks = [11, 12, 13, 14].reduce((sum, index) => sum + Number(fields[index]), 0);
    rows.push({ pid: Number(entry), parent: Number(fields[1]), seconds: ticks / 100 });
  }
  return rows;
}

const running = new Set<NodeChildProcess.ChildProcess>();
// A comparison that is stopped halfway leaves no server behind to disturb the next one.
process.once("exit", () => running.forEach((child) => child.kill("SIGKILL")));
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => process.exit(1));

export interface Cost {
  readonly cpuSeconds: number;
  readonly memoryMB: number;
  /** Written to disk by the server process so far; 0 where the system does not say. */
  readonly writtenKB: number;
}

export class App {
  readonly side: Side;
  readonly home: string;
  readonly origin: string;
  readonly port: number;
  readonly startedAt: number;
  readonly #child: NodeChildProcess.ChildProcess;
  readonly #env: Record<string, string>;
  readonly #preloads: ReadonlyArray<string>;
  #stderr = "";
  /** When each trip to a database thread was heard of, a moment after it began. */
  readonly #databaseTrips: number[] = [];

  private constructor(
    side: Side,
    home: string,
    port: number,
    extra: Record<string, string>,
    preloads: ReadonlyArray<string>,
  ) {
    this.side = side;
    this.home = home;
    this.port = port;
    this.origin = `http://127.0.0.1:${port}`;
    this.#env = environmentOf(side, home, extra);
    this.#preloads = preloads.map((file) => `--import=${NodeURL.pathToFileURL(file).href}`);
    const { base, spawnLog } = paths(home);
    this.startedAt = wallNow();
    this.#child = NodeChildProcess.spawn(
      process.execPath,
      [
        `--import=${NodeURL.pathToFileURL(COUNTER).href}`,
        ...this.#preloads,
        NodePath.join(side.checkout, "apps/server/dist/bin.mjs"),
        "serve",
        "--base-dir",
        base,
        "--port",
        `${port}`,
        "--host",
        "127.0.0.1",
      ],
      {
        cwd: home,
        env: { ...this.#env, COMPARE_SPAWN_LOG: spawnLog, COMPARE_TRIP_FD: "3" },
        stdio: ["ignore", "ignore", "pipe", "pipe"],
      },
    );
    running.add(this.#child);
    this.#child.once("exit", () => running.delete(this.#child));
    this.#child.stderr?.on(
      "data",
      (chunk) => (this.#stderr = (this.#stderr + chunk).slice(-4_000)),
    );
    (this.#child.stdio[3] as NodeStream.Readable).on("data", (chunk: Buffer) => {
      for (const _trip of chunk) this.#databaseTrips.push(wallNow());
    });
  }

  static async start(
    side: Side,
    home: string,
    extra: Record<string, string> = {},
    port?: number,
    /** Files loaded into the server and its command line before the app itself. */
    preloads: ReadonlyArray<string> = [],
  ) {
    return new App(side, home, port ?? (await freePort()), extra, preloads);
  }

  get pid() {
    return this.#child.pid!;
  }

  /**
   * Answers over HTTP. Asking every 5 ms kept both servers from answering for half a second, so
   * this asks every 40 ms, and a start is measured to about that.
   */
  async listening() {
    for (;;) {
      if (this.#child.exitCode !== null)
        throw new Error(`${this.side.name} exited: ${this.#stderr}`);
      try {
        const response = await fetch(this.origin);
        await response.arrayBuffer();
        if (response.ok) return;
      } catch {}
      if (wallNow() - this.startedAt > 120_000) throw new Error(`${this.side.name} never served`);
      await wait(40);
    }
  }

  /** The app's own command line against this server. */
  cli(...args: ReadonlyArray<string>) {
    return new Promise<string>((resolve, reject) => {
      NodeChildProcess.execFile(
        process.execPath,
        [
          ...this.#preloads,
          NodePath.join(this.side.checkout, "apps/server/dist/bin.mjs"),
          ...args,
          "--base-dir",
          paths(this.home).base,
        ],
        {
          cwd: this.home,
          env: { ...this.#env, FAST_CLOCK_REAL_TIMERS: "1" },
          maxBuffer: 1 << 26,
        },
        (error, stdout, stderr) =>
          error && error.code !== 2
            ? reject(
                new Error(
                  `${args.slice(0, 2).join(" ")} failed: ${stderr.slice(-600)}${stdout.slice(-300)}`,
                ),
              )
            : resolve(stdout),
      );
    });
  }

  /** Starts a chat and returns its id; an agent's model list arrives a moment after the server. */
  async started(
    folder: string,
    message: string,
    title: string,
    provider: string,
    model: string,
    waits: boolean,
  ) {
    for (let attempt = 0; ; attempt++) {
      const printed = await this.cli(
        "thread",
        "start",
        folder,
        message,
        "--title",
        title,
        "--provider",
        provider,
        "--model",
        model,
        ...(waits ? ["--wait"] : []),
        "--json",
      ).catch((error: Error) => {
        if (attempt > 30 || !error.message.includes("not advertised")) throw error;
        return undefined;
      });
      if (printed !== undefined) return threadIdOf(printed);
      await wait(1_000);
    }
  }

  async pairingUrl() {
    const printed = await this.cli("pair", "--label", "compare");
    const url = /https?:\/\/\S+\/pair#token=\S+/.exec(printed)?.[0];
    if (!url) throw new Error("pair printed no link");
    return url;
  }

  /** The server and what it started, without the scripted agents. */
  cost(): Cost {
    if (HostProcess.Platform.defaultValue() !== "linux") return this.#costElsewhere();
    const table = processTable();
    const agents = new Set(readLog(paths(this.home).agentLog).map(({ pid }) => pid));
    const mine: ProcessRow[] = [];
    const pending = [this.pid];
    for (let pid = pending.pop(); pid !== undefined; pid = pending.pop()) {
      const row = table.find((entry) => entry.pid === pid);
      if (!row || (agents.has(pid) && pid !== this.pid)) continue;
      if (this.#isAgent(pid)) continue;
      mine.push(row);
      pending.push(...table.filter((entry) => entry.parent === pid).map((entry) => entry.pid));
    }
    const memoryKB = mine.reduce((sum, { pid }) => {
      try {
        const rollup = NodeFS.readFileSync(`/proc/${pid}/smaps_rollup`, "utf8");
        return sum + Number(/^Pss:\s+(\d+)/m.exec(rollup)?.[1] ?? 0);
      } catch {
        return sum;
      }
    }, 0);
    return {
      cpuSeconds: mine.reduce((sum, row) => sum + row.seconds, 0),
      memoryMB: memoryKB / 1024,
      writtenKB:
        Number(
          /^write_bytes: (\d+)/m.exec(NodeFS.readFileSync(`/proc/${this.pid}/io`, "utf8"))?.[1] ??
            0,
        ) / 1024,
    };
  }

  #isAgent(pid: number) {
    try {
      return NodeFS.readFileSync(`/proc/${pid}/cmdline`, "utf8").includes(AGENT);
    } catch {
      return false;
    }
  }

  /** Windows and macOS: the server process alone, without the short-lived processes it starts. */
  #costElsewhere(): Cost {
    const text = windows
      ? NodeChildProcess.execFileSync("powershell.exe", [
          "-NoProfile",
          "-Command",
          `$p = Get-Process -Id ${this.pid}; "$($p.TotalProcessorTime.TotalSeconds.ToString([cultureinfo]::InvariantCulture)) $($p.WorkingSet64)"`,
        ]).toString()
      : NodeChildProcess.execFileSync("ps", ["-o", "time=,rss=", "-p", `${this.pid}`]).toString();
    const [time = "0", memory = "0"] = text.trim().split(/\s+/);
    const seconds = time.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);
    return {
      cpuSeconds: seconds,
      memoryMB: windows ? Number(memory) / 1048576 : Number(memory) / 1024,
      writtenKB: 0,
    };
  }

  /** Processes the server started between two moments, agents left out. */
  spawnsBetween(from: number, to: number) {
    return readLog(paths(this.home).spawnLog).filter(
      (entry) =>
        entry.at >= from && entry.at < to && !entry.args?.some((arg) => arg.includes("agent.mjs")),
    );
  }

  /** Agents of either kind the server started; `app-server` is how Codex is run. */
  agentsBetween(from: number, to: number) {
    return readLog(paths(this.home).spawnLog).filter(
      (entry) =>
        entry.at >= from &&
        entry.at < to &&
        entry.args?.some((arg) => arg.includes("agent.mjs") || arg.includes("app-server")),
    ).length;
  }

  databaseTripsBetween(from: number, to: number) {
    return this.#databaseTrips.filter((at) => at >= from && at < to).length;
  }

  async stop() {
    const below: number[] = [];
    if (HostProcess.Platform.defaultValue() === "linux") {
      const table = processTable();
      const pending = [this.pid];
      for (let pid = pending.pop(); pid !== undefined; pid = pending.pop()) {
        const children = table.filter((entry) => entry.parent === pid).map((entry) => entry.pid);
        below.push(...children);
        pending.push(...children);
      }
    }
    if (this.#child.exitCode === null) {
      const exited = new Promise((resolve) => this.#child.once("exit", resolve));
      if (windows) NodeChildProcess.spawnSync("taskkill", ["/T", "/F", "/PID", `${this.pid}`]);
      else this.#child.kill("SIGTERM");
      const ended = await Promise.race([exited.then(() => true), wait(15_000).then(() => false)]);
      if (!ended) this.#child.kill("SIGKILL");
    }
    for (const pid of below) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {}
    }
  }
}

export interface Chats {
  readonly environmentId: string;
  readonly ids: Readonly<Record<string, string>>;
}

export interface Plan {
  readonly name: string;
  readonly project: "one" | "many";
  readonly turns: number;
  /** Answered by the stand-in for Codex instead of the scripted ACP agent. */
  readonly codex?: boolean;
}

const threadIdOf = (printed: string) => (JSON.parse(printed) as { threadId: string }).threadId;

async function seedChat(app: App, plan: Plan) {
  const id = await app.started(
    paths(app.home)[plan.project],
    "bench:seed 0",
    plan.name,
    plan.codex ? "codex" : "scripted",
    plan.codex ? "gpt-6-luna" : "scripted",
    true,
  );
  for (let turn = 1; turn < plan.turns; turn++) {
    await app.cli("thread", "send", id, `bench:seed ${turn}`, "--wait", "--json");
  }
  return id;
}

/** Fills a fresh home through the app's own command line and leaves the server stopped. */
export async function seed(
  side: Side,
  home: string,
  plans: ReadonlyArray<Plan>,
  settingsOf?: (home: string) => Settings,
): Promise<Chats> {
  createHome(home, settingsOf);
  const app = await App.start(side, home);
  try {
    await app.listening();
    const { one, many } = paths(home);
    await app.cli("project", "add", one);
    await app.cli("project", "add", many);
    const ids: Record<string, string> = {};
    // Chats are independent, so a few fill at once; turns within one stay in order.
    const waiting = [...plans];
    const fill = async () => {
      for (let plan = waiting.shift(); plan !== undefined; plan = waiting.shift()) {
        ids[plan.name] = await seedChat(app, plan);
      }
    };
    await Promise.all([fill(), fill()]);
    const known = (await (await fetch(`${app.origin}/.well-known/t3/environment`)).json()) as {
      environmentId: string;
    };
    // In the order of the plans, which is the order runs visit them in.
    const ordered = Object.fromEntries(plans.map(({ name }) => [name, ids[name]!]));
    const chats = { environmentId: known.environmentId, ids: ordered };
    NodeFS.writeFileSync(NodePath.join(home, "chats.json"), JSON.stringify(chats));
    // Titles, recaps and checkpoints of the last turn settle before the folder is copied.
    await wait(5_000);
    return chats;
  } finally {
    await app.stop();
  }
}

/** A fresh copy of a seeded home at the path it was seeded at, which its database names. */
export function restore(saved: string, home: string): Chats {
  NodeFS.rmSync(home, { recursive: true, force: true });
  NodeFS.cpSync(saved, home, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true });
  for (const file of [paths(home).agentLog, paths(home).codexLog, paths(home).spawnLog])
    NodeFS.rmSync(file, { force: true });
  return JSON.parse(NodeFS.readFileSync(NodePath.join(home, "chats.json"), "utf8")) as Chats;
}

export const machine = () => ({
  platform: HostProcess.Platform.defaultValue(),
  release: NodeOS.release(),
  cpu: NodeOS.cpus()[0]?.model ?? "unknown",
  cores: NodeOS.cpus().length,
  memoryGB: Math.round(NodeOS.totalmem() / 2 ** 30),
  node: process.version,
  git: NodeChildProcess.execFileSync("git", ["--version"]).toString().trim(),
});
