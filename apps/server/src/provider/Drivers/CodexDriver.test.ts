import * as CodexInstallation from "../CodexInstallation.ts";
import * as CodexManagedTokenBroker from "../CodexManagedTokenBroker.ts";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  ProviderInstanceId,
  ProviderSessionId,
  ThreadId,
} from "@concordia/contracts";
import * as HostProcess from "@concordia/shared/HostProcess";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Deferred from "effect/Deferred";
import type * as Duration from "effect/Duration";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as BackgroundPolicy from "../../background/BackgroundPolicy.ts";
import * as HostPowerMonitor from "../../background/HostPowerMonitor.ts";
import * as ServerConfig from "../../config.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as ResetCreditCoordinator from "../resetCreditCoordinator.ts";
import * as ProviderLatestVersions from "@concordia/provider-core/server/ProviderLatestVersions";
import * as McpProviderSessions from "@concordia/provider-core/server/McpProviderSessions";
import * as ProviderEventLoggers from "@concordia/provider-core/server/ProviderEventLoggers";
import * as ModelManifest from "../ModelManifest.ts";
import {
  createProviderVersionAdvisory,
  resolveLatestProviderVersion,
} from "@concordia/provider-core/server/maintenanceResolver";
import { codexAppServerArgs } from "../codexLaunchArgs.ts";
import { CodexDriver, CodexHomeParentWatcher } from "./CodexDriver.ts";
import * as CodexAdapterSupport from "../../orchestration-v2/Adapters/CodexAdapterSupport.ts";
import * as IdAllocator from "@concordia/provider-core/server/IdAllocator";
import * as ProviderAdapter from "@concordia/provider-core/server/ProviderAdapter";
import * as PortScanner from "../../preview/PortScanner.ts";
import * as ProviderCredentialStore from "../ProviderCredentialStore.ts";
import * as ProviderHostLive from "../ProviderHostLive.ts";
import * as ProviderHost from "@concordia/provider-core/server/ProviderHost";

const layerDeps = ServerConfig.layerTest(process.cwd(), {
  prefix: "concordia-codex-driver-maintenance-",
}).pipe(
  Layer.provideMerge(IdAllocator.layer),
  Layer.provideMerge(McpProviderSessions.layer),
  Layer.provideMerge(PortScanner.layerTest),
  Layer.provideMerge(
    Layer.succeed(
      CodexAdapterSupport.CodexAppServerClientFactory,
      CodexAdapterSupport.CodexAppServerClientFactory.of({
        open: () => Effect.die("Maintenance resolution must not open a Codex session"),
      }),
    ),
  ),
  Layer.provideMerge(
    Layer.succeed(
      CodexManagedTokenBroker.CodexManagedTokenBroker,
      CodexManagedTokenBroker.CodexManagedTokenBroker.of({
        endpoint: Effect.succeed("unused-private-pipe"),
        awaitIdle: Effect.void,
      }),
    ),
  ),
  Layer.provideMerge(
    Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
      getEnvironmentId: Effect.succeed(EnvironmentId.make("00000000-0000-4000-8000-000000000001")),
    }),
  ),
  Layer.provideMerge(
    BackgroundPolicy.layer.pipe(
      Layer.provide(Layer.effect(HostPowerMonitor.HostPowerMonitor, HostPowerMonitor.make())),
    ),
  ),
  Layer.provideMerge(ServerSettings.layerTest()),
  Layer.provideMerge(ModelManifest.layerTest),
  Layer.provideMerge(ResetCreditCoordinator.layerTest),
  Layer.provideMerge(
    Layer.succeed(
      ProviderEventLoggers.ProviderEventLoggers,
      ProviderEventLoggers.NoOpProviderEventLoggers,
    ),
  ),
  Layer.provideMerge(ProviderLatestVersions.layer),
  Layer.provideMerge(
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make(() => Effect.die("Disabled Codex must not make an HTTP request")),
    ),
  ),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);
const layerTest = ProviderHostLive.layer.pipe(
  Layer.provideMerge(
    CodexInstallation.CodexInstallation.layer.pipe(
      Layer.provide(Layer.succeed(HostProcess.Environment, {})),
    ),
  ),
  Layer.provideMerge(ServerSecretStore.layer),
  Layer.provideMerge(layerDeps),
);

// The `#!/bin/sh` stub below cannot be resolved as an executable on Windows.
const windowsHost = HostProcess.Platform.defaultValue() === "win32";
const pathDelimiter = windowsHost ? ";" : ":";

const noSpawn = ChildProcessSpawner.make(() =>
  Effect.die("Disabled Codex must not spawn a process"),
);
const encodeCredentials = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

// An adjust waits for the work its timers wake, so an event sent from a timer reaches the
// debounce within the same adjust, however many fibers the watch pipeline hands it through.
const fromTimer = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.delay("1 millis"), Effect.forkChild);

const silentParentWatcher = (_path: string, ready: Deferred.Deferred<void>) =>
  Stream.unwrap(Deferred.succeed(ready, undefined).pipe(Effect.as(Stream.never)));

it.layer(layerTest)("CodexDriver", (it) => {
  const checkManagedAccount = (replacementTiming: "unchanged" | "during-probe") =>
    Effect.gen(function* () {
      const instanceId = ProviderInstanceId.make("restored-managed-account");
      const catalogTokens: Array<string | undefined> = [];
      const probeEntered = yield* Deferred.make<void>();
      const resumeProbe = yield* Deferred.make<void>();
      yield* Effect.gen(function* () {
        const store = yield* ProviderCredentialStore.make("codex-chatgpt", instanceId);
        const json = yield* encodeCredentials({
          clientId: "oaiapp_test",
          accessToken: "dummy-owned-access",
          refreshToken: "dummy-refresh",
          expiresAt: Number.MAX_SAFE_INTEGER,
          earliestRefreshAt: null,
          scopes: ["chatgpt.tokens.use.direct"],
          subject: "test-user",
          email: "account@example.test",
        });
        yield* store.set(new TextEncoder().encode(json));
        const replacement = yield* encodeCredentials({
          clientId: "oaiapp_replacement",
          subject: "replacement-user",
          email: "replacement@example.test",
          accessToken: "replacement-access",
          refreshToken: "replacement-refresh",
          expiresAt: Number.MAX_SAFE_INTEGER,
          earliestRefreshAt: null,
          scopes: ["chatgpt.tokens.use.direct"],
        });
        const replaceAccount = store.set(new TextEncoder().encode(replacement)).pipe(Effect.orDie);
        const executable = {
          executablePath: "/user/bin/codex",
          managedVersionDirectory: null,
          source: "local" as const,
          version: "0.156.1",
        };
        const path = yield* Path.Path;
        const installation = yield* CodexInstallation.CodexInstallation;
        const serverConfig = yield* ServerConfig.ServerConfig;
        const sharedHome = path.join(serverConfig.stateDir, "shared-codex-home");
        const launches: Array<
          Parameters<CodexAdapterSupport.CodexAppServerClientFactoryShape["open"]>[0]
        > = [];

        let interruptedChecks = 0;
        let failAcquire = false;
        const startupChecksInterrupted = yield* Deferred.make<void>();
        // Interrupt the initial probe and both startup auth emissions (initial idle + methods load).
        const expectedStartupChecks = 3;
        const acquire = () =>
          Effect.suspend(() => {
            if (failAcquire)
              return Effect.fail(
                new CodexInstallation.CodexInstallationError({
                  operation: "acquire",
                  detail: "The fixture runtime is unavailable",
                }),
              );
            if (interruptedChecks === expectedStartupChecks) return Effect.succeed(executable);
            interruptedChecks += 1;
            return (
              interruptedChecks === expectedStartupChecks
                ? Deferred.succeed(startupChecksInterrupted, undefined)
                : Effect.void
            ).pipe(Effect.andThen(Effect.interrupt));
          });
        const instance = yield* CodexDriver.create({
          instanceId,
          displayName: "Restored account",
          enabled: true,
          environment: [{ name: "OPENAI_API_KEY", value: "ambient-key", sensitive: true }],
          config: { ...CodexDriver.defaultConfig(), setupMode: "managed", homePath: sharedHome },
        }).pipe(
          Effect.provideService(
            CodexAdapterSupport.CodexAppServerClientFactory,
            CodexAdapterSupport.CodexAppServerClientFactory.of({
              open: (launch) =>
                Effect.sync(() => launches.push(launch)).pipe(
                  Effect.andThen(Effect.die("The fixture stops after recording the launch")),
                ),
            }),
          ),
          Effect.provideService(
            CodexInstallation.CodexInstallation,
            CodexInstallation.CodexInstallation.of({
              ...installation,
              managedDirectory: "unused-managed-installation",
              resolve: () => Effect.succeed(executable),
              acquire,
            }),
          ),
          Effect.provideService(
            ChildProcessSpawner.ChildProcessSpawner,
            ChildProcessSpawner.make(() =>
              Effect.gen(function* () {
                if (replacementTiming === "during-probe") {
                  yield* Deferred.succeed(probeEntered, undefined);
                  yield* Deferred.await(resumeProbe);
                }
                return yield* PlatformError.badArgument({
                  module: "ChildProcessSpawner",
                  method: "spawn",
                  description: "The fixture app-server is unavailable",
                });
              }),
            ),
          ),
        );
        const observedAccount = yield* Deferred.make<void>();
        const disconnected = yield* instance.snapshot.streamChanges.pipe(
          Stream.tap((provider) =>
            provider.auth.status === "authenticated"
              ? Deferred.succeed(observedAccount, undefined).pipe(Effect.asVoid)
              : Effect.void,
          ),
          Stream.filter((provider) => provider.auth.status === "unauthenticated"),
          Stream.runHead,
          Effect.forkScoped,
        );
        yield* Deferred.await(startupChecksInterrupted);
        const refresh = yield* instance.snapshot.refresh.pipe(Effect.forkChild);
        if (replacementTiming === "during-probe") {
          yield* Deferred.await(probeEntered);
          yield* replaceAccount;
          yield* Deferred.succeed(resumeProbe, undefined);
        }
        const restored = yield* Fiber.join(refresh);
        if (replacementTiming === "during-probe") {
          expect(catalogTokens).toEqual([]);
          expect(restored.models).toEqual([]);
          expect(restored.auth.email).toBe("replacement@example.test");
          expect(restored.auth.profileId).toBe("oaiapp_replacement");
          return;
        }
        expect(catalogTokens).toEqual(["Bearer dummy-owned-access"]);
        expect(restored.auth.email).toBe("account@example.test");
        expect(restored.runtimePaths?.homePath).toBe(sharedHome);
        expect(restored.runtimePaths?.shadowHomePath).toContain(
          path.join("providers", "codex", instanceId, "shadow"),
        );
        const scan = yield* instance.snapshotForCwd!(serverConfig.stateDir).pipe(Effect.exit);
        expect(Exit.isFailure(scan)).toBe(true);
        failAcquire = true;
        const runtimeScan = yield* instance.snapshotForCwd!(serverConfig.stateDir).pipe(
          Effect.exit,
        );
        failAcquire = false;
        expect(Exit.isFailure(runtimeScan)).toBe(true);
        yield* Deferred.await(observedAccount);

        const threadId = ThreadId.make("managed-account-thread");
        yield* instance.orchestrationAdapter
          .openSession({
            threadId,
            providerSessionId: ProviderSessionId.make("managed-account-session"),
            modelSelection: { instanceId, model: "gpt-5.4" },
            runtimePolicy: ProviderAdapter.ProviderAdapterRuntimePolicy.make({
              runtimeMode: "full-access",
              interactionMode: "default",
              cwd: serverConfig.stateDir,
            }),
          })
          .pipe(Effect.scoped, Effect.exit);
        expect(launches).toHaveLength(1);
        const launch = launches[0]!;
        expect(launch.settings.binaryPath).toBe(executable.executablePath);
        expect(launch.settings.launchArgs).toContain("openai_token_sharing");
        expect(launch.environment.ACCESS_TOKEN).toBeUndefined();
        expect(launch.settings.launchArgs).toContain("__managed-chatgpt-token");
        expect(launch.settings.launchArgs).not.toContain("dummy-owned-access");
        expect(launch.environment.OPENAI_API_KEY).toBeUndefined();
        expect(launch.environment.CODEX_HOME).toBe(launch.settings.homePath);
        const before = yield* instance.auth!.subscribe("test-owner").pipe(Stream.runHead);
        expect(Option.getOrThrow(before).phase).toBe("idle");
        yield* instance.auth!.logout(Effect.void);
        const after = Option.getOrThrow(yield* Fiber.join(disconnected));
        expect(after.auth.status).toBe("unauthenticated");
        expect(after.auth.email).toBeUndefined();
        expect(after.installed).toBe(true);
        expect(after.models).toEqual([]);
        expect(Option.isNone(yield* store.get)).toBe(true);
        const signedOutScan = yield* instance.snapshotForCwd!(serverConfig.stateDir);
        expect(signedOutScan.skills).toEqual([]);
      }).pipe(
        Effect.provide(
          ServerSecretStore.layer.pipe(
            Layer.provide(
              ServerConfig.layerTest(process.cwd(), { prefix: "concordia-codex-driver-secrets-" }),
            ),
          ),
        ),
        Effect.provideService(
          HttpClient.HttpClient,
          HttpClient.make((request) =>
            Effect.sync(() => {
              expect([
                "https://auth.openai.com/.well-known/openid-configuration",
                "https://auth.openai.com/revoke",
                "https://api.openai.com/v1/models",
              ]).toContain(request.url);
              if (request.url.endsWith("/models")) {
                catalogTokens.push(request.headers.authorization);
                return HttpClientResponse.fromWeb(request, Response.json({ models: [] }));
              }
              return HttpClientResponse.fromWeb(
                request,
                request.url.endsWith("/revoke")
                  ? new Response(null, { status: 200 })
                  : Response.json({
                      issuer: "https://auth.openai.com",
                      authorization_endpoint: "https://auth.openai.com/api/accounts/authorize",
                      token_endpoint: "https://auth.openai.com/api/accounts/oauth/token",
                      jwks_uri: "https://auth.openai.com/jwks",
                      revocation_endpoint: "https://auth.openai.com/revoke",
                    }),
              );
            }),
          ),
        ),
      );
    }).pipe(Effect.scoped);
  // regression: a sign-in that replaces the account mid-probe must not label the old
  // account's catalog with the new identity.
  it.effect.each(["unchanged", "during-probe"] as const)(
    "managed catalog keeps its account label and token together: %s",
    checkManagedAccount,
  );

  // regression: the sidebar Update button and "Check for updates" read versionAdvisory.
  it.effect("an outdated managed Codex reports the offered release as an update", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const installation = yield* CodexInstallation.CodexInstallation;
      const serverConfig = yield* ServerConfig.ServerConfig;
      const executable = {
        executablePath: "/managed/tools/codex/0.166.0/bin/codex",
        managedVersionDirectory: "/managed/tools/codex/0.166.0",
        source: "managed" as const,
        version: "0.166.0",
      };
      const installState = {
        driver: CodexDriver.driverKind,
        operationId: null,
        phase: "succeeded" as const,
        downloadedBytes: 0,
        totalBytes: null,
        version: "0.177.3",
        installedVersion: "0.166.0",
        executablePath: executable.executablePath,
        source: "managed" as const,
        canRemove: true,
        message: null,
      };
      const instance = yield* CodexDriver.create({
        instanceId: ProviderInstanceId.make("outdated-managed"),
        displayName: "Codex (managed)",
        enabled: true,
        environment: [],
        config: {
          ...CodexDriver.defaultConfig(),
          setupMode: "managed",
          homePath: path.join(serverConfig.stateDir, "outdated-managed-home"),
        },
      }).pipe(
        Effect.provideService(
          CodexInstallation.CodexInstallation,
          CodexInstallation.CodexInstallation.of({
            ...installation,
            managedDirectory: "/managed/tools/codex",
            resolve: () => Effect.succeed(executable),
            acquire: () => Effect.succeed(executable),
            state: Effect.succeed(installState),
            changes: Stream.make(installState),
            checkForUpdate: Effect.void,
          }),
        ),
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, noSpawn),
      );

      const snapshot = yield* instance.snapshot.refresh;
      expect(snapshot.version).toBe("0.166.0");
      expect(snapshot.versionAdvisory).toMatchObject({
        status: "behind_latest",
        currentVersion: "0.166.0",
        latestVersion: "0.177.3",
        canUpdate: true,
        updateCommand: null,
      });
    }).pipe(
      Effect.provide(
        ServerSecretStore.layer.pipe(
          Layer.provide(
            ServerConfig.layerTest(process.cwd(), {
              prefix: "concordia-codex-driver-outdated-secrets-",
            }),
          ),
        ),
      ),
      Effect.scoped,
    ),
  );

  it.effect.skipIf(windowsHost)(
    "runs the standalone updater against the shared home, not the shadow home",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tempDir = yield* fs
          .makeTempDirectoryScoped({ prefix: "concordia-codex-driver-" })
          .pipe(Effect.flatMap((directory) => fs.realPath(directory)));
        const sharedHome = path.join(tempDir, "codex-home");
        const shadowHome = path.join(tempDir, "codex-shadow");
        const binaryPath = path.join(sharedHome, "packages", "standalone", "bin", "codex");
        yield* fs.makeDirectory(path.dirname(binaryPath), { recursive: true });
        yield* fs.writeFileString(binaryPath, "#!/bin/sh\n");
        yield* fs.chmod(binaryPath, 0o755);

        const instance = yield* CodexDriver.create({
          instanceId: ProviderInstanceId.make("codex-shadow"),
          displayName: "Codex test",
          enabled: false,
          environment: [],
          config: {
            ...CodexDriver.defaultConfig(),
            binaryPath,
            homePath: sharedHome,
            shadowHomePath: shadowHome,
          },
        });

        const capabilities = yield* instance.snapshot.resolveMaintenance();
        expect(capabilities.update).toMatchObject({
          executable: binaryPath,
          args: ["update"],
          lockKey: "codex-native",
          env: { CODEX_HOME: sharedHome },
        });
      }).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, noSpawn)),
  );

  it.effect("points a shadow home's bundled marketplace at the shadow CODEX_HOME", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const tempDir = yield* fs.makeTempDirectoryScoped({ prefix: "concordia-codex-driver-" });
      const sharedHome = path.join(tempDir, "codex home");
      const shadowHome = path.join(tempDir, "codex shadow");
      const launches: Array<
        Parameters<CodexAdapterSupport.CodexAppServerClientFactoryShape["open"]>[0]
      > = [];
      const instance = yield* CodexDriver.create({
        instanceId: ProviderInstanceId.make("codex-shadow"),
        displayName: "Codex test",
        enabled: false,
        environment: [],
        config: {
          ...CodexDriver.defaultConfig(),
          homePath: sharedHome,
          shadowHomePath: shadowHome,
          launchArgs: "-c model_auto_compact_token_limit=250000",
        },
      }).pipe(
        Effect.provideService(
          CodexAdapterSupport.CodexAppServerClientFactory,
          CodexAdapterSupport.CodexAppServerClientFactory.of({
            open: (launch) =>
              Effect.sync(() => launches.push(launch)).pipe(
                Effect.andThen(Effect.die("The fixture stops after recording the launch")),
              ),
          }),
        ),
      );

      yield* instance.orchestrationAdapter
        .openSession({
          threadId: ThreadId.make("shadow-home-thread"),
          providerSessionId: ProviderSessionId.make("shadow-home-session"),
          modelSelection: { instanceId: instance.instanceId, model: "gpt-5.4" },
          runtimePolicy: ProviderAdapter.ProviderAdapterRuntimePolicy.make({
            runtimeMode: "full-access",
            interactionMode: "default",
            cwd: tempDir,
          }),
        })
        .pipe(Effect.scoped, Effect.exit);

      expect(launches).toHaveLength(1);
      const settings = launches[0]!.settings;
      expect(settings.homePath).toBe(shadowHome);
      const bundledSource = path.join(shadowHome, ".tmp", "bundled-marketplaces", "openai-bundled");
      expect(codexAppServerArgs(settings.launchArgs)).toEqual([
        "app-server",
        "-c",
        "thread_unload_delay_secs=0",
        "-c",
        `marketplaces.openai-bundled.source=${JSON.stringify(bundledSource)}`,
        "-c",
        "model_auto_compact_token_limit=250000",
      ]);
    }).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, noSpawn), Effect.scoped),
  );

  it.effect("uses each instance's environment CODEX_HOME for continuation", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const tempDir = yield* fs.makeTempDirectoryScoped({ prefix: "concordia-codex-driver-" });
      for (const [index, account] of ["work", "personal", "work "].entries()) {
        const codexHome = path.join(tempDir, account);
        const instance = yield* CodexDriver.create({
          instanceId: ProviderInstanceId.make(`account-${index}`),
          displayName: account,
          enabled: false,
          environment: [{ name: "CODEX_HOME", value: codexHome, sensitive: false }],
          config: CodexDriver.defaultConfig(),
        });
        expect(instance.continuationIdentity.continuationKey).toBe(`codex:home:${codexHome}`);
      }
    }).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, noSpawn)),
  );

  for (const fixture of [
    {
      name: "leaves mise npm-backend installations manual-only",
      installSegments: ["mise", "installs", "npm-openai-codex", "0.110.0"],
      npmOwned: false,
    },
    {
      name: "keeps npm updates for globals in a mise Node installation",
      installSegments: ["mise", "installs", "node", "24.0.0"],
      npmOwned: true,
    },
    {
      name: "keeps npm updates for ordinary global installations",
      installSegments: ["npm-global"],
      npmOwned: true,
    },
  ] as const) {
    it.effect.skipIf(windowsHost)(fixture.name, () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tempDir = yield* fs
          .makeTempDirectoryScoped({ prefix: "concordia-codex-installer-" })
          .pipe(Effect.flatMap((directory) => fs.realPath(directory)));
        const installPath = path.join(tempDir, ...fixture.installSegments);
        const realBinaryPath = path.join(
          installPath,
          "lib",
          "node_modules",
          "@openai",
          "codex",
          "bin",
          "codex.js",
        );
        const binaryPath = path.join(tempDir, "bin", "codex");
        yield* fs.makeDirectory(path.dirname(realBinaryPath), { recursive: true });
        yield* fs.makeDirectory(path.dirname(binaryPath), { recursive: true });
        yield* fs.writeFileString(realBinaryPath, "#!/bin/sh\n");
        yield* fs.chmod(realBinaryPath, 0o755);
        yield* fs.symlink(realBinaryPath, binaryPath);

        const instance = yield* CodexDriver.create({
          instanceId: ProviderInstanceId.make("codex-installer"),
          displayName: "Codex installer test",
          enabled: false,
          environment: [],
          config: {
            ...CodexDriver.defaultConfig(),
            binaryPath,
            homePath: path.join(tempDir, "codex-home"),
          },
        });

        const update = (yield* instance.snapshot.resolveMaintenance()).update;
        if (fixture.npmOwned) {
          expect(update).toMatchObject({
            executable: "npm",
            args: [
              "install",
              "-g",
              "--prefix",
              installPath,
              "--allow-scripts=@openai/codex",
              "@openai/codex@latest",
            ],
          });
        } else {
          expect(update).toBeNull();
        }
      }).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, noSpawn)),
    );
  }

  it.effect.skipIf(windowsHost)("does not mistake Homebrew mise for Codex's installer", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const tempDir = yield* fs
        .makeTempDirectoryScoped({ prefix: "concordia-codex-mise-shim-" })
        .pipe(Effect.flatMap((directory) => fs.realPath(directory)));
      const brewPrefix = path.join(tempDir, "homebrew");
      const brewPath = path.join(brewPrefix, "bin", "brew");
      const misePath = path.join(brewPrefix, "Cellar", "mise", "2026.9.1", "bin", "mise");
      const shimDir = path.join(tempDir, "mise", "shims");
      const npmPrefix = path.join(tempDir, "mise", "installs", "node", "24.13.0");
      const npmBin = path.join(npmPrefix, "bin");
      const npmPath = path.join(npmBin, "npm");
      const npmEntry = path.join(
        npmPrefix,
        "lib",
        "node_modules",
        "@openai",
        "codex",
        "bin",
        "codex.js",
      );
      for (const file of [brewPath, misePath, npmPath, npmEntry]) {
        yield* fs.makeDirectory(path.dirname(file), { recursive: true });
        yield* fs.writeFileString(file, "#!/bin/sh\n");
        yield* fs.chmod(file, 0o755);
      }
      yield* fs.makeDirectory(shimDir, { recursive: true });
      yield* fs.makeDirectory(npmBin, { recursive: true });
      yield* fs.symlink(misePath, path.join(shimDir, "codex"));
      yield* fs.symlink(npmEntry, path.join(npmBin, "codex"));
      const lookupPath = [shimDir, npmBin, path.dirname(brewPath)].join(pathDelimiter);
      const probes: Array<ReadonlyArray<string>> = [];
      const metadataSpawner = ChildProcessSpawner.make((command) => {
        if (!ChildProcess.isStandardCommand(command) || command.command !== brewPath) {
          return Effect.die("Provider resolution must not execute a provider or updater");
        }
        probes.push(command.args.map(String));
        const stdout =
          command.args[0] === "--prefix"
            ? brewPrefix
            : JSON.stringify({ formulae: [{ versions: { stable: "2026.9.1" } }] });
        return Effect.succeed(
          ChildProcessSpawner.makeHandle({
            pid: ChildProcessSpawner.ProcessId(1),
            exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(0)),
            exitStatus: Effect.succeed({ _tag: "Exited", code: ChildProcessSpawner.ExitCode(0) }),
            isRunning: Effect.succeed(false),
            kill: () => Effect.void,
            unref: Effect.succeed(Effect.void),
            stdin: Sink.drain,
            stdout: Stream.encodeText(Stream.make(stdout)),
            stderr: Stream.empty,
            all: Stream.empty,
            getInputFd: () => Sink.drain,
            getOutputFd: () => Stream.empty,
          }),
        );
      });
      const instance = yield* CodexDriver.create({
        instanceId: ProviderInstanceId.make("codex-mise-shim"),
        displayName: "Codex shim test",
        enabled: false,
        environment: [{ name: "PATH", value: lookupPath, sensitive: false }],
        config: {
          ...CodexDriver.defaultConfig(),
          binaryPath: "codex",
          homePath: path.join(tempDir, "codex-home"),
        },
      }).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, metadataSpawner));
      const capabilities = yield* instance.snapshot
        .resolveMaintenance()
        .pipe(Effect.provideService(HostProcess.Environment, { PATH: "" }));
      const latestVersion = yield* resolveLatestProviderVersion(capabilities).pipe(
        Effect.provideServiceEffect(
          ProviderLatestVersions.ProviderLatestVersions,
          ProviderLatestVersions.make([["@openai/codex", "0.153.4"]]),
        ),
      );
      expect(probes).toEqual([]);
      expect(latestVersion).toBe("0.153.4");
      expect(
        createProviderVersionAdvisory({
          driver: CodexDriver.driverKind,
          currentVersion: "0.153.4",
          latestVersion,
          maintenanceCapabilities: capabilities,
        }),
      ).toMatchObject({
        status: "current",
        currentVersion: "0.153.4",
        latestVersion: "0.153.4",
        canUpdate: false,
      });
      expect(capabilities.update).toBeNull();
    }),
  );

  it.effect("ends idle retention and probes again when auth.json in the Codex home changes", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const codexHome = yield* fs.makeTempDirectoryScoped({
        prefix: "concordia-codex-auth-watch-",
      });
      const watchedPath = yield* Deferred.make<string>();
      const homeEvents = yield* Queue.unbounded<FileSystem.WatchEvent>();
      const probes = yield* Queue.unbounded<void>();
      const instance = yield* CodexDriver.create({
        instanceId: ProviderInstanceId.make("codex-auth-watch"),
        displayName: "Codex auth watch",
        enabled: true,
        environment: [],
        config: { ...CodexDriver.defaultConfig(), homePath: codexHome },
      }).pipe(
        // OS watchers can miss events written right after they start, so the test supplies them.
        Effect.provideService(FileSystem.FileSystem, {
          ...fs,
          watch: (path) =>
            Stream.unwrap(
              Deferred.succeed(watchedPath, path).pipe(Effect.as(Stream.fromQueue(homeEvents))),
            ),
        }),
        Effect.provideService(
          ChildProcessSpawner.ChildProcessSpawner,
          ChildProcessSpawner.make((command) =>
            (ChildProcess.isStandardCommand(command) && command.args.includes("app-server")
              ? Queue.offer(probes, undefined)
              : Effect.void
            ).pipe(
              Effect.andThen(
                PlatformError.badArgument({
                  module: "ChildProcessSpawner",
                  method: "spawn",
                  description: "The fixture has no Codex executable",
                }),
              ),
            ),
          ),
        ),
      );
      expect(yield* Deferred.await(watchedPath)).toBe(codexHome);
      yield* Queue.take(probes);
      const policy = instance.orchestrationAdapter.viewedIdlePolicy!();
      const invalidated = yield* Effect.forkScoped(policy.invalidated);

      yield* fromTimer(Queue.offer(homeEvents, { _tag: "Update", path: "auth.json" }));
      yield* TestClock.adjust("251 millis");

      yield* Queue.take(probes);
      expect(invalidated.pollUnsafe()).toEqual(Exit.void);
    }),
  );

  it.effect("does not rewatch the Codex home when files inside it change", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const parent = yield* fs.makeTempDirectoryScoped({ prefix: "concordia-codex-home-change-" });
      const codexHome = path.join(parent, "home");
      yield* fs.makeDirectory(codexHome, { mode: 0o700 });
      let homeWatches = 0;
      const firstWatch = yield* Deferred.make<void>();
      const probes = yield* Queue.unbounded<void>();
      yield* CodexDriver.create({
        instanceId: ProviderInstanceId.make("codex-home-change"),
        displayName: "Codex home change",
        enabled: true,
        environment: [],
        config: { ...CodexDriver.defaultConfig(), homePath: codexHome },
      }).pipe(
        Effect.provideService(FileSystem.FileSystem, {
          ...fs,
          watch: (_path, options) =>
            Stream.unwrap(
              Effect.sync(() => {
                homeWatches += 1;
                options?.onReady?.();
                return Stream.never;
              }).pipe(Effect.tap(() => Deferred.succeed(firstWatch, undefined))),
            ),
        }),
        Effect.provideService(
          ChildProcessSpawner.ChildProcessSpawner,
          ChildProcessSpawner.make((command) =>
            (ChildProcess.isStandardCommand(command) && command.args.includes("app-server")
              ? Queue.offer(probes, undefined)
              : Effect.void
            ).pipe(
              Effect.andThen(
                PlatformError.badArgument({
                  module: "ChildProcessSpawner",
                  method: "spawn",
                  description: "The fixture has no Codex executable",
                }),
              ),
            ),
          ),
        ),
      );
      yield* Queue.take(probes);
      yield* Deferred.await(firstWatch);
      expect(homeWatches).toBe(1);

      // Writing inside the home or changing its metadata without replacing the directory
      // must not trigger a parent-watch replacement rebuild.
      yield* fs.writeFileString(path.join(codexHome, "note.txt"), "hello");
      if (!windowsHost) {
        yield* fs.chmod(codexHome, 0o700);
      }
      yield* TestClock.adjust("2 seconds");

      // A rewatch rechecks sign-in status, which starts another Codex app-server.
      expect(homeWatches).toBe(1);
    }),
  );

  it.effect("probes again once a missing Codex home is created and watched", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const parent = yield* fs.makeTempDirectoryScoped({ prefix: "concordia-codex-missing-home-" });
      const codexHome = path.join(parent, "fresh");
      const homeChecks = yield* Queue.unbounded<boolean>();
      const watchedPath = yield* Deferred.make<string>();
      const watchRegistered = yield* Deferred.make<void>();
      let registered = false;
      const probes = yield* Queue.unbounded<boolean>();
      yield* CodexDriver.create({
        instanceId: ProviderInstanceId.make("codex-missing-home"),
        displayName: "Codex missing home",
        enabled: true,
        environment: [],
        config: { ...CodexDriver.defaultConfig(), homePath: codexHome },
      }).pipe(
        Effect.provideService(CodexHomeParentWatcher, silentParentWatcher),
        Effect.provideService(FileSystem.FileSystem, {
          ...fs,
          exists: (path) =>
            path === codexHome
              ? fs.exists(path).pipe(Effect.tap((exists) => Queue.offer(homeChecks, exists)))
              : fs.exists(path),
          // The test controls when the watch is ready; a login written before then has no event.
          watch: (path, options) =>
            Stream.unwrap(
              fs.exists(path).pipe(
                Effect.flatMap((exists) =>
                  exists
                    ? Deferred.await(watchRegistered).pipe(
                        Effect.andThen(
                          Effect.sync(() => {
                            registered = true;
                            options?.onReady?.();
                          }),
                        ),
                        Effect.forkDetach,
                        Effect.andThen(Deferred.succeed(watchedPath, path)),
                        Effect.as(Stream.never),
                      )
                    : Effect.succeed(
                        Stream.fail(
                          PlatformError.systemError({
                            _tag: "NotFound",
                            module: "FileSystem",
                            method: "watch",
                            pathOrDescriptor: path,
                          }),
                        ),
                      ),
                ),
              ),
            ),
        }),
        Effect.provideService(
          ChildProcessSpawner.ChildProcessSpawner,
          ChildProcessSpawner.make((command) =>
            (ChildProcess.isStandardCommand(command) && command.args.includes("app-server")
              ? Queue.offer(probes, registered)
              : Effect.void
            ).pipe(
              Effect.andThen(
                PlatformError.badArgument({
                  module: "ChildProcessSpawner",
                  method: "spawn",
                  description: "The fixture has no Codex executable",
                }),
              ),
            ),
          ),
        ),
      );
      expect(yield* Queue.take(probes)).toBe(false);
      expect(yield* Queue.take(homeChecks)).toBe(false);

      yield* fs.makeDirectory(codexHome);
      yield* TestClock.adjust("1 second");
      expect(yield* Queue.take(homeChecks)).toBe(true);
      expect(yield* Deferred.await(watchedPath)).toBe(codexHome);
      yield* TestClock.adjust("250 millis");

      yield* Deferred.succeed(watchRegistered, undefined);
      yield* TestClock.adjust("250 millis");
      expect(yield* Queue.take(probes)).toBe(true);
    }),
  );

  it.effect("stops the warm app-server helper on beforeUpdate and invalidateCaches", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const codexHome = yield* fs.makeTempDirectoryScoped({
        prefix: "concordia-codex-helper-update-",
      });
      const skillHelpers: Array<{ closed: boolean }> = [];
      const spawner = ChildProcessSpawner.make((command) =>
        Effect.gen(function* () {
          if (ChildProcess.isStandardCommand(command) && command.args.includes("--version")) {
            const code = ChildProcessSpawner.ExitCode(0);
            return ChildProcessSpawner.makeHandle({
              pid: ChildProcessSpawner.ProcessId(1),
              exitCode: Effect.succeed(code),
              exitStatus: Effect.succeed({ _tag: "Exited", code } as const),
              isRunning: Effect.succeed(false),
              kill: () => Effect.void,
              unref: Effect.succeed(Effect.void),
              stdin: Sink.drain,
              stdout: Stream.make(new TextEncoder().encode("codex-cli 0.156.1\n")),
              stderr: Stream.empty,
              all: Stream.empty,
              getInputFd: () => Sink.drain,
              getOutputFd: () => Stream.empty,
            });
          }
          const output = yield* Queue.unbounded<Uint8Array, Cause.Done>();
          const exited = yield* Deferred.make<ChildProcessSpawner.ExitCode>();
          const helper = { closed: false };
          const close = Deferred.succeed(exited, ChildProcessSpawner.ExitCode(0)).pipe(
            Effect.andThen(Queue.end(output)),
            Effect.andThen(Effect.sync(() => (helper.closed = true))),
            Effect.asVoid,
          );
          yield* Effect.addFinalizer(() => close);
          const respond = (id: unknown, result: unknown) =>
            Queue.offer(output, new TextEncoder().encode(`${JSON.stringify({ id, result })}\n`));
          return ChildProcessSpawner.makeHandle({
            pid: ChildProcessSpawner.ProcessId(900_000 + skillHelpers.length + 1),
            exitCode: Deferred.await(exited),
            exitStatus: Effect.map(Deferred.await(exited), (code) => ({ _tag: "Exited", code })),
            isRunning: Effect.map(Deferred.isDone(exited), (done) => !done),
            kill: () => close,
            unref: Effect.succeed(Effect.void),
            stdin: Sink.forEach((chunk: string | Uint8Array) =>
              Effect.forEach(
                (typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk))
                  .split("\n")
                  .filter(Boolean),
                (line) => {
                  const frame = JSON.parse(line) as {
                    readonly id?: number;
                    readonly method: string;
                    readonly params?: {
                      readonly cwds?: ReadonlyArray<string>;
                      readonly forceReload?: boolean;
                    };
                  };
                  if (frame.id === undefined) return Effect.void;
                  if (frame.method === "initialize") {
                    return respond(frame.id, {
                      codexHome,
                      platformFamily: "unix",
                      platformOs: "linux",
                      userAgent: "codex/test",
                    });
                  }
                  if (frame.method === "account/read") {
                    return respond(frame.id, { account: null, requiresOpenaiAuth: false });
                  }
                  if (frame.method === "model/list") {
                    return respond(frame.id, { data: [] });
                  }
                  if (frame.method === "skills/list") {
                    // Only the warm helper forces a reload; the provider check spawns its own.
                    if (frame.params?.forceReload && !skillHelpers.includes(helper)) {
                      skillHelpers.push(helper);
                    }
                    return respond(frame.id, {
                      data: (frame.params?.cwds ?? []).map((cwd) => ({
                        cwd,
                        errors: [],
                        skills: [],
                      })),
                    });
                  }
                  return respond(frame.id, {});
                },
                { discard: true },
              ),
            ),
            stdout: Stream.fromQueue(output),
            stderr: Stream.empty,
            all: Stream.empty,
            getInputFd: () => Sink.drain,
            getOutputFd: () => Stream.empty,
          });
        }),
      );
      yield* Effect.gen(function* () {
        const instance = yield* CodexDriver.create({
          instanceId: ProviderInstanceId.make("codex-helper-update"),
          displayName: "Codex helper update",
          enabled: true,
          environment: [],
          config: { ...CodexDriver.defaultConfig(), homePath: codexHome },
        }).pipe(
          Effect.provideService(CodexHomeParentWatcher, silentParentWatcher),
          Effect.provideService(FileSystem.FileSystem, {
            ...fs,
            watch: () => Stream.never,
          }),
        );

        yield* instance.snapshotForCwd!(codexHome);
        expect(skillHelpers.map((helper) => helper.closed)).toEqual([false]);
        yield* instance.beforeUpdate ?? Effect.void;
        expect(skillHelpers.map((helper) => helper.closed)).toEqual([true]);

        yield* instance.snapshotForCwd!(codexHome);
        expect(skillHelpers.map((helper) => helper.closed)).toEqual([true, false]);
        yield* instance.invalidateCaches ?? Effect.void;
        expect(skillHelpers.map((helper) => helper.closed)).toEqual([true, true]);
      }).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner));
    }),
  );

  // Codex accounts on a fake app-server that counts its live processes and records every request.
  const makeIdleAccounts = Effect.fn("makeIdleAccounts")(function* (
    names: ReadonlyArray<string>,
    firstReading: "read" | "failed" = "read",
  ) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const host = yield* ProviderHost.ProviderHost;
    const reads = yield* Queue.unbounded<{
      readonly name: string;
      readonly answer: (outcome?: "failed") => void;
    }>();
    const seen = {
      requests: [] as Array<string>,
      holdReads: false,
      alive: 0,
      mostAlive: 0,
      signedOut: new Set<string>(),
      /** Whether a process of Codex's own startup, such as ssh, still runs in its group. */
      startupWork: false,
    };
    const failure = { error: { code: -32_000, message: "usage unavailable" } };
    const spawner = ChildProcessSpawner.make((command) =>
      Effect.gen(function* () {
        const isAppServer =
          ChildProcess.isStandardCommand(command) && command.args.includes("app-server");
        const home = ChildProcess.isStandardCommand(command)
          ? String(command.options.env?.CODEX_HOME)
          : "";
        const name = path.basename(home);
        const output = yield* Queue.unbounded<Uint8Array, Cause.Done>();
        const exited = yield* Deferred.make<ChildProcessSpawner.ExitCode>();
        const code = ChildProcessSpawner.ExitCode(0);
        const close = Deferred.succeed(exited, code).pipe(
          Effect.tap((first) =>
            Effect.sync(() => {
              if (first && isAppServer) seen.alive -= 1;
            }),
          ),
          Effect.andThen(Queue.end(output)),
          Effect.asVoid,
        );
        yield* Effect.addFinalizer(() => close);
        if (isAppServer) {
          seen.alive += 1;
          seen.mostAlive = Math.max(seen.mostAlive, seen.alive);
        } else {
          const isPgrep = ChildProcess.isStandardCommand(command) && command.command === "pgrep";
          const text = !isPgrep ? "codex-cli 0.156.1\n" : seen.startupWork ? "910001\n" : "";
          yield* Queue.offer(output, new TextEncoder().encode(text));
          yield* close;
        }
        const send = (id: unknown, reply: { result: unknown } | { error: unknown }) =>
          Queue.offer(output, new TextEncoder().encode(`${JSON.stringify({ id, ...reply })}\n`));
        const results = (method: string): unknown => {
          switch (method) {
            case "initialize":
              return {
                codexHome: home,
                platformFamily: "unix",
                platformOs: "linux",
                userAgent: "codex/test",
              };
            case "account/read":
              return {
                account: seen.signedOut.has(name)
                  ? null
                  : { type: "chatgpt", email: `${name}@example.test`, planType: "plus" },
                requiresOpenaiAuth: true,
              };
            case "config/read":
              return { config: {}, origins: {} };
            case "model/list":
            case "skills/list":
              return { data: [] };
            case "account/rateLimits/read":
              return {
                accountId: home,
                rateLimits: {
                  limitId: "codex",
                  planType: "plus",
                  primary: { usedPercent: 40, windowDurationMins: 300, resetsAt: 9_000_000 },
                },
              };
            default:
              return {};
          }
        };
        return ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(910_000),
          exitCode: Deferred.await(exited),
          exitStatus: Effect.map(Deferred.await(exited), (code) => ({ _tag: "Exited", code })),
          isRunning: Effect.map(Deferred.isDone(exited), (done) => !done),
          kill: () => close,
          unref: Effect.succeed(Effect.void),
          stdin: Sink.forEach((chunk: string | Uint8Array) =>
            Effect.forEach(
              (typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk))
                .split("\n")
                .filter(Boolean),
              (line) => {
                const frame = JSON.parse(line) as { readonly id?: number; readonly method: string };
                if (frame.id === undefined) return Effect.void;
                seen.requests.push(frame.method);
                const result =
                  frame.method === "account/rateLimits/read" &&
                  firstReading === "failed" &&
                  !seen.holdReads
                    ? failure
                    : { result: results(frame.method) };
                if (frame.method !== "account/rateLimits/read" || !seen.holdReads) {
                  return send(frame.id, result);
                }
                return Effect.gen(function* () {
                  const answered = yield* Deferred.make<typeof result | { error: unknown }>();
                  yield* Queue.offer(reads, {
                    name,
                    answer: (outcome) =>
                      Deferred.doneUnsafe(
                        answered,
                        Exit.succeed(outcome === "failed" ? failure : result),
                      ),
                  });
                  yield* Deferred.await(answered).pipe(
                    Effect.flatMap((reply) => send(frame.id, reply)),
                    Effect.forkChild,
                  );
                });
              },
              { discard: true },
            ),
          ),
          stdout: Stream.fromQueue(output),
          stderr: Stream.empty,
          all: Stream.empty,
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
        });
      }),
    );
    const accounts = yield* Effect.forEach(names, (name) =>
      Effect.gen(function* () {
        const home = path.join(
          yield* fs.makeTempDirectoryScoped({ prefix: "concordia-codex-idle-usage-" }),
          name,
        );
        yield* fs.makeDirectory(home);
        // A fresh model cache, so the full check does not wait for Codex to rewrite it.
        yield* fs.writeFileString(
          path.join(home, "models_cache.json"),
          '{"fetched_at":"2100-01-01T00:00:00.000Z"}',
        );
        const scope = yield* Scope.make();
        yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void));
        const { snapshot } = yield* CodexDriver.create({
          instanceId: ProviderInstanceId.make(name),
          displayName: "Work",
          enabled: true,
          environment: [],
          config: { ...CodexDriver.defaultConfig(), homePath: home },
        }).pipe(Scope.provide(scope));
        yield* snapshot.streamChanges.pipe(
          Stream.filter((provider) => provider.usageLimits !== undefined),
          Stream.runHead,
        );
        return { name, snapshot, turnOff: Scope.close(scope, Exit.void) };
      }),
    ).pipe(
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      Effect.provideService(CodexHomeParentWatcher, silentParentWatcher),
      Effect.provideService(ProviderLatestVersions.ProviderLatestVersions, {
        ...(yield* ProviderLatestVersions.ProviderLatestVersions),
        // Another test's lookup may still be running on the clock these tests hold still.
        cached: () => Effect.succeed(null),
      }),
      Effect.provideService(FileSystem.FileSystem, { ...fs, watch: () => Stream.never }),
      Effect.provideService(ProviderHost.ProviderHost, {
        ...host,
        shouldRunBackgroundWork: () => Effect.succeed(true),
      }),
    );
    // The full checks at startup keep their process for a while after they answered.
    yield* TestClock.adjust("1 minute");
    expect(seen.alive).toBe(0);
    seen.holdReads = true;
    seen.mostAlive = 0;
    seen.requests.length = 0;
    return { accounts, reads, seen };
  });
  const LIMITS_ONLY_REQUESTS = [
    "account/rateLimits/read",
    "account/read",
    "config/read",
    "initialize",
  ];

  it.effect.each(["read", "failed"] as const)(
    "reads idle accounts' limits every 15 minutes, one app-server at a time, after a first check that %s",
    Effect.fnUntraced(function* (firstReading) {
      const { accounts, reads, seen } = yield* makeIdleAccounts(["idle-a", "idle-b"], firstReading);
      yield* TestClock.adjust("9 minutes");
      expect(seen.requests).toEqual([]);

      const readBothAfter = Effect.fnUntraced(function* (wait: Duration.Input) {
        yield* TestClock.adjust(wait);
        const first = yield* Queue.take(reads);
        expect(seen.alive).toBe(1);
        expect(yield* Queue.size(reads)).toBe(0);
        first.answer("failed");
        const second = yield* Queue.take(reads);
        expect(seen.alive).toBe(1);
        const snapshotOf = (name: string) =>
          accounts.find((account) => account.name === name)!.snapshot;
        const published = yield* snapshotOf(second.name).streamChanges.pipe(
          Stream.runHead,
          Effect.forkChild({ startImmediately: true }),
        );
        second.answer();
        expect([first.name, second.name].toSorted()).toEqual(["idle-a", "idle-b"]);
        yield* Fiber.join(published);
        // Drains the check that is about to stop its process.
        yield* TestClock.adjust(0);
        expect(seen.alive).toBe(0);
        // A failed check keeps the last good reading, but says that it failed.
        const kept = (yield* snapshotOf(first.name).getSnapshot).usageLimits;
        expect(kept?.windows.length ? kept.failedCheckAt : kept?.unavailable).toBeDefined();
        const read = (yield* snapshotOf(second.name).getSnapshot).usageLimits;
        expect(read?.windows).toHaveLength(1);
        expect(read?.failedCheckAt).toBeUndefined();
      });
      yield* readBothAfter("5 minutes");
      expect(seen.mostAlive).toBe(1);
      expect([...new Set(seen.requests)].toSorted()).toEqual(LIMITS_ONLY_REQUESTS);

      // The check that failed waits its 15 minutes too.
      seen.requests.length = 0;
      yield* TestClock.adjust("10 minutes");
      expect(seen.requests).toEqual([]);
      yield* readBothAfter("5 minutes");
      expect(seen.mostAlive).toBe(1);
    }),
  );

  it.effect("keeps every limits check behind the same lock; only a click skips the wait", () =>
    Effect.gen(function* () {
      const { accounts, reads, seen } = yield* makeIdleAccounts(["idle-a", "idle-b"]);
      const checkAll = (options?: { readonly fresh: boolean }) =>
        Effect.forEach(accounts, ({ snapshot }) => snapshot.refreshUsage!(options), {
          concurrency: "unbounded",
          discard: true,
        }).pipe(Effect.forkChild({ startImmediately: true }));
      const answerBoth = Effect.gen(function* () {
        const first = yield* Queue.take(reads);
        expect(yield* Queue.size(reads)).toBe(0);
        first.answer();
        (yield* Queue.take(reads)).answer();
      });

      // Opening the pop-up, or a limit that reset, soon after the last reading.
      yield* Fiber.join(yield* checkAll());
      yield* Fiber.join(yield* checkAll({ fresh: false }));
      expect(seen.requests).toEqual([]);

      const clicked = yield* checkAll({ fresh: true });
      yield* answerBoth;
      yield* Fiber.join(clicked);
      yield* TestClock.adjust(0);
      expect(seen.mostAlive).toBe(1);
      expect(seen.alive).toBe(0);
      expect([...new Set(seen.requests)].toSorted()).toEqual(LIMITS_ONLY_REQUESTS);

      seen.requests.length = 0;
      yield* TestClock.adjust("14 minutes");
      yield* Fiber.join(yield* checkAll());
      expect(seen.requests).toEqual([]);
    }),
  );

  it.effect("answers a limits check at once, but lets Codex finish its startup work first", () =>
    Effect.gen(function* () {
      const { accounts, reads, seen } = yield* makeIdleAccounts(["idle-a", "idle-b"]);
      const [first, second] = accounts;
      seen.startupWork = true;
      const checks = [
        yield* Effect.forkChild(first!.snapshot.refreshUsage!({ fresh: true }), {
          startImmediately: true,
        }),
      ];
      const held = yield* Queue.take(reads);
      checks.push(
        yield* Effect.forkChild(second!.snapshot.refreshUsage!({ fresh: true }), {
          startImmediately: true,
        }),
      );
      held.answer();
      yield* Fiber.join(checks[0]!);
      yield* TestClock.adjust("30 seconds");
      expect(seen.alive).toBe(1);
      expect(yield* Queue.size(reads)).toBe(0);

      seen.startupWork = false;
      yield* TestClock.adjust("500 millis");
      (yield* Queue.take(reads)).answer();
      yield* Fiber.join(checks[1]!);
      expect(seen.mostAlive).toBe(1);
    }),
  );

  it.effect("drops a waiting limits check once its account signed out or was turned off", () =>
    Effect.gen(function* () {
      const { accounts, reads, seen } = yield* makeIdleAccounts(["busy", "signed-out", "off"]);
      const [busy, signedOut, off] = accounts;
      const check = (account: (typeof accounts)[number] | undefined) =>
        account!.snapshot.refreshUsage!({ fresh: true }).pipe(
          Effect.forkChild({ startImmediately: true }),
        );
      const running = yield* check(busy);
      const held = yield* Queue.take(reads);
      const waiting = [yield* check(signedOut), yield* check(off)];

      seen.signedOut.add("signed-out");
      yield* signedOut!.snapshot.refresh;
      yield* off!.turnOff;
      seen.requests.length = 0;
      held.answer();
      yield* Fiber.join(running);
      yield* Effect.forEach(waiting, Fiber.await);
      expect(seen.requests).toEqual([]);
    }),
  );
});
