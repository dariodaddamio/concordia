#!/usr/bin/env node
// The app command of e2e.config.ts: starts the dev stack of the checkout it runs in on a fresh
// Concordia home. e2e stops it with a signal, which ends the scope and the processes it started.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { writeFakeCli } from "@concordia/provider-testing/fakeCli";
import * as HostProcess from "@concordia/shared/HostProcess";
import * as NetService from "@concordia/shared/Net";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Argument, Command } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { ScenarioError } from "./shell.ts";

// The replay agent `vp run dev` registers: free, recorded turns through the real adapter.
const REPLAY = { instanceId: "devReplay", model: "showcase" };
// Generated text (titles) cannot go to the replay agent: the server swaps an ACP agent for the
// first enabled real provider, else its default, Codex. So every provider it could fall back to
// is off and Codex is a command that only fails: no run reaches a paid model.
// Mirror of TEXT_GENERATION_FALLBACK_DRIVERS in shared/serverSettings.
const REAL_PROVIDERS = ["codex", "claudeAgent", "cursor", "muse", "pi", "opencode", "antigravity"];

/** Captures must not depend on, or show, the machine that made them. */
/** Where a scenario serves a fake Linear API; nothing listens there unless one does. */
export const SCENARIO_LINEAR_PORT = 13_997;

export const SCENARIO_MACHINE_ENV = {
  CONCORDIA_ENVIRONMENT_LABEL: "Scenario",
  CONCORDIA_ENVIRONMENT_MACHINE_KIND: "laptop",
  CONCORDIA_LINEAR_API_URL: `http://127.0.0.1:${SCENARIO_LINEAR_PORT}/graphql`,
};

/** The hosts outside this computer that the server on `home` connected to, one on each line. */
export const outgoingLog = (home: string) => `${home}/outgoing-connections.log`;

/** Makes a server write its `outgoingLog`. */
export const watchOutgoing = (home: string) => ({
  NODE_OPTIONS: `--import=${new URL("outgoing-connections.ts", import.meta.url).href}`,
  CONCORDIA_SCENARIO_OUTGOING_LOG: outgoingLog(home),
});

const encodeSettings = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

export const prepareHome = Effect.fn("startApp.prepareHome")(function* (home: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fs.remove(home, { recursive: true, force: true });
  yield* fs.makeDirectory(path.join(home, "userdata"), { recursive: true });
  yield* fs.makeDirectory(path.join(home, "bin"));
  // Editor discovery is cached, so the recording shim must exist before the server starts.
  writeFakeCli({
    directory: path.join(home, "bin"),
    name: "cursor",
    source: [
      'import { renameSync, writeFileSync } from "node:fs";',
      "const lines = process.argv.slice(2).map((arg) => `${arg}\\n`);",
      'const temp = new URL("../editor-args.txt.tmp", import.meta.url);',
      'writeFileSync(temp, lines.join(""));',
      'renameSync(temp, new URL("../editor-args.txt", import.meta.url));',
    ].join("\n"),
  });
  const noModel = writeFakeCli({
    directory: path.join(home, "bin"),
    name: "no-model",
    source: 'process.stderr.write("scenarios run no model\\n");\nprocess.exit(1);',
  });
  yield* fs.writeFileString(
    path.join(home, "userdata/settings.json"),
    yield* encodeSettings({
      defaultModelSelection: REPLAY,
      providerInstances: Object.fromEntries(
        REAL_PROVIDERS.map((driver) => [
          driver,
          {
            driver,
            enabled: false,
            ...(driver === "codex" ? { config: { binaryPath: noModel } } : {}),
          },
        ]),
      ),
    }),
  );
});

/** Turns every agent on, each with a stand-in that only knows its version. After `prepareHome`. */
export const installStandInAgents = Effect.fn("startApp.installStandInAgents")(function* (
  home: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  for (const name of ["codex", "claude", "cursor-agent", "muse", "pi", "opencode", "agy"]) {
    writeFakeCli({ directory: path.join(home, "bin"), name, source: 'console.log("1.0.0");' });
  }
  yield* fs.writeFileString(
    path.join(home, "userdata/settings.json"),
    yield* encodeSettings({
      providerInstances: Object.fromEntries(
        REAL_PROVIDERS.map((driver) => [driver, { driver, enabled: true }]),
      ),
    }),
  );
});

/** Starts a process in the caller's scope and hands each line it prints to `onLine`. */
export const start = Effect.fn("startApp.start")(function* (input: {
  readonly cwd: string;
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly env: NodeJS.ProcessEnv;
  readonly onLine: (line: string) => Effect.Effect<void, never, FileSystem.FileSystem>;
}) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const child = yield* spawner.spawn(
    ChildProcess.make(input.command, [...input.args], {
      cwd: input.cwd,
      env: input.env,
      extendEnv: false,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "inherit",
      forceKillAfter: "5 seconds",
    }),
  );
  yield* child.stdout.pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.runForEach(input.onLine),
    Effect.ignore,
    Effect.forkScoped,
  );
  return child;
});

const startApp = Effect.fn("startApp")(function* (input: {
  readonly home: string;
  readonly ports: ReadonlyArray<string>;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const net = yield* NetService.NetService;
  const node = yield* HostProcess.ExecutablePath;
  const checkout = yield* HostProcess.WorkingDirectory;
  const hostEnvironment = yield* HostProcess.Environment;
  yield* prepareHome(input.home);
  const env = {
    ...hostEnvironment,
    PATH: [path.join(input.home, "bin"), hostEnvironment.PATH ?? ""].join(
      (yield* HostProcess.Platform) === "win32" ? ";" : ":",
    ),
    CONCORDIA_AUTO_BOOTSTRAP_PROJECT_FROM_CWD: "0",
    ...SCENARIO_MACHINE_ENV,
  };
  const devRunner = (mode: string, args: ReadonlyArray<string>) => [
    "scripts/dev-runner.ts",
    mode,
    "--home-dir",
    input.home,
    "--no-seed",
    ...args,
  ];

  // e2e opens the app at this host, so the web server is told to bind exactly it. Left to its
  // default, `localhost`, it binds ::1 alone on machines that resolve the name to IPv6 first.
  const [host = "", webPort = ""] = input.ports;
  const origin = `http://${host}:${webPort}`;
  const serverPort = String(yield* net.reserveLoopbackPort());
  const token = yield* (yield* SecureRandom.SecureRandom).uuidV4();
  const credential = `${token}${token}`.replaceAll("-", "");
  // The fixture can retry this credential even if a session response was lost.
  yield* fs.writeFileString(path.join(input.home, "browser-dev-token"), credential, {
    mode: 0o600,
  });
  const ports = ["--port", serverPort, "--dev-url", origin];
  const server = yield* start({
    cwd: checkout,
    command: node,
    args: devRunner("dev:server", ports),
    env: {
      ...env,
      ...watchOutgoing(input.home),
      CONCORDIA_DEV_ALLOWED_ORIGINS: origin,
      CONCORDIA_DEV_AUTH_TOKEN: credential,
    },
    onLine: (line) => (line.includes("pairingUrl:") ? Effect.void : Console.log(line)),
  });
  const web = yield* start({
    cwd: checkout,
    command: node,
    // Vite takes the port itself: the runner's offset cannot name a port below its base, and
    // Linux hands out free ports there.
    args: devRunner("dev:web", [...ports, "--", "--host", host, "--port", webPort]),
    env,
    onLine: Console.log,
  });
  // A web server that came up on another loopback address would leave e2e waiting out its
  // whole startup timeout; say so at once instead.
  const boundElsewhere = Effect.gen(function* () {
    const elsewhere = host === "::1" ? "127.0.0.1" : "::1";
    if (yield* net.hasListenerOnHost(Number(webPort), host)) return yield* Effect.never;
    if (!(yield* net.hasListenerOnHost(Number(webPort), elsewhere))) {
      return yield* new ScenarioError({ message: "The web server is not listening yet." });
    }
    yield* Console.error(
      `The web server listens on ${elsewhere}:${webPort}, not on ${host}: it ignored --host.`,
    );
    return 1;
  }).pipe(
    // oxlint-disable-next-line concordia/no-unbounded-retry -- polls until the web server binds somewhere; raced against the server and web exit codes below
    Effect.retry({
      schedule: Schedule.spaced("1 second"),
      while: (error) => error._tag === "ScenarioError",
    }),
  );
  return yield* Effect.raceAll([server.exitCode, web.exitCode, boundElsewhere]);
});

const command = Command.make(
  "start-app",
  {
    home: Argument.String("concordia-home").pipe(Argument.withDescription("T3 home to recreate.")),
    ports: Argument.String("port").pipe(
      Argument.withDescription("The web host and port."),
      Argument.variadic(),
    ),
  },
  (input) =>
    startApp(input).pipe(
      Effect.flatMap((exitCode) =>
        Effect.sync(() => {
          process.exitCode = Number(exitCode) || 1;
        }),
      ),
    ),
);

if (import.meta.main) {
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.scoped,
    Effect.provide([NodeServices.layer, NodeCrypto.layer, NetService.layer]),
    NodeRuntime.runMain,
  );
}
