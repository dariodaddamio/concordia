import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  AuthProvidersManageScope,
  AuthSessionId,
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderAuthState,
  type ProviderInstanceConfig,
  type ProviderSetupError,
  SecretProviderId,
  WS_METHODS,
} from "@concordia/contracts";
import * as McpProviderSessions from "@concordia/provider-core/server/McpProviderSessions";
import * as ProviderEventLoggers from "@concordia/provider-core/server/ProviderEventLoggers";
import * as ProviderLatestVersions from "@concordia/provider-core/server/ProviderLatestVersions";
import * as SecretResolver from "@concordia/secret-provider-core/server/SecretResolver";
import { accountOrder } from "@concordia/shared/accountSwitch";
import * as HostProcess from "@concordia/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import { HttpClient } from "effect/http";
import * as RpcTest from "effect/rpc/RpcTest";

import * as RpcAuthorization from "../auth/RpcAuthorization.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as BackgroundPolicy from "../background/BackgroundPolicy.ts";
import * as HostPowerMonitor from "../background/HostPowerMonitor.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as RpcInstrumentation from "../observability/RpcInstrumentation.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as NodePtyAdapter from "../terminal/NodePtyAdapter.ts";
import * as PortScanner from "../preview/PortScanner.ts";
import * as Settings from "../serverSettings.ts";
import { layerProviderAuthWsRpc, ProviderAuthWsRpcGroup } from "../ws.ts";
import * as CodexInstallation from "./CodexInstallation.ts";
import * as CodexManagedTokenBroker from "./CodexManagedTokenBroker.ts";
import { ClaudeDriver, type ClaudeDriverEnv } from "./Drivers/ClaudeDriver.ts";
import { CodexDriver, type CodexDriverEnv } from "./Drivers/CodexDriver.ts";
import * as ModelManifest from "./ModelManifest.ts";
import {
  folderAccounts,
  isolatedAccountEnvironment,
  isSameFolder,
  leavesFolderEmpty,
  resolveAccountFolder,
} from "./providerAccountFolder.ts";
import * as ProviderAuthService from "./ProviderAuthService.ts";
import * as ProviderHostLive from "./ProviderHostLive.ts";
import * as ProviderInstallationGate from "./ProviderInstallationGate.ts";
import * as ProviderInstanceRegistry from "./ProviderInstanceRegistry.ts";
import * as ProviderOrchestrationAdapterInfrastructure from "./ProviderOrchestrationAdapterInfrastructure.ts";
import * as ResetCreditCoordinator from "./resetCreditCoordinator.ts";

const CLAUDE = ProviderDriverKind.make("claudeAgent");
const CODEX = ProviderDriverKind.make("codex");
const firstClaude = ProviderInstanceId.make("claudeAgent");
const firstCodex = ProviderInstanceId.make("codex");
const owner = "client";
const peer = `${import.meta.dirname}/testFixtures/codexLoginMockPeer.mjs`;

// Both keep a sign-in in the folder their driver gives them, as the real CLIs do, and log which
// folder and which made-up login each run received.
const FAKE_CLAUDE = `#!/bin/sh
folder="\${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
echo "$1 $2|$folder|\${CLAUDE_CODE_OAUTH_TOKEN-none}|\${ANTHROPIC_CONFIG_DIR-none}" >> "$CONCORDIA_FAKE_LOG"
case "$1 $2" in
"--version "*) echo "2.1.219 (Claude Code)" ;;
"auth login")
  echo "https://claude.ai/oauth/authorize?abc123"
  IFS= read -r code || exit 1
  [ "$code" = good-code ] || exit 1
  echo "signed in by $$" > "$folder/.credentials.json"
  ;;
"auth logout") rm -f "$folder/.credentials.json" ;;
"auth status")
  if [ -e "$folder/.credentials.json" ]; then echo '{"loggedIn":true}'; exit 0; fi
  echo '{"loggedIn":false}'; exit 1
  ;;
*) exit 1 ;;
esac
`;
const FAKE_CODEX = `#!/bin/sh
export CODEX_HOME="\${CODEX_HOME:-$HOME/.codex}"
echo "codex $*|$CODEX_HOME|\${OPENAI_API_KEY-none}|none" >> "$CONCORDIA_FAKE_LOG"
exec "${process.execPath}" "${peer}" "$@"
`;

const layerNode = Layer.mergeAll(
  NodeServices.layer,
  NodeCrypto.layer,
  NodePtyAdapter.layer.pipe(Layer.provide(NodeServices.layer)),
);

/** Everything the production Claude and Codex drivers need, without a network. */
const layerDrivers = (home: string, environment: NodeJS.ProcessEnv) => {
  const infrastructure = Layer.mergeAll(
    layerNode,
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make(() => Effect.die("This test has no network.")),
    ),
    ModelManifest.layerTest,
    Settings.ServerSettingsService.layerTest({ enableProviderUpdateChecks: false }),
    Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
      getEnvironmentId: Effect.succeed(EnvironmentId.make("00000000-0000-4000-8000-000000000001")),
    }),
    BackgroundPolicy.layer.pipe(
      Layer.provide(Layer.effect(HostPowerMonitor.HostPowerMonitor, HostPowerMonitor.make())),
      Layer.provide(Settings.ServerSettingsService.layerTest()),
      Layer.provide(layerNode),
    ),
    Layer.succeed(
      ProviderEventLoggers.ProviderEventLoggers,
      ProviderEventLoggers.NoOpProviderEventLoggers,
    ),
    ProviderLatestVersions.layer,
    McpProviderSessions.layer,
    ProviderInstallationGate.layer,
    ResetCreditCoordinator.layerTest,
    Layer.succeed(
      CodexManagedTokenBroker.CodexManagedTokenBroker,
      CodexManagedTokenBroker.CodexManagedTokenBroker.of({
        endpoint: Effect.succeed("unused-private-pipe"),
        awaitIdle: Effect.void,
      }),
    ),
  );
  const dependencies = Layer.mergeAll(
    ServerSecretStore.layer,
    SecretResolver.layer({ drivers: [], secretProviders: Effect.succeed({}) }),
    CodexInstallation.CodexInstallation.layer,
  ).pipe(
    Layer.provideMerge(ServerConfig.layerTest(home, `${home}/concordia`)),
    Layer.provideMerge(infrastructure),
  );
  return ProviderOrchestrationAdapterInfrastructure.layer.pipe(
    Layer.provideMerge(ProjectionStore.layer),
    Layer.provideMerge(SqlitePersistence.layerMemory),
    Layer.provideMerge(PortScanner.layerTest),
    Layer.provideMerge(ProviderHostLive.layer.pipe(Layer.provideMerge(dependencies))),
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.succeed(HostProcess.HomeDirectory, home),
        Layer.succeed(HostProcess.Environment, environment),
      ),
    ),
  );
};

/** The Claude driver launches from the server's real environment, so it is replaced for the test. */
const replaceServerEnvironment = (environment: NodeJS.ProcessEnv) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const previous = process.env;
      process.env = environment;
      return previous;
    }),
    (previous) =>
      Effect.sync(() => {
        process.env = previous;
      }),
  );

/**
 * A user home with a signed-in Claude and Codex, and the auth service over the production drivers.
 * The server's own environment carries made-up logins.
 */
const makeHarness = Effect.fn("providerAccountFolder.test.makeHarness")(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* fileSystem.realPath(
    yield* fileSystem.makeTempDirectoryScoped({ prefix: "concordia-accounts-" }),
  );
  const firstFiles = [path.join(home, ".claude"), path.join(home, ".codex")].map((folder) => ({
    folder,
    file: path.join(folder, folder.endsWith(".claude") ? ".credentials.json" : "auth.json"),
  }));
  for (const { folder, file } of firstFiles) {
    yield* fileSystem.makeDirectory(folder);
    yield* fileSystem.writeFileString(file, `first sign-in\u0000${folder}`);
  }
  const binaries = new Map([
    [CLAUDE, path.join(home, "claude")],
    [CODEX, path.join(home, "codex")],
  ]);
  yield* fileSystem.writeFileString(binaries.get(CLAUDE)!, FAKE_CLAUDE, { mode: 0o755 });
  yield* fileSystem.writeFileString(binaries.get(CODEX)!, FAKE_CODEX, { mode: 0o755 });
  const log = path.join(home, "runs.log");
  yield* fileSystem.writeFileString(log, "");
  const environment = {
    PATH: "/usr/bin:/bin",
    HOME: home,
    CONCORDIA_FAKE_LOG: log,
    CONCORDIA_CODEX_LOGIN_LOG: path.join(home, "codex.log"),
    CONCORDIA_CODEX_LOGIN_SAVES: "1",
    CLAUDE_CODE_OAUTH_TOKEN: "server-login",
    OPENAI_API_KEY: "server-login",
    CONCORDIA_CODEX_LAUNCH_ARGS: "-c model_provider=server-proxy",
  };
  yield* replaceServerEnvironment(environment);

  const snapshotFirst = Effect.forEach(firstFiles, ({ file }) =>
    Effect.gen(function* () {
      const info = yield* fileSystem.stat(file);
      return {
        bytes: Array.from(yield* fileSystem.readFile(file)),
        modified: Option.map(info.mtime, (date) => date.getTime()),
      };
    }),
  );
  /** Each CLI run in `folder`: its command, and the login and Anthropic folder it was given. */
  const runsIn = (folder: string) =>
    fileSystem.readFileString(log).pipe(
      Effect.map((text) =>
        text
          .split("\n")
          .map((line) => line.split("|"))
          .filter(([, used]) => used === folder)
          .map(([command, , login, anthropic]) => ({ command, login, anthropic })),
      ),
    );

  const context = yield* Layer.build(layerDrivers(home, environment));
  const settings = yield* Effect.service(Settings.ServerSettingsService).pipe(
    Effect.provide(context),
  );
  const { registry, mutator } = yield* ProviderInstanceRegistry.makeProviderInstanceRegistry<
    ClaudeDriverEnv | CodexDriverEnv
  >({ drivers: [ClaudeDriver, CodexDriver], configMap: {} }).pipe(Effect.provide(context));
  const service = yield* ProviderAuthService.makeWithRelease(() =>
    Effect.die("No session runs in this test."),
  ).pipe(
    Effect.provideService(ProviderInstanceRegistry.ProviderInstanceRegistry, registry),
    Effect.provide(context),
  );

  /** Starts and stops accounts to match the saved ones, as the server does after a settings write. */
  const apply = settings.getSettings.pipe(
    Effect.flatMap(({ providerInstances }) => mutator.reconcile(providerInstances)),
  );
  const save = (id: ProviderInstanceId, instance: ProviderInstanceConfig) =>
    settings.updateProviderInstance({
      operation: "create",
      instanceId: id,
      instance: {
        ...instance,
        config: {
          ...(instance.config as object | undefined),
          binaryPath: binaries.get(instance.driver)!,
        },
      },
    });
  const add = (id: ProviderInstanceId, instance: ProviderInstanceConfig) =>
    save(id, instance).pipe(Effect.andThen(apply));
  yield* add(firstClaude, { driver: CLAUDE });
  yield* add(firstCodex, { driver: CODEX });
  /** What Add account does before its sign-in. */
  const addAccount = Effect.fn(function* (driver: ProviderDriverKind) {
    const { homePath, instanceId } = yield* service.createAccountFolder({ driver });
    yield* add(instanceId, { driver, accountSetup: "open", config: { homePath } });
    const file = path.join(homePath, driver === CLAUDE ? ".credentials.json" : "auth.json");
    return { homePath, instanceId, file };
  });

  const waitFor = (instanceId: ProviderInstanceId, phase: ProviderAuthState["phase"]) =>
    service.subscribe({ instanceId }, owner).pipe(
      Stream.filter((state) => state.phase === phase),
      Stream.runHead,
      Effect.map(Option.getOrThrow),
    );
  /** Pastes the code a remote browser would send. */
  const paste = Effect.fn(function* (instanceId: ProviderInstanceId, code: string) {
    const { flowId } = yield* waitFor(instanceId, "waiting");
    yield* service.complete({ instanceId, flowId: flowId!, callbackUrl: code }, owner);
  });
  const signInToClaude = Effect.fn(function* (instanceId: ProviderInstanceId, code = "good-code") {
    yield* service.start({ instanceId, exclusive: true, callbackMode: "client" }, owner);
    yield* paste(instanceId, code);
  });
  /** Confirms the account as a window shows it now. */
  const confirm = Effect.fn(function* (
    instanceId: ProviderInstanceId,
    seen: { readonly flowId?: string | null; readonly email?: string } = {},
  ) {
    const state = yield* service
      .subscribe({ instanceId }, "any window")
      .pipe(Stream.runHead, Effect.map(Option.getOrThrow));
    const instance = yield* registry.getInstance(instanceId);
    const email = (yield* instance!.snapshot.getSnapshot).auth.email ?? null;
    return yield* service.confirm({
      instanceId,
      flowId: state.flowId,
      email,
      displayName: "Work",
      ...seen,
    });
  });
  const setupOf = (instanceId: ProviderInstanceId) =>
    settings.getSettings.pipe(
      Effect.map(({ providerInstances }) => providerInstances[instanceId]?.accountSetup),
    );
  /** One window's connection, through the handlers the server gives it. */
  const connect = (session: string) =>
    RpcTest.makeClient(ProviderAuthWsRpcGroup).pipe(
      Effect.provide(
        Layer.mergeAll(
          layerProviderAuthWsRpc(AuthSessionId.make(session)),
          RpcAuthorization.layer([AuthProvidersManageScope]),
          RpcInstrumentation.makeRpcInstrumentationLayer({
            userAgent: undefined,
            surface: undefined,
          }),
        ),
      ),
      Effect.provideService(ProviderAuthService.ProviderAuthService, service),
    );
  return {
    fileSystem,
    path,
    home,
    connect,
    confirm,
    setupOf,
    /** What a server restart leaves: the same accounts and folders, and no sign-in it remembers. */
    forgetSignIns: mutator.reconcile({}).pipe(Effect.andThen(apply)),
    service,
    settings,
    registry,
    add,
    addAccount,
    save,
    apply,
    waitFor,
    paste,
    signInToClaude,
    snapshotFirst,
    runsIn,
  };
});

const refusal = <A>(start: Effect.Effect<A, ProviderSetupError>) =>
  Effect.flip(start).pipe(Effect.map((error) => error.detail));

// The fake CLIs are /bin/sh scripts, and links need no privilege here.
describe.skipIf(HostProcess.Platform.defaultValue() === "win32")("account folders", () => {
  it.live("signs new accounts into folders of their own, without the server's own logins", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness();
      const before = yield* h.snapshotFirst;
      const folders = [];
      for (const driver of [CLAUDE, CLAUDE, CODEX]) {
        const { homePath, instanceId, file } = yield* h.addAccount(driver);
        assert.strictEqual(h.path.dirname(homePath), h.path.join(h.home, "concordia", "homes"));
        assert.match(h.path.basename(homePath), /^(?:claude|codex)-[0-9a-f]{12}$/);
        assert.strictEqual((yield* h.fileSystem.stat(homePath)).mode & 0o777, 0o700);
        if (driver === CLAUDE) yield* h.signInToClaude(instanceId);
        else yield* h.service.start({ instanceId, exclusive: true, callbackMode: "client" }, owner);
        yield* h.waitFor(instanceId, "succeeded");
        assert.isTrue(yield* h.fileSystem.exists(file));
        const runs = yield* h.runsIn(homePath);
        assert.isNotEmpty(runs);
        for (const run of runs) {
          assert.strictEqual(run.login, "none", run.command);
          const own = driver === CLAUDE ? h.path.join(homePath, "anthropic") : "none";
          assert.strictEqual(run.anthropic, own, run.command);
          assert.notInclude(run.command, "server-proxy");
        }
        folders.push(homePath);
      }
      assert.strictEqual(new Set(folders).size, 3);
      assert.deepStrictEqual(yield* h.snapshotFirst, before);
      // Accounts from before keep running with what the server has.
      for (const folder of [".claude", ".codex"]) {
        const runs = yield* h.runsIn(h.path.join(h.home, folder));
        assert.isNotEmpty(runs);
        assert.isTrue(runs.every((run) => run.login === "server-login"));
        const servers = runs.filter((run) => run.command!.startsWith("codex app-server"));
        assert.isTrue(servers.every((run) => run.command!.includes("server-proxy")));
      }
    }).pipe(Effect.scoped, Effect.provide(layerNode)),
  );

  it.live("keeps a login and launch arguments that are set on the new account itself", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness();
      const own: ReadonlyArray<readonly [ProviderDriverKind, Record<string, string>]> = [
        [CLAUDE, { CLAUDE_CODE_OAUTH_TOKEN: "account-login" }],
        [
          CODEX,
          {
            OPENAI_API_KEY: "account-login",
            CONCORDIA_CODEX_LAUNCH_ARGS: "-c model_provider=account-proxy",
          },
        ],
      ];
      for (const [driver, variables] of own) {
        const { homePath, instanceId } = yield* h.service.createAccountFolder({ driver });
        yield* h.add(instanceId, {
          driver,
          accountSetup: "open",
          environment: Object.entries(variables).map(([name, value]) => ({
            name,
            value,
            sensitive: true,
          })),
          config: { homePath },
        });
        if (driver === CLAUDE) yield* h.signInToClaude(instanceId);
        else yield* h.service.start({ instanceId, exclusive: true, callbackMode: "client" }, owner);
        yield* h.waitFor(instanceId, "succeeded");
        const runs = yield* h.runsIn(homePath);
        assert.isNotEmpty(runs);
        assert.isTrue(runs.every((run) => run.login === "account-login"));
        const servers = runs.filter((run) => run.command!.startsWith("codex app-server"));
        assert.strictEqual(servers.length > 0, driver === CODEX);
        assert.isTrue(servers.every((run) => run.command!.includes("account-proxy")));
      }
    }).pipe(Effect.scoped, Effect.provide(layerNode)),
  );

  it.live("refuses to sign in where another account already keeps its sign-in", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness();
      const before = yield* h.snapshotFirst;
      yield* h.fileSystem.symlink(h.path.join(h.home, ".claude"), h.path.join(h.home, "link"));
      const cases: ReadonlyArray<readonly [string, ProviderInstanceConfig, boolean]> = [
        // Today's dialog: an empty folder field, with or without the flag.
        ["empty", { driver: CLAUDE }, false],
        ["emptyCodex", { driver: CODEX, config: { setupMode: "existing" } }, false],
        ["named", { driver: CLAUDE, config: { homePath: "~/.claude" } }, true],
        ["linked", { driver: CLAUDE, config: { homePath: "~/link/" } }, true],
        [
          "variable",
          {
            driver: CODEX,
            environment: [{ name: "CODEX_HOME", value: "~/.codex", sensitive: false }],
          },
          true,
        ],
        ["open", { driver: CLAUDE, accountSetup: "open", config: { homePath: "~/link" } }, false],
      ];
      for (const [name, instance, exclusive] of cases) {
        const instanceId = ProviderInstanceId.make(name);
        yield* h.add(instanceId, instance);
        const detail = yield* refusal(
          h.service.start({ instanceId, ...(exclusive ? { exclusive } : {}) }, owner),
        );
        assert.include(detail, "same folder as", name);
        yield* h.settings.updateProviderInstance({ operation: "remove", instanceId });
        yield* h.apply;
      }
      assert.deepStrictEqual(yield* h.snapshotFirst, before);
    }).pipe(Effect.scoped, Effect.provide(layerNode)),
  );

  it.live(
    "uses one folder for the check and every command when a variable names it relatively",
    () =>
      Effect.gen(function* () {
        const h = yield* makeHarness();
        const { homePath, instanceId, file } = yield* h.addAccount(CLAUDE);
        // Sign-out runs in the user's home, where this path is the new account's folder.
        const value = h.path.relative(h.home, homePath);
        const existing = ProviderInstanceId.make("existing");
        yield* h.add(existing, {
          driver: CLAUDE,
          environment: [{ name: "CLAUDE_CONFIG_DIR", value, sensitive: false }],
        });
        yield* h.signInToClaude(instanceId);
        yield* h.waitFor(instanceId, "succeeded");
        yield* h.service.logout({ instanceId: existing });
        assert.isTrue(yield* h.fileSystem.exists(file));
        assert.isEmpty(yield* h.runsIn(value));
        const commands = (yield* h.runsIn(h.path.resolve(value))).map(({ command }) => command);
        assert.include(commands, "auth logout");

        // The same for a home folder that the account's own variables move.
        yield* h.fileSystem.symlink(homePath, h.path.join(h.home, "concordia", ".claude"));
        yield* h.add(ProviderInstanceId.make("moved"), {
          driver: CLAUDE,
          environment: [
            { name: "HOME", value: h.path.join(h.home, "concordia"), sensitive: false },
          ],
        });
        assert.include(yield* refusal(h.service.restart({ instanceId }, owner)), "same folder as");
      }).pipe(Effect.scoped, Effect.provide(layerNode)),
  );

  it.live("refuses a new account where a command line login was already saved", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness();
      for (const driver of [CLAUDE, CODEX]) {
        const { instanceId, file } = yield* h.addAccount(driver);
        yield* h.fileSystem.writeFileString(file, "made with the CLI");
        const detail = yield* refusal(h.service.start({ instanceId, exclusive: true }, owner));
        assert.include(detail, "already holds a login", driver);
        assert.strictEqual(yield* h.fileSystem.readFileString(file), "made with the CLI");
      }
      // A folder somebody typed: no account of Concordia's uses it, so only its owner knows it.
      const typed = h.path.join(h.home, ".codex_personal");
      yield* h.fileSystem.makeDirectory(typed);
      yield* h.fileSystem.writeFileString(h.path.join(typed, "auth.json"), "made with the CLI");
      const link = h.path.join(h.home, "concordia", "homes", "codex-0123456789ab");
      yield* h.fileSystem.symlink(typed, link);
      for (const [name, homePath] of Object.entries({ typed, link })) {
        const instanceId = ProviderInstanceId.make(name);
        yield* h.add(instanceId, { driver: CODEX, config: { homePath } });
        const detail = yield* refusal(h.service.start({ instanceId, exclusive: true }, owner));
        assert.include(detail, "no record of making this folder", name);
        yield* h.settings.updateProviderInstance({ operation: "remove", instanceId });
        yield* h.apply;
      }
      assert.strictEqual(
        yield* h.fileSystem.readFileString(h.path.join(typed, "auth.json")),
        "made with the CLI",
      );
    }).pipe(Effect.scoped, Effect.provide(layerNode)),
  );

  it.live("signs out only in a folder it recorded for that very account", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness();
      const homes = h.path.join(h.home, "concordia", "homes");
      const refuseBoth = Effect.fn(function* (
        name: string,
        driver: ProviderDriverKind,
        homePath: string,
      ) {
        const file = h.path.join(homePath, driver === CLAUDE ? ".credentials.json" : "auth.json");
        yield* h.fileSystem.writeFileString(file, "made with the CLI");
        const instanceId = ProviderInstanceId.make(name);
        yield* h.add(instanceId, { driver, accountSetup: "open", config: { homePath } });
        for (const signIn of [
          h.service.restart({ instanceId }, owner),
          h.service.start({ instanceId, exclusive: true }, owner),
        ]) {
          assert.include(yield* refusal(signIn), "Remove the account and use Add account", name);
        }
        assert.strictEqual(yield* h.fileSystem.readFileString(file), "made with the CLI", name);
        yield* h.settings.updateProviderInstance({ operation: "remove", instanceId });
        yield* h.apply;
      });
      const remove = (instanceId: ProviderInstanceId) =>
        h.settings
          .updateProviderInstance({ operation: "remove", instanceId })
          .pipe(Effect.andThen(h.apply));

      // Made by hand, or by a build that kept no record.
      const byHand = h.path.join(homes, "claude-0123456789ab");
      yield* h.fileSystem.makeDirectory(byHand, { recursive: true });
      yield* refuseBoth("claudeAgent_0123456789ab", CLAUDE, byHand);

      // Concordia's folder, claimed by another account or for another provider.
      const added = yield* h.addAccount(CLAUDE);
      yield* remove(added.instanceId);
      yield* refuseBoth("other", CLAUDE, added.homePath);
      yield* refuseBoth(added.instanceId, CODEX, added.homePath);

      // Another folder put where Concordia's was.
      const replaced = yield* h.addAccount(CODEX);
      yield* remove(replaced.instanceId);
      yield* h.fileSystem.rename(replaced.homePath, h.path.join(h.home, "moved"));
      yield* h.fileSystem.makeDirectory(replaced.homePath);
      yield* refuseBoth(replaced.instanceId, CODEX, replaced.homePath);
    }).pipe(Effect.scoped, Effect.provide(layerNode)),
  );

  it.live("signs an unconfirmed account out and in again in the same folder", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness();
      const { homePath, instanceId, file } = yield* h.addAccount(CLAUDE);
      yield* h.signInToClaude(instanceId);
      yield* h.waitFor(instanceId, "succeeded");
      const first = yield* h.fileSystem.readFileString(file);
      const controller = (yield* h.registry.getInstance(instanceId))?.auth;

      const { flowId } = yield* h.service.restart({ instanceId, callbackMode: "client" }, owner);
      assert.isFalse(yield* h.fileSystem.exists(file));
      // Another window can neither end this sign-in nor replace it.
      assert.include(
        yield* refusal(h.service.restart({ instanceId }, "other client")),
        "already in progress",
      );
      assert.strictEqual((yield* h.waitFor(instanceId, "waiting")).flowId, flowId);
      yield* h.paste(instanceId, "good-code");
      yield* h.waitFor(instanceId, "succeeded");
      assert.notStrictEqual(yield* h.fileSystem.readFileString(file), first);
      assert.strictEqual((yield* h.registry.getInstance(instanceId))?.auth, controller);
      const signIns = (yield* h.runsIn(homePath)).filter(({ command }) =>
        /^auth log/.test(command!),
      );
      assert.deepStrictEqual(
        signIns.map(({ command }) => command),
        ["auth login", "auth logout", "auth login"],
      );
    }).pipe(Effect.scoped, Effect.provide(layerNode)),
  );

  it.live("gives a sign-in to the window that started it, not to the whole session", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness();
      const { instanceId, file } = yield* h.addAccount(CLAUDE);
      const [first, second, returned, stranger] = yield* Effect.all([
        h.connect("session"),
        h.connect("session"),
        h.connect("session"),
        h.connect("other session"),
      ]);
      const mine = { instanceId, windowId: "window-one-0123456789" };
      const other = { instanceId, windowId: "window-two-0123456789" };
      const start = { exclusive: true, callbackMode: "client" } as const;
      const seenBy = (
        client: typeof first,
        input: { instanceId: ProviderInstanceId; windowId?: string },
      ) =>
        client[WS_METHODS.providerAuthSubscribe](input).pipe(
          Stream.filter(({ phase }) => phase === "waiting"),
          Stream.runHead,
          Effect.map(Option.getOrThrow),
        );
      const { flowId } = yield* first[WS_METHODS.providerAuthStart]({ ...mine, ...start });
      yield* h.waitFor(instanceId, "waiting");

      // The other window, one that sends no id, and another session see that it runs, no more.
      for (const [client, input] of [
        [second, other],
        [second, { instanceId }],
        [stranger, mine],
      ] as const) {
        const state = yield* seenBy(client, input);
        assert.isNull(state.flowId);
        assert.isNull(state.authorizationUrl);
        assert.isNull(state.interaction);
        const attempts = [
          client[WS_METHODS.providerAuthStart]({ ...input, ...start }),
          client[WS_METHODS.providerAuthRestart]({ ...input, callbackMode: "client" }),
          client[WS_METHODS.providerAuthCancel]({ ...input, flowId: flowId! }),
        ];
        for (const attempt of attempts)
          assert.strictEqual((yield* Effect.exit(attempt))._tag, "Failure");
      }
      const paste = { instanceId, flowId: flowId!, callbackUrl: "good-code" };
      assert.strictEqual(
        (yield* Effect.exit(stranger[WS_METHODS.providerAuthComplete](paste)))._tag,
        "Failure",
      );

      // The first window reloads: a new connection with the id it kept.
      const reloaded = yield* h.connect("session");
      const again = yield* seenBy(reloaded, mine);
      assert.strictEqual(again.flowId, flowId);
      assert.strictEqual(again.interaction?.type, "browser");
      assert.strictEqual(
        (yield* reloaded[WS_METHODS.providerAuthStart]({ ...mine, ...start })).flowId,
        flowId,
      );
      // The page a provider returns to can open in a window of its own; the id proves the flow.
      yield* returned[WS_METHODS.providerAuthComplete](paste);
      yield* h.waitFor(instanceId, "succeeded");
      assert.isTrue(yield* h.fileSystem.exists(file));
    }).pipe(Effect.scoped, Effect.provide(layerNode)),
  );

  it.live("confirms only the sign-in that is complete now", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness();
      const { instanceId, file } = yield* h.addAccount(CODEX);
      const input = { instanceId, exclusive: true, callbackMode: "client" } as const;
      const { flowId: first } = yield* h.service.start(input, owner);
      yield* h.waitFor(instanceId, "succeeded");
      const outcome = (confirm: ReturnType<typeof h.confirm>) =>
        Effect.flip(confirm).pipe(Effect.map((error) => error.operation));
      const email = "a@example.com";

      // One window restarts while the other confirms what it still shows.
      const [restarted, late] = yield* Effect.all(
        [
          h.service.restart({ instanceId, callbackMode: "client" }, owner),
          outcome(h.confirm(instanceId, { flowId: first, email })),
        ],
        { concurrency: "unbounded" },
      );
      assert.strictEqual(late, "confirmChanged");
      yield* h.waitFor(instanceId, "succeeded");
      assert.notStrictEqual(restarted.flowId, first);
      for (const seen of [{ flowId: first }, { flowId: null }, { email: "b@example.com" }]) {
        assert.strictEqual(yield* outcome(h.confirm(instanceId, seen)), "confirmChanged");
      }
      assert.strictEqual(yield* h.setupOf(instanceId), "open");

      // The other way round: the account is finished, so the restart must not sign it out.
      const login = yield* h.fileSystem.readFileString(file);
      const [, refused] = yield* Effect.all(
        [
          h.service.confirm({
            instanceId,
            flowId: restarted.flowId,
            email,
            displayName: "Work",
          }),
          refusal(h.service.restart({ instanceId }, owner)),
        ],
        { concurrency: "unbounded" },
      );
      assert.include(refused, "already set up");
      assert.strictEqual(yield* h.fileSystem.readFileString(file), login);
      assert.include(accountOrder(yield* h.settings.getSettings, CODEX), instanceId);
      assert.deepStrictEqual(yield* h.confirm(instanceId), { displayName: "Work" });

      // After a server restart, the provider itself says whether someone is signed in.
      const second = yield* h.addAccount(CODEX);
      assert.strictEqual(yield* outcome(h.confirm(second.instanceId)), "confirmChanged");
      yield* h.service.start({ ...input, instanceId: second.instanceId }, owner);
      yield* h.waitFor(second.instanceId, "succeeded");
      yield* h.forgetSignIns;
      yield* h.confirm(second.instanceId, { flowId: null, email });
      assert.strictEqual(yield* h.setupOf(second.instanceId), "done");
      yield* h.settings.updateProviderInstance({
        operation: "remove",
        instanceId: second.instanceId,
      });
      assert.strictEqual(yield* outcome(h.confirm(second.instanceId)), "confirmRemoved");
    }).pipe(Effect.scoped, Effect.provide(layerNode)),
  );

  it.live("signs nobody out when a restart is refused", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness();
      const before = yield* h.snapshotFirst;
      const { homePath, instanceId, file } = yield* h.addAccount(CLAUDE);
      yield* h.signInToClaude(instanceId);
      yield* h.waitFor(instanceId, "succeeded");
      const login = yield* h.fileSystem.readFileString(file);
      const sharing = ProviderInstanceId.make("sharing");
      yield* h.add(sharing, { driver: CLAUDE, enabled: false, config: { homePath } });
      assert.include(yield* refusal(h.service.restart({ instanceId }, owner)), "same folder as");
      assert.strictEqual(yield* h.fileSystem.readFileString(file), login);

      const moved = ProviderInstanceId.make("moved");
      yield* h.add(moved, {
        driver: CLAUDE,
        accountSetup: "open",
        config: { homePath: "~/.claude" },
      });
      assert.include(
        yield* refusal(h.service.restart({ instanceId: moved }, owner)),
        "same folder as",
      );
      for (const finished of [sharing, firstClaude]) {
        assert.include(
          yield* refusal(h.service.restart({ instanceId: finished }, owner)),
          "already set up",
        );
      }
      assert.deepStrictEqual(yield* h.snapshotFirst, before);
    }).pipe(Effect.scoped, Effect.provide(layerNode)),
  );

  it.live(
    "still renews a sign-in that accounts share on purpose, a finished account's and the first's",
    () =>
      Effect.gen(function* () {
        const h = yield* makeHarness();
        const preset = ProviderInstanceId.make("preset");
        yield* h.add(preset, { driver: CLAUDE, config: { homePath: "~/.claude" } });
        const { instanceId: finished } = yield* h.addAccount(CLAUDE);
        yield* h.signInToClaude(finished);
        yield* h.waitFor(finished, "succeeded");
        yield* h.confirm(finished);
        yield* h.apply;
        for (const [instanceId, exclusive] of [
          [preset, false],
          [firstClaude, false],
          [finished, true],
        ] as const) {
          const { flowId } = yield* h.service.start({ instanceId, exclusive }, owner);
          yield* h.service.cancel({ instanceId, flowId: flowId! }, owner);
        }
      }).pipe(Effect.scoped, Effect.provide(layerNode)),
  );

  it.live("lets a cancelled and a failed sign-in start again in the same folder", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness();
      const { instanceId, file } = yield* h.addAccount(CLAUDE);

      yield* h.service.start({ instanceId, exclusive: true }, owner);
      const { flowId } = yield* h.waitFor(instanceId, "waiting");
      yield* h.service.cancel({ instanceId, flowId: flowId! }, owner);
      assert.isFalse(yield* h.fileSystem.exists(file));

      yield* h.service.restart({ instanceId, callbackMode: "client" }, owner);
      yield* h.paste(instanceId, "bad-code");
      yield* h.waitFor(instanceId, "failed");
      yield* h.service.restart({ instanceId, callbackMode: "client" }, owner);
      yield* h.paste(instanceId, "good-code");
      yield* h.waitFor(instanceId, "succeeded");

      yield* h.settings.updateProviderInstance({ operation: "remove", instanceId });
      yield* h.apply;
      assert.isTrue(yield* h.fileSystem.exists(file));
    }).pipe(Effect.scoped, Effect.provide(layerNode)),
  );

  it.live("waits for an account that was saved a moment ago", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness();
      const { homePath, instanceId } = yield* h.service.createAccountFolder({ driver: CLAUDE });
      yield* h.save(instanceId, { driver: CLAUDE, config: { homePath } });
      const [started] = yield* Effect.all(
        [
          h.service.start({ instanceId, exclusive: true }, owner),
          Effect.yieldNow.pipe(Effect.andThen(h.apply)),
        ],
        { concurrency: "unbounded" },
      );
      assert.strictEqual(started.phase, "starting");
    }).pipe(Effect.scoped, Effect.provide(layerNode)),
  );

  it.effect("matches a folder through links, missing parents and Windows letter case", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fileSystem.makeTempDirectoryScoped({ prefix: "concordia-same-folder-" });
      const real = path.join(root, "Real");
      yield* fileSystem.makeDirectory(real);
      yield* fileSystem.makeDirectory(path.join(root, "Other"));
      yield* fileSystem.symlink(real, path.join(root, "link"));

      assert.isTrue(yield* isSameFolder(real, `${root}/x/../Real/`));
      assert.isTrue(yield* isSameFolder(real, path.join(root, "link")));
      assert.isTrue(
        yield* isSameFolder(path.join(real, "later"), path.join(root, "link", "later")),
      );
      assert.isFalse(yield* isSameFolder(real, path.join(root, "Other")));

      const onWindows = Effect.provideService(HostProcess.Platform, "win32");
      const missing = path.join(real, ".claude");
      assert.isTrue(yield* isSameFolder(missing, path.join(real, ".CLAUDE")).pipe(onWindows));
      assert.isFalse(yield* isSameFolder(real, path.join(root, "Other")).pipe(onWindows));
      const onLinux = Effect.provideService(HostProcess.Platform, "linux");
      if (HostProcess.Platform.defaultValue() === "linux")
        assert.isFalse(yield* isSameFolder(missing, path.join(real, ".CLAUDE")).pipe(onLinux));
    }).pipe(Effect.scoped, Effect.provide(layerNode)),
  );

  it.effect("isolates an account by exact names and absolute folders", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const isolated = yield* isolatedAccountEnvironment({
        driver: CLAUDE,
        accountSetup: "done",
        environment: [{ name: "anthropic_api_key", value: "another variable", sensitive: false }],
        config: { homePath: "relative" },
      }).pipe(Effect.provideService(HostProcess.Platform, "linux"));
      const values = new Map(isolated.map(({ name, value }) => [name, value]));
      assert.isTrue(values.has("ANTHROPIC_API_KEY"));
      assert.strictEqual(values.get("ANTHROPIC_CONFIG_DIR"), path.resolve("relative", "anthropic"));
    }).pipe(Effect.provide(layerNode)),
  );

  it.effect("counts the first accounts before anyone configures them", () =>
    Effect.gen(function* () {
      const accounts = new Map(folderAccounts({ providerInstances: {} }));
      assert.deepStrictEqual([...accounts.keys()], [firstClaude, firstCodex]);
      const environment = { CLAUDE_CONFIG_DIR: "/host/claude", CODEX_HOME: "/host/codex" };
      const folder = (instance: ProviderInstanceConfig) =>
        resolveAccountFolder(instance, environment);
      assert.strictEqual(yield* folder({ driver: CLAUDE }), "/host/claude");
      assert.strictEqual(yield* folder({ driver: CODEX }), "/host/codex");
      // Concordia keeps a managed Codex sign-in itself, so it owns no CLI folder.
      assert.isUndefined(yield* folder({ driver: CODEX, config: { setupMode: "managed" } }));
      assert.isTrue(leavesFolderEmpty({ driver: CLAUDE, config: { homePath: "  " } }));
      assert.isFalse(leavesFolderEmpty({ driver: CLAUDE, config: { homePath: "/own" } }));
      // Only the provider reads a secret, so the folder it names is on purpose, not empty.
      const reference = { provider: SecretProviderId.make("personal"), reference: "op://a/b" };
      assert.isFalse(
        leavesFolderEmpty({
          driver: CLAUDE,
          environment: [{ name: "CLAUDE_CONFIG_DIR", value: reference, sensitive: true }],
        }),
      );
    }).pipe(Effect.provide(layerNode)),
  );
});
