import {
  defaultInstanceIdForDriver,
  PROVIDER_DISPLAY_NAMES,
  ProviderSetupError,
  type ChatGptReconnectProfile,
  type ChatGptTransferredProfile,
  type ProviderAccountFolder,
  type ProviderAccountFolderCreateInput,
  type ProviderAuthConfirmInput,
  type ProviderAuthConfirmResult,
  type ProviderAuthRespondInput,
  type ProviderAuthRestartInput,
  type ProviderAuthStartInput,
  type ProviderAuthState,
  type ProviderInstanceId,
  type ProviderSessionId,
} from "@concordia/contracts";
import * as HostProcess from "@concordia/shared/HostProcess";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Function from "effect/Function";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";
import * as ProviderSessionManager from "../orchestration-v2/ProviderSessionManager.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ManagedProviders from "../policy/managedProviders.ts";
import * as Settings from "../serverSettings.ts";
import * as ProviderAccountFolders from "./providerAccountFolder.ts";
import * as ProviderInstanceRegistry from "./ProviderInstanceRegistry.ts";
import type { ProviderAuthController } from "@concordia/provider-core/server/auth";

export type { ProviderAuthController } from "@concordia/provider-core/server/auth";

interface ProviderAuthTarget {
  readonly instanceId: ProviderInstanceId;
}

export class ProviderAuthService extends Context.Service<
  ProviderAuthService,
  {
    readonly reconnectProfile: (
      input: ProviderAuthTarget & { methodId: string },
    ) => Effect.Effect<ChatGptReconnectProfile | null, ProviderSetupError>;
    readonly importProfile: (
      input: ProviderAuthTarget & { profile: ChatGptTransferredProfile },
    ) => Effect.Effect<ProviderAuthState, ProviderSetupError>;
    readonly createAccountFolder: (
      input: ProviderAccountFolderCreateInput,
    ) => Effect.Effect<ProviderAccountFolder, ProviderSetupError>;
    readonly start: (
      input: ProviderAuthStartInput,
      ownerSessionId: string,
    ) => Effect.Effect<ProviderAuthState, ProviderSetupError>;
    /**
     * Signs an unconfirmed account out and in again. Checks first that nothing else uses its folder,
     * so a refusal leaves every sign-in as it was.
     */
    readonly restart: (
      input: ProviderAuthRestartInput,
      ownerSessionId: string,
    ) => Effect.Effect<ProviderAuthState, ProviderSetupError>;
    /**
     * Finishes adding an account. Takes its turn with sign-ins and sign-outs, and is refused unless
     * the sign-in and the email the person looked at are still the ones in the folder.
     */
    readonly confirm: (
      input: ProviderAuthConfirmInput,
    ) => Effect.Effect<ProviderAuthConfirmResult, ProviderSetupError>;
    readonly complete: (
      input: ProviderAuthTarget & { readonly flowId: string; readonly callbackUrl: string },
      ownerSessionId: string,
    ) => Effect.Effect<ProviderAuthState, ProviderSetupError>;
    readonly respond: (
      input: ProviderAuthRespondInput,
      ownerSessionId: string,
    ) => Effect.Effect<ProviderAuthState, ProviderSetupError>;
    readonly cancel: (
      input: ProviderAuthTarget & { readonly flowId: string },
      ownerSessionId: string,
    ) => Effect.Effect<ProviderAuthState, ProviderSetupError>;
    readonly removeMethod: (
      input: ProviderAuthTarget & { readonly methodId: string },
    ) => Effect.Effect<ProviderAuthState, ProviderSetupError>;
    readonly logout: (
      input: ProviderAuthTarget,
    ) => Effect.Effect<ProviderAuthState, ProviderSetupError>;
    readonly subscribe: (
      input: ProviderAuthTarget,
      ownerSessionId: string,
    ) => Stream.Stream<ProviderAuthState, ProviderSetupError>;
    readonly tryHandlePromptCommand: (
      input: ProviderAuthTarget & {
        readonly text: string;
        readonly hasAttachments: boolean;
        /** False for agent, system and scheduled messages: no RPC scope check covered them. */
        readonly sentByPerson: boolean;
      },
    ) => Effect.Effect<boolean, ProviderSetupError>;
  }
>()("concordia/provider/ProviderAuthService") {}

/**
 * Who a sign-in belongs to: one window of a session. A client from before windows had ids owns its
 * sign-ins as a session, apart from every window that has one.
 */
export const signInOwner = (sessionId: string, windowId: string | undefined) =>
  windowId === undefined ? sessionId : `${sessionId}\n${windowId}`;
const sessionOf = (owner: string) => owner.split("\n", 1)[0];

// A saved account reaches the registry a moment after its settings write is answered.
const NEW_INSTANCE_TIMEOUT = "10 seconds";

export const makeWithRelease = Effect.fn("ProviderAuthService.makeWithRelease")(function* (
  release: ProviderSessionManager.ProviderSessionManagerV2Shape["release"],
) {
  const registry = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const settings = yield* Settings.ServerSettingsService;
  const serverConfig = yield* ServerConfig.ServerConfig;
  const hostEnvironment = ManagedProviders.providerHostEnvironment(
    settings.managedPolicy,
    yield* HostProcess.Environment,
  );
  const platform = yield* HostProcess.Platform;
  const folderContext = yield* Effect.context<
    FileSystem.FileSystem | Path.Path | SecureRandom.SecureRandom
  >();
  const credentialChanges = yield* Semaphore.make(1);
  const startedSignIns = new Map<ProviderInstanceId, { flowId: string | null; owner: string }>();

  const getController = Effect.fn("ProviderAuthService.getController")(function* (
    instanceId: ProviderInstanceId,
    operation: string,
  ) {
    const instance = yield* registry.getInstance(instanceId);
    if (!instance?.auth) {
      return yield* new ProviderSetupError({
        instanceId,
        operation,
        detail: instance
          ? "This provider does not support sign-in in Concordia."
          : "This provider instance is no longer available.",
      });
    }
    return instance.auth;
  });

  // Invalidate credentials using session bindings; model selection may already point to another provider.
  const stopSessions = Effect.fn("ProviderAuthService.stopSessions")(function* (
    instanceId: ProviderInstanceId,
    binding: ProviderAuthController["credentialBinding"],
  ) {
    const failure = (detail: string) =>
      new ProviderSetupError({ instanceId, operation: "stopSessions", detail });
    const affectedIds = new Set([
      instanceId,
      ...(binding === undefined
        ? []
        : (yield* registry.listInstances)
            .filter(
              (instance) =>
                instance.auth?.credentialBinding?.key === binding.key &&
                instance.auth.credentialBinding.owner === binding.owner,
            )
            .map((instance) => instance.instanceId)),
    ]);
    const threadIds = yield* projections
      .getRecoveryThreadIds("runtime")
      .pipe(
        Effect.mapError(() => failure("Could not read the provider's active sessions. Try again.")),
      );
    const released = new Set<ProviderSessionId>();
    yield* Effect.forEach(
      threadIds,
      (threadId) =>
        projections.getThreadRecords(threadId, ["providerSessions"]).pipe(
          Effect.flatMap((projection) =>
            Effect.forEach(
              projection.providerSessions.filter(
                (session) =>
                  affectedIds.has(session.providerInstanceId) &&
                  session.status !== "stopped" &&
                  session.status !== "error" &&
                  !released.has(session.id),
              ),
              (session) =>
                Effect.gen(function* () {
                  if (session.providerInstanceId !== instanceId) {
                    const current = yield* registry.getInstance(session.providerInstanceId);
                    if (
                      !binding ||
                      current?.auth?.credentialBinding?.key !== binding.key ||
                      current.auth.credentialBinding.owner !== binding.owner
                    )
                      return;
                  }
                  yield* release({
                    providerSessionId: session.id,
                    reason: "manual_shutdown",
                    detail: "Provider sign-in changed.",
                  }).pipe(Effect.tap(() => Effect.sync(() => released.add(session.id))));
                }),
              { discard: true },
            ),
          ),
          Effect.mapError(() =>
            failure("Could not stop all sessions for this provider. Try again."),
          ),
        ),
      { discard: true },
    );
    if (binding) {
      yield* Effect.forEach(
        (yield* registry.listInstances).filter(
          (instance) =>
            instance.instanceId !== instanceId &&
            affectedIds.has(instance.instanceId) &&
            instance.auth?.credentialBinding?.key === binding.key &&
            instance.auth.credentialBinding.owner === binding.owner,
        ),
        (instance) => instance.auth?.invalidate ?? Effect.void,
        { discard: true },
      );
    }
  });

  const checkSharedBinding = Effect.fnUntraced(function* (
    instanceId: ProviderInstanceId,
    operation: "start" | "logout" | "removeMethod",
    auth: ProviderAuthController,
  ) {
    const binding = auth.credentialBinding;
    if (!binding) return;
    const instances = yield* registry.listInstances;
    for (const instance of instances) {
      if (
        instance.instanceId !== instanceId &&
        instance.auth?.credentialBinding?.key === binding.key &&
        instance.auth.credentialBinding.owner === binding.owner &&
        instance.auth.isChangingCredentials &&
        (yield* instance.auth.isChangingCredentials)
      ) {
        return yield* new ProviderSetupError({
          instanceId,
          operation,
          detail:
            "Another provider instance is changing this shared sign-in. Finish or cancel it first.",
        });
      }
    }
  });

  const awaitSavedInstance = Effect.fn("ProviderAuthService.awaitSavedInstance")(function* (
    instanceId: ProviderInstanceId,
  ) {
    const changes = yield* registry.subscribeChanges;
    const isPending = Effect.gen(function* () {
      if (yield* registry.getInstance(instanceId)) return false;
      const unavailable = yield* registry.listUnavailable;
      if (unavailable.some((provider) => provider.instanceId === instanceId)) return false;
      const saved = yield* settings.getSettings.pipe(
        Effect.map((current) => Object.hasOwn(current.providerInstances, instanceId)),
        Effect.orElseSucceed(() => false),
      );
      return saved;
    });
    yield* Stream.concat(Stream.succeed(undefined), Stream.fromSubscription(changes)).pipe(
      Stream.mapEffect(() => isPending),
      Stream.filter((pending) => !pending),
      Stream.runHead,
      Effect.timeoutOption(NEW_INSTANCE_TIMEOUT),
    );
  }, Effect.scoped);

  /**
   * Refuses a sign-in that would replace another login. A new account needs a folder Concordia made
   * for it; an account whose folder field is empty is checked against the others; one that names a
   * shared folder on purpose may still renew the shared sign-in. Returns whether the folder holds a
   * login, which only a restart may replace.
   */
  const checkAccountFolder = Effect.fn("ProviderAuthService.checkAccountFolder")(function* (
    instanceId: ProviderInstanceId,
    operation: "start" | "restart",
    asked: boolean,
  ) {
    const failure = (detail: string, cause?: unknown) =>
      new ProviderSetupError({
        instanceId,
        operation,
        detail,
        ...(cause === undefined ? {} : { cause }),
      });
    const accounts = ProviderAccountFolders.folderAccounts(
      yield* settings.getSettings.pipe(
        Effect.mapError((cause) =>
          failure("Could not check which folders your accounts use. Try again.", cause),
        ),
      ),
    );
    const own = accounts.find(([id]) => id === instanceId)?.[1];
    if (operation === "restart" && own?.accountSetup !== "open") {
      return yield* failure(
        "This account is already set up. Use Change account on its card instead.",
      );
    }
    if (own === undefined) return false;
    const folder = yield* ProviderAccountFolders.resolveAccountFolder(own, hostEnvironment);
    if (folder === undefined) return false;
    const isCreated = yield* ProviderAccountFolders.isCreatedAccountFolder(
      folder,
      { instanceId, driver: own.driver },
      serverConfig,
    );
    const exclusive = asked || own.accountSetup === "open" || isCreated;
    const usesDefaultFolder =
      instanceId !== defaultInstanceIdForDriver(own.driver) &&
      ProviderAccountFolders.leavesFolderEmpty(own);
    if (!exclusive && !usesDefaultFolder) return false;
    // The running account can still hold the folder it had before a settings edit.
    const instances = yield* registry.listInstances;
    const binding = instances.find((instance) => instance.instanceId === instanceId)?.auth
      ?.credentialBinding;
    for (const [otherId, other] of accounts) {
      if (otherId === instanceId) continue;
      const otherBinding = instances.find((instance) => instance.instanceId === otherId)?.auth
        ?.credentialBinding;
      const otherFolder = yield* ProviderAccountFolders.resolveAccountFolder(
        other,
        hostEnvironment,
      );
      const shared =
        (binding !== undefined &&
          otherBinding?.key === binding.key &&
          otherBinding.owner === binding.owner) ||
        (otherFolder !== undefined &&
          (yield* ProviderAccountFolders.isSameFolder(folder, otherFolder)));
      if (!shared) continue;
      const name = other.displayName ?? PROVIDER_DISPLAY_NAMES[other.driver] ?? other.driver;
      return yield* failure(
        `This account uses the same folder as "${name}", so signing in here would replace that sign-in. Give this account its own folder, or use Add account.`,
      );
    }
    if (!exclusive) return false;
    // The sign-in runs in the folder the account started with, not the one just saved.
    const running = binding && ProviderAccountFolders.folderOfCredentialKey(binding.key);
    if (running !== undefined && !(yield* ProviderAccountFolders.isSameFolder(running, folder))) {
      return yield* failure("This account's folder just changed. Try again.");
    }
    if (!isCreated) {
      return yield* failure(
        "Concordia has no record of making this folder for this account, so a login in it may not be this account's. Remove the account and use Add account. The folder stays on disk.",
      );
    }
    const holdsLogin = yield* ProviderAccountFolders.holdsLogin(own.driver, folder).pipe(
      Effect.mapError((cause) =>
        failure("Could not check this account's folder. Try again.", cause),
      ),
    );
    if (holdsLogin && operation === "start" && own.accountSetup !== "done") {
      return yield* failure(
        "This account's folder already holds a login, so signing in would replace it. Continue on the account's card.",
      );
    }
    return holdsLogin;
  }, Effect.provideContext(folderContext));

  return ProviderAuthService.of({
    createAccountFolder: Effect.fn("ProviderAuthService.createAccountFolder")(function* (input) {
      const failure = (detail: string, cause?: unknown) =>
        new ProviderSetupError({
          instanceId: input.instanceId ?? defaultInstanceIdForDriver(input.driver),
          operation: "createAccountFolder",
          detail,
          ...(cause === undefined ? {} : { cause }),
        });
      const created = yield* ProviderAccountFolders.createAccountFolder(input, serverConfig).pipe(
        Effect.provideContext(folderContext),
        Effect.mapError((cause) =>
          failure("Could not create a folder for the new account. Try again.", cause),
        ),
      );
      return created ?? (yield* failure("This provider does not keep accounts in folders."));
    }),
    reconnectProfile: Effect.fnUntraced(function* (input) {
      const auth = yield* getController(input.instanceId, "export");
      if (!auth.reconnectProfile)
        return yield* new ProviderSetupError({
          instanceId: input.instanceId,
          operation: "export",
          detail: "This provider does not support ChatGPT profile transfer.",
        });
      return yield* auth.reconnectProfile(input.methodId);
    }),
    importProfile: Effect.fn("ProviderAuthService.importProfile")(function (input) {
      return credentialChanges.withPermit(
        Effect.gen(function* () {
          const auth = yield* getController(input.instanceId, "import");
          yield* checkSharedBinding(input.instanceId, "start", auth);
          if (!auth.importProfile)
            return yield* new ProviderSetupError({
              instanceId: input.instanceId,
              operation: "import",
              detail: "This provider does not support ChatGPT profile transfer.",
            });
          return yield* auth.importProfile(
            input.profile,
            stopSessions(input.instanceId, auth.credentialBinding),
          );
        }),
      );
    }),
    start: Effect.fn("ProviderAuthService.start")(function* (input, ownerSessionId) {
      yield* awaitSavedInstance(input.instanceId);
      return yield* credentialChanges.withPermit(
        Effect.gen(function* () {
          const auth = yield* getController(input.instanceId, "start");
          yield* checkAccountFolder(input.instanceId, "start", input.exclusive === true);
          yield* checkSharedBinding(input.instanceId, "start", auth);
          const state = yield* auth.start(
            ownerSessionId,
            stopSessions(input.instanceId, auth.credentialBinding),
            input.methodId,
            input.returnUrl,
            input.callbackMode,
          );
          startedSignIns.set(input.instanceId, { flowId: state.flowId, owner: ownerSessionId });
          return state;
        }),
      );
    }),
    restart: Effect.fn("ProviderAuthService.restart")(function* (input, ownerSessionId) {
      yield* awaitSavedInstance(input.instanceId);
      return yield* credentialChanges.withPermit(
        Effect.gen(function* () {
          const failure = (detail: string) =>
            new ProviderSetupError({ instanceId: input.instanceId, operation: "restart", detail });
          const auth = yield* getController(input.instanceId, "restart");
          const holdsLogin = yield* checkAccountFolder(input.instanceId, "restart", true);
          yield* checkSharedBinding(input.instanceId, "start", auth);
          // Signing out would end a sign-in that runs in another window.
          if (auth.isChangingCredentials && (yield* auth.isChangingCredentials)) {
            return yield* failure("Provider setup is already in progress.");
          }
          const stop = stopSessions(input.instanceId, auth.credentialBinding);
          // With nothing to sign out of, let the sign-in itself say what is wrong, such as a
          // missing CLI. The macOS Keychain can hold a login that the folder does not show.
          yield* auth
            .logout(stop)
            .pipe(
              Effect.catch((error) =>
                holdsLogin || platform === "darwin" ? Effect.fail(error) : Effect.void,
              ),
            );
          // A settings edit meanwhile replaces the controller, and possibly its folder.
          if ((yield* registry.getInstance(input.instanceId))?.auth !== auth) {
            return yield* failure("This account changed during sign-out. Try again.");
          }
          const state = yield* auth.start(
            ownerSessionId,
            stop,
            input.methodId,
            undefined,
            input.callbackMode,
          );
          startedSignIns.set(input.instanceId, { flowId: state.flowId, owner: ownerSessionId });
          return state;
        }),
      );
    }),
    confirm: Effect.fn("ProviderAuthService.confirm")(function* (input) {
      const failure = (operation: string, detail: string, cause?: unknown) =>
        new ProviderSetupError({
          instanceId: input.instanceId,
          operation,
          detail,
          ...(cause === undefined ? {} : { cause }),
        });
      const removed = failure("confirmRemoved", "This account was removed. Add it again.");
      const changed = failure(
        "confirmChanged",
        "This account's sign-in changed. Check the account, then confirm it again.",
      );
      return yield* credentialChanges.withPermit(
        Effect.gen(function* () {
          const saveFailed = (cause: unknown) =>
            failure("confirm", "Could not save the account. Try again.", cause);
          const saved = (yield* settings.getSettings.pipe(Effect.mapError(saveFailed)))
            .providerInstances[input.instanceId];
          const instance = yield* registry.getInstance(input.instanceId);
          if (saved?.accountSetup === undefined || !instance?.auth) return yield* removed;
          // Another window confirmed it first. Its name stays.
          if (saved.accountSetup === "done") {
            return { displayName: saved.displayName ?? input.displayName };
          }
          const state = Option.getOrUndefined(yield* Stream.runHead(instance.auth.subscribe("")));
          const ranHere = state?.phase === "succeeded";
          const ranBefore = state?.phase === "idle" && state.flowId === null;
          if ((!ranHere && !ranBefore) || state.flowId !== input.flowId) return yield* changed;
          // No sign-in of this server vouches for an older one, so the provider has to.
          const { auth } = yield* ranHere
            ? instance.snapshot.getSnapshot
            : instance.snapshot.refresh;
          if (
            (ranBefore && auth.status !== "authenticated") ||
            (auth.email?.trim() || null) !== input.email
          ) {
            return yield* changed;
          }
          yield* settings
            .updateProviderInstance({
              operation: "confirmAccount",
              instanceId: input.instanceId,
              displayName: input.displayName,
              role: input.role,
            })
            .pipe(
              Effect.mapError((cause) =>
                cause.operation === "confirm-account" ? removed : saveFailed(cause),
              ),
            );
          return { displayName: input.displayName };
        }),
      );
    }),
    respond: Effect.fn("ProviderAuthService.respond")(function* (input, ownerSessionId) {
      const auth = yield* getController(input.instanceId, "respond");
      if (!auth.respond) {
        return yield* new ProviderSetupError({
          instanceId: input.instanceId,
          operation: "respond",
          detail: "This provider does not accept this sign-in interaction.",
        });
      }
      return yield* auth.respond(ownerSessionId, input);
    }),
    complete: Effect.fn("ProviderAuthService.complete")(function* (input, ownerSessionId) {
      const auth = yield* getController(input.instanceId, "complete");
      // ChatGPT can return to a new window of the same session. Only the window that started the
      // sign-in was told its id, so whoever sends the id got it from there.
      const started = startedSignIns.get(input.instanceId);
      const returned =
        started?.flowId === input.flowId && sessionOf(started.owner) === sessionOf(ownerSessionId);
      return yield* auth.complete(returned ? started.owner : ownerSessionId, input);
    }),
    cancel: Effect.fn("ProviderAuthService.cancel")(function* (input, ownerSessionId) {
      const auth = yield* getController(input.instanceId, "cancel");
      return yield* auth.cancel(ownerSessionId, input.flowId);
    }),
    removeMethod: Effect.fn("ProviderAuthService.removeMethod")(function (input) {
      return credentialChanges.withPermit(
        Effect.gen(function* () {
          const auth = yield* getController(input.instanceId, "removeMethod");
          yield* checkSharedBinding(input.instanceId, "removeMethod", auth);
          if (!auth.removeMethod)
            return yield* new ProviderSetupError({
              instanceId: input.instanceId,
              operation: "removeMethod",
              detail: "This provider does not support removing saved sign-in methods.",
            });
          return yield* auth.removeMethod(input.methodId);
        }),
      );
    }),
    logout: Effect.fn("ProviderAuthService.logout")(function* (input) {
      return yield* credentialChanges.withPermit(
        Effect.gen(function* () {
          const auth = yield* getController(input.instanceId, "logout");
          yield* checkSharedBinding(input.instanceId, "logout", auth);
          return yield* auth.logout(stopSessions(input.instanceId, auth.credentialBinding));
        }),
      );
    }),
    subscribe: Function.flow(
      Effect.fn("ProviderAuthService.subscribe")(function* (input, ownerSessionId) {
        const changes = yield* registry.subscribeChanges;
        const initial = yield* getController(input.instanceId, "subscribe");
        return Stream.concat(
          Stream.succeed(initial),
          Stream.fromSubscription(changes).pipe(
            Stream.mapEffect(() => getController(input.instanceId, "subscribe")),
          ),
        ).pipe(
          Stream.changesWith((previous, next) => previous === next),
          Stream.switchMap((auth) => auth.subscribe(ownerSessionId)),
        );
      }),
      Stream.unwrap,
    ),
    tryHandlePromptCommand: Effect.fn("ProviderAuthService.tryHandlePromptCommand")(
      function* (input) {
        const instance = yield* registry.getInstance(input.instanceId);
        if (!instance?.auth?.isLogoutPrompt?.(input.text, input.hasAttachments)) {
          return false;
        }
        if (!input.sentByPerson) {
          return yield* new ProviderSetupError({
            instanceId: input.instanceId,
            operation: "logout",
            detail: "Only a person can sign out of a provider from chat. Sign out in Settings.",
          });
        }
        return yield* credentialChanges.withPermit(
          Effect.gen(function* () {
            const auth = yield* getController(input.instanceId, "logout");
            if (!auth.isLogoutPrompt?.(input.text, input.hasAttachments)) return false;
            yield* checkSharedBinding(input.instanceId, "logout", auth);
            yield* auth.logout(stopSessions(input.instanceId, auth.credentialBinding));
            return true;
          }),
        );
      },
    ),
  });
});

const makeProviderAuthService = Effect.gen(function* () {
  const providerSessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
  return yield* makeWithRelease(providerSessions.release);
});

export const layer = Layer.effect(ProviderAuthService, makeProviderAuthService);
