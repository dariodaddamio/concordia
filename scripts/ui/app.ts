// Starts the app of this checkout for `vp run ui`: a server on a data folder of its own, the web
// client and a headless browser, signed in.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as HostProcess from "@concordia/shared/HostProcess";
import * as NetService from "@concordia/shared/Net";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";

import { prepareHome, SCENARIO_MACHINE_ENV } from "../scenarios/start-app.ts";
import { serveFakeGitHub } from "../metrics/core/forge.ts";
import { madeUpIssues } from "./issues.ts";
import { serveRemotes } from "./remotes.ts";
import { OWNER_FILE, removeAbandonedRuns } from "./janitor.ts";
import { showcaseSettings } from "./showcase/accounts.ts";
import { ASK_BACK_CHATS, BOX_CHATS, SHOWCASE_CHATS, TODO_CHATS } from "./showcase/chats.ts";
import { makeState, computerMonitor, providerInstances, type StateName, STATES } from "./states.ts";

export class UiError extends Schema.TaggedError<UiError>()("UiError", {
  message: Schema.String,
}) {}

export const LOOPBACK = "127.0.0.1";

const firstLine = (cause: unknown) =>
  String(cause instanceof Error ? cause.message : cause)
    .split("\n")[0]!
    .trim();

/** The one place a Playwright promise becomes an Effect. */
export const browserCall = <A>(what: string, call: () => Promise<A>) =>
  Effect.tryPromise({
    try: call,
    catch: (cause) => new UiError({ message: `${what}: ${firstLine(cause)}` }),
  });

export const repoRoot = Effect.map(Path.Path, (path) =>
  path.resolve(import.meta.dirname, "..", ".."),
);
/** `.concordia` is gitignored, and each checkout has its own. */
export const uiFolder = Effect.gen(function* () {
  const path = yield* Path.Path;
  return path.join(yield* repoRoot, ".concordia", "ui");
});

// Everything else stays behind: keys, tokens and the person's own Concordia settings.
const INHERITED_ENV = new Set(
  [
    "PATH PATHEXT TMPDIR TEMP TMP LANG TZ",
    "SYSTEMROOT SYSTEMDRIVE WINDIR COMSPEC PROGRAMFILES PROGRAMDATA NUMBER_OF_PROCESSORS",
  ].flatMap((names) => names.split(" ")),
);

const encodeSettings = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const decodeSettings = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      defaultModelSelection: Schema.Unknown,
      providerInstances: Schema.Record(Schema.String, Schema.Unknown),
    }),
  ),
);

// Ports a dev server picks by itself (see dev-runner.ts) stay free for the person's own.
const isDevServerPort = (port: number) => port >= 43_773 && port <= 48_733;
const freePort = Effect.flatMap(NetService.NetService, (net) => net.reserveLoopbackPort()).pipe(
  Effect.filterOrFail(
    (port) => !isDevServerPort(port),
    () => new UiError({ message: "No free port outside the dev server's range." }),
  ),
  Effect.retry({ times: 50 }),
);

const answers = (url: string) =>
  browserCall(url, async () => {
    // oxlint-disable-next-line effecttsgo/global-fetch -- a readiness probe that needs no client
    const response = await fetch(url);
    if (!response.ok) throw new Error(`answered ${response.status}`);
  });

/**
 * Playwright's own browser, else any other revision of it, else the Chrome or Edge the machine
 * has. All of them run headless, so no window opens and nothing takes the focus.
 */
const launchBrowser = Effect.fn("ui.launchBrowser")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const environment = yield* HostProcess.Environment;
  const wanted = environment.CONCORDIA_UI_BROWSER;
  const options: Array<{ executablePath?: string; channel?: string }> = [];
  if (wanted) options.push({ executablePath: wanted });
  else {
    options.push({});
    // <browsers>/chromium-1234/chrome-linux64/chrome
    const browsers = path.resolve(chromium.executablePath(), "../../..");
    const names = yield* fs.readDirectory(browsers).pipe(Effect.orElseSucceed(() => []));
    const shells = names.filter((name) => name.startsWith("chromium_headless_shell-")).toSorted();
    for (const shell of shells.toReversed()) {
      const folders = yield* fs
        .readDirectory(path.join(browsers, shell))
        .pipe(Effect.orElseSucceed(() => []));
      for (const folder of folders) {
        for (const file of ["chrome-headless-shell", "headless_shell"]) {
          for (const suffix of ["", ".exe"]) {
            const executablePath = path.join(browsers, shell, folder, `${file}${suffix}`);
            const found = fs.exists(executablePath).pipe(Effect.orElseSucceed(() => false));
            if (yield* found) options.push({ executablePath });
          }
        }
      }
    }
    options.push({ channel: "chrome" }, { channel: "msedge" });
  }
  let failure = "";
  for (const option of options) {
    const launched = yield* browserCall("browser", () =>
      chromium.launch({ headless: true, ...option }),
    ).pipe(Effect.result);
    if (launched._tag === "Success") return launched.success;
    failure ||= launched.failure.message;
  }
  return yield* new UiError({
    message: `No headless browser could start (${failure}). Install one with: node scripts/node_modules/playwright-core/cli.js install --only-shell chromium`,
  });
});

/** Changes with every file the web client is built from that is written, added or removed. */
const webSources = Effect.fn("ui.webSources")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;
  const root = yield* repoRoot;
  const packages = yield* fs.readDirectory(path.join(root, "packages"));
  const folders = [
    ...["src", "vite", "public"].map((name) => path.join(root, "apps/web", name)),
    ...packages.map((name) => path.join(root, "packages", name, "src")),
  ];
  const files = yield* Effect.forEach(folders, (folder) =>
    fs.readDirectory(folder, { recursive: true }).pipe(
      Effect.map((names) => names.map((name) => path.join(folder, name))),
      Effect.orElseSucceed(() => []),
    ),
  );
  const single = ["pnpm-lock.yaml", "apps/web/index.html", "apps/web/vite.config.ts"].map((name) =>
    path.join(root, name),
  );
  const lines = yield* Effect.forEach(
    [...files.flat().toSorted(), ...single],
    (file) =>
      Effect.map(
        fs.stat(file),
        ({ mtime, size }) => `${file} ${size} ${Option.getOrUndefined(mtime)?.getTime()}`,
      ),
    { concurrency: 64 },
  );
  return yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(lines.join("\n")));
});

/**
 * Builds the web client, unless the last build still fits its sources. It gets a folder of its
 * own: a built desktop app may be using `dist`.
 */
const buildWeb = Effect.fn("ui.buildWeb")(function* <E, R>(
  outDir: string,
  build: Effect.Effect<void, E, R>,
) {
  const fs = yield* FileSystem.FileSystem;
  const sources = yield* webSources();
  const builtFrom = `${outDir}.sources`;
  if ((yield* fs.readFileString(builtFrom).pipe(Effect.orElseSucceed(() => ""))) === sources) {
    return;
  }
  yield* fs.remove(builtFrom, { force: true });
  yield* build;
  yield* fs.writeFileString(builtFrom, sources);
});

const vpPath = Effect.gen(function* () {
  const path = yield* Path.Path;
  return path.join(yield* repoRoot, "node_modules/vite-plus/bin/vp");
});

export interface App {
  readonly origin: string;
  readonly context: BrowserContext;
  readonly page: Page;
  /** The first chat of the state, else the start page. The page itself is still on `/`. */
  readonly firstPath: string;
  /** Holds `app.log`, what the server and the web client printed. */
  readonly runFolder: string;
  /** Fails once the server or the web client has ended by itself. */
  readonly died: Effect.Effect<never, UiError>;
}

export interface Look {
  readonly size: { readonly width: number; readonly height: number };
  readonly theme: "light" | "dark";
  readonly language: string;
  /** Pixels of a picture for each pixel of the page. */
  readonly scale: number;
}

/** The module that starts the app; main.tsx in apps/web. */
const ENTRY = "**/src/main.tsx*";
/** What it brings in, with the lazy parts a chat needs, in the order the app runs them. */
const MODULES = [
  "/src/i18n/initializeI18n.ts",
  "/src/AppRoot.tsx",
  "/src/appInit.tsx",
  "/src/components/AppSidebarLayout.tsx",
  "/src/components/ChatView.tsx",
];
const CLIENT_SETTINGS_KEY = "concordia:client-settings:v1";

/** Runs in the page, before the app on a load, and in an open page before a reload. */
export const storeLanguage = ([key, language]: readonly [string, string]) => {
  const settings = JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, unknown>;
  localStorage.setItem(key, JSON.stringify({ ...settings, language }));
};
export const languageEntry = (language: string) => [CLIENT_SETTINGS_KEY, language] as const;

const openContext = Effect.fn("ui.openContext")(function* (origin: string, look: Look) {
  const browser: Browser = yield* Effect.acquireRelease(launchBrowser(), (opened) =>
    browserCall("close", () => opened.close()).pipe(Effect.ignore),
  );
  const context = yield* browserCall("browser", () =>
    browser.newContext({
      baseURL: origin,
      viewport: look.size,
      deviceScaleFactor: look.scale,
      colorScheme: look.theme,
      permissions: ["clipboard-read", "clipboard-write"],
      // Vite would compress thousands of modules for a trip that never leaves the machine.
      extraHTTPHeaders: { "accept-encoding": "identity" },
      storageState: {
        cookies: [],
        origins: [
          {
            origin,
            localStorage: [
              {
                name: CLIENT_SETTINGS_KEY,
                value: JSON.stringify({ language: look.language }),
              },
            ],
          },
        ],
      },
    }),
  );
  context.setDefaultTimeout(5_000);
  return context;
});

export const startApp = Effect.fn("ui.startApp")(function* (input: {
  readonly built: boolean;
  readonly state: StateName;
  readonly look: Look;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const node = yield* HostProcess.ExecutablePath;
  const hostEnvironment = yield* HostProcess.Environment;
  const root = yield* repoRoot;
  const folder = yield* uiFolder;
  const runs = path.join(folder, "runs");
  yield* fs.makeDirectory(runs, { recursive: true });
  yield* removeAbandonedRuns(runs);

  const runFolder = yield* fs.makeTempDirectory({ directory: runs, prefix: "run-" });
  const pids = yield* Queue.unbounded<string, Cause.Done>();
  // Detached, so a signal to this process group or a Windows job does not take it along.
  const janitor = yield* Effect.acquireRelease(
    spawner.spawn(
      ChildProcess.make(node, [path.join(import.meta.dirname, "janitor.ts"), runFolder], {
        cwd: root,
        detached: true,
        windowsHide: true,
        stdin: { stream: Stream.fromQueue(pids).pipe(Stream.encodeText), endOnDone: true },
        stdout: "ignore",
        stderr: "ignore",
      }),
    ),
    (child) =>
      Queue.end(pids).pipe(
        Effect.andThen(child.exitCode),
        Effect.timeout("20 seconds"),
        Effect.ignore,
      ),
  );
  yield* fs.writeFileString(path.join(runFolder, OWNER_FILE), `${process.pid}`);

  const home = path.join(runFolder, "home");
  const base = path.join(runFolder, "data");
  yield* fs.makeDirectory(home);
  yield* prepareHome(base);
  const settingsFile = path.join(base, "userdata/settings.json");
  const settings = yield* fs.readFileString(settingsFile).pipe(Effect.flatMap(decodeSettings));
  const played = {
    showcase: SHOWCASE_CHATS,
    "ask-back": ASK_BACK_CHATS,
    box: BOX_CHATS,
    todos: TODO_CHATS,
  }[input.state as string];
  const showcase = played === undefined ? undefined : yield* showcaseSettings(base, played);
  yield* fs.writeFileString(
    settingsFile,
    yield* encodeSettings({
      ...settings,
      // Chats that only pretend to work must not keep the person's computer awake.
      keepAwakeWhileAgentsWork: false,
      ...(input.state === "cloud-start"
        ? { defaultModelSelection: { instanceId: "claudeOne", model: "claude-opus-5-6" } }
        : {}),
      ...showcase,
      providerInstances: {
        ...settings.providerInstances,
        ...(showcase?.providerInstances ?? (yield* providerInstances(base, input.state))),
      },
    }),
  );

  const forge =
    input.state === "issues"
      ? yield* serveFakeGitHub({ issues: madeUpIssues() }).pipe(
          Effect.mapError((error) => new UiError({ message: firstLine(error) })),
        )
      : undefined;
  const remotes =
    input.state === "cloud-start"
      ? yield* serveRemotes(path.join(runFolder, "remotes"))
      : undefined;
  const [serverPort, webPort] = [yield* freePort, yield* freePort];
  const server = `http://${LOOPBACK}:${serverPort}`;
  const origin = `http://${LOOPBACK}:${webPort}`;
  const credential = `${yield* (yield* SecureRandom.SecureRandom).uuidV4()}${yield* (yield* SecureRandom.SecureRandom).uuidV4()}`;
  const env: Record<string, string> = {
    ...Object.fromEntries(
      Object.entries(hostEnvironment).filter(
        (entry): entry is [string, string] =>
          entry[1] !== undefined && INHERITED_ENV.has(entry[0].toUpperCase()),
      ),
    ),
    HOME: home,
    USERPROFILE: home,
    APPDATA: path.join(home, "AppData", "Roaming"),
    LOCALAPPDATA: path.join(home, "AppData", "Local"),
    // Kept between runs: it holds compiled code only, and saves the server a second.
    NODE_COMPILE_CACHE: path.join(folder, "compile-cache"),
    CONCORDIA_VITE_CACHE_DIR: path.join(folder, "vite-cache"),
    OTEL_SDK_DISABLED: "true",
    CONCORDIA_TELEMETRY_ENABLED: "false",
    CONCORDIA_NO_BROWSER: "1",
    CONCORDIA_AUTO_BOOTSTRAP_PROJECT_FROM_CWD: "0",
    ...SCENARIO_MACHINE_ENV,
    CONCORDIA_ENVIRONMENT_LABEL: input.state === "showcase" ? "Laptop" : "Dev",
  };

  const log = path.join(runFolder, "app.log");
  const startNode = Effect.fn("ui.startNode")(function* (
    cwd: string,
    args: ReadonlyArray<string>,
    extra: Record<string, string>,
  ) {
    const child = yield* spawner.spawn(
      ChildProcess.make(node, [...args], {
        cwd: path.join(root, cwd),
        env: { ...env, ...extra },
        extendEnv: false,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      }),
    );
    yield* Queue.offer(pids, `${child.pid}\n`);
    yield* child.all.pipe(
      Stream.run(fs.sink(log, { flag: "a" })),
      Effect.ignore,
      Effect.forkScoped,
    );
    return child;
  });
  const logged = fs.readFileString(log).pipe(
    Effect.orElseSucceed(() => ""),
    Effect.map((text) => text.slice(-3_000)),
  );

  const dist = path.join(folder, "dist");
  if (input.built) {
    const build = Effect.gen(function* () {
      const args = [yield* vpPath, "build", "--outDir", dist, "--bypass-lock"];
      const child = yield* startNode("apps/web", args, { CONCORDIA_WEB_SOURCEMAP: "0" });
      if ((yield* child.exitCode) === 0) return;
      return yield* new UiError({ message: `The build failed:\n${yield* logged}` });
    });
    yield* buildWeb(dist, build);
  }

  const computer = yield* computerMonitor(base, input.state);
  const serverProcess = yield* startNode(
    "apps/server",
    [
      ...(computer === undefined ? [] : ["--import", computer.counters]),
      "src/bin.ts",
      "serve",
      "--base-dir",
      base,
      "--host",
      LOOPBACK,
      "--port",
      `${serverPort}`,
      "--dev-url",
      origin,
    ],
    {
      ...forge?.env,
      CONCORDIA_DEV_AUTH_TOKEN: credential,
      ...(computer === undefined ? {} : { CONCORDIA_RESOURCE_MONITOR_PATH: computer.monitor }),
    },
  );
  const web = input.built
    ? ["preview", "--outDir", dist, "--port", `${webPort}`, "--strictPort"]
    : ["dev", "--bypass-lock"];
  // Without a limit Vite holds 400 MB of garbage from the first load, and starts a second sooner.
  const memory = input.built ? [] : ["--max-old-space-size=512"];
  const webProcess = yield* startNode("apps/web", [...memory, yield* vpPath, ...web], {
    PORT: `${webPort}`,
    CONCORDIA_PORT: `${serverPort}`,
    CONCORDIA_DEV_WEB_HOST: LOOPBACK,
    CONCORDIA_SINGLE_ORIGIN_DEV: "1",
    CONCORDIA_REACT_COMPILER_CACHE: path.join(folder, "react-cache"),
  });
  // Closing the janitor's pipe before the scope stops the children one by one saves their
  // graceful shutdown: this data is thrown away.
  yield* Effect.addFinalizer(() =>
    Queue.end(pids).pipe(
      Effect.andThen(janitor.exitCode),
      Effect.timeout("20 seconds"),
      Effect.ignore,
    ),
  );

  const ready = (url: string) =>
    answers(url).pipe(
      Effect.retry({ schedule: Schedule.spaced("50 millis") }),
      Effect.timeout("90 seconds"),
    );
  // The first exit, also by a signal, which `exitCode` reports as a failure.
  const died = Effect.raceAllFirst([serverProcess.exitCode, webProcess.exitCode]).pipe(
    Effect.ignore,
    Effect.andThen(logged),
    Effect.flatMap((text) =>
      Effect.fail(new UiError({ message: `The app stopped by itself:\n${text}` })),
    ),
  );

  const context = yield* openContext(origin, input.look);
  const page = yield* browserCall("browser", () => context.newPage());
  const { promise: stateIsMade, resolve: startPage } = Promise.withResolvers<void>();
  const openPage = Effect.gen(function* () {
    yield* ready(`${origin}/`);
    yield* browserCall("page", async () => {
      if (input.built) {
        await stateIsMade;
        await page.goto("/", { waitUntil: "commit" });
        return;
      }
      // The page loads its many modules while the server starts and the state is made. The app
      // itself starts after that: a server that is still down would change what it shows.
      await page.route(
        ENTRY,
        async (route) => {
          await stateIsMade;
          await route.continue();
        },
        { times: 1 },
      );
      await page.goto("/", { waitUntil: "commit" });
      await page.evaluate((modules) => {
        for (const module of modules) import(module).catch(() => undefined);
      }, MODULES);
    });
  });
  const makeFirstState = Effect.gen(function* () {
    yield* ready(`${server}/.well-known/t3/environment`);
    const ticket = yield* browserCall("sign-in", async () => {
      const post = async (path: string, data?: unknown) => {
        const response = await context.request.post(`${server}${path}`, {
          headers: { origin },
          ...(data === undefined ? {} : { data }),
        });
        if (!response.ok()) throw new Error(`the server answered ${response.status()}`);
        return (await response.json()) as Record<string, string>;
      };
      await post("/api/auth/browser-session", { credential });
      return (await post("/api/auth/websocket-ticket")).ticket!;
    });
    const chat = yield* makeState({
      state: input.state,
      origin: server,
      ticket,
      folder: runFolder,
      ...(forge === undefined ? {} : { putOnGitHub: forge.setupProject }),
      ...(remotes === undefined ? {} : { remotes }),
    });
    if (chat === undefined) return STATES[input.state].chats === null ? "/welcome" : "/";
    const { environmentId } = yield* browserCall("environment", async () => {
      const response = await context.request.get(`${server}/.well-known/t3/environment`);
      return (await response.json()) as { environmentId: string };
    });
    return `/${environmentId}/${chat}`;
  });
  const [firstPath] = yield* Effect.all(
    [makeFirstState.pipe(Effect.tap(() => Effect.sync(startPage))), openPage],
    { concurrency: "unbounded" },
  ).pipe(Effect.raceFirst(died));
  return { origin, context, page, firstPath, runFolder, died } satisfies App;
}, Effect.provide(NodeCrypto.layer));
