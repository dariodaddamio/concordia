import {
  defaultInstanceIdForDriver,
  FoundAccountError,
  ProviderInstanceId,
  type FoundAccount,
  type FoundAccountCheckInput,
  type FoundAccountRemoveInput,
  type FoundAccounts as FoundAccountList,
  type FoundAccountSignIn,
  type FoundAccountUseInput,
  type FoundAccountUseResult,
  type ProviderDriverKind,
  type ProviderInstanceConfig,
  type ServerSettings,
} from "@concordia/contracts";
import * as HostProcess from "@concordia/shared/HostProcess";
import { WindowsShellEnvironment } from "@concordia/shared/shell";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerConfig from "../config.ts";
import { readLoginShellVariables } from "../os-jank.ts";
import * as ManagedProviders from "../policy/managedProviders.ts";
import * as RecycleBin from "../process/RecycleBin.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as Settings from "../serverSettings.ts";
import { readAccountSignIn } from "./accountFolderSignIn.ts";
import { isLinkedInto } from "./accountFolderLinks.ts";
import { type AccountFolderSize, measureAccountFolder } from "./accountFolderSize.ts";
import { isAccountFolderInUse } from "./accountFolderUse.ts";
import {
  FOLDER_VARIABLES,
  type FoundAccountFolder,
  findAccountFolders,
  findOtherApps,
} from "./foundAccountFolders.ts";
import { configString, folderOfCredentialKey, isSameFolder } from "./providerAccountFolder.ts";
import * as ProviderInstanceRegistry from "./ProviderInstanceRegistry.ts";

/**
 * The Claude and Codex account folders on this computer, whoever made them. A client names an
 * account by its id only: every action finds the folder again and checks it before it does anything.
 */
export class FoundAccounts extends Context.Service<
  FoundAccounts,
  {
    /** The list, first with what is known at once, then again as each check answers. */
    readonly subscribe: Stream.Stream<FoundAccountList, FoundAccountError>;
    readonly refresh: Effect.Effect<void>;
    /** Works with the folder where it is. No file in it is copied, moved or changed. */
    readonly use: (
      input: FoundAccountUseInput,
    ) => Effect.Effect<FoundAccountUseResult, FoundAccountError>;
    /**
     * Asks the provider's command who is signed in. Only when a person wants to know: the command
     * writes files of its own into the folder, which may belong to another program.
     */
    readonly checkSignIn: (
      input: FoundAccountCheckInput,
    ) => Effect.Effect<FoundAccountSignIn, FoundAccountError>;
    readonly remove: (input: FoundAccountRemoveInput) => Effect.Effect<void, FoundAccountError>;
  }
>()("concordia/provider/FoundAccounts") {}

/** Enough for a list that fills in quickly, without reading a dozen folders at once. */
const CONCURRENT_MEASUREMENTS = 4;

type Sizes = Map<string, AccountFolderSize>;

const failed = (cause: unknown) => new FoundAccountError({ reason: "failed", cause });
const signsInHere = (account: FoundAccountFolder) => account.signsIn.some((user) => user.enabled);

const describe = (account: FoundAccountFolder, sizes: Sizes): FoundAccount => {
  const { realFolder: _realFolder, signsIn: _signsIn, ...rest } = account;
  const size = sizes.get(account.id);
  return {
    ...rest,
    signIn: signsInHere(account)
      ? { status: "concordia" }
      : account.problem !== null
        ? { status: "failed" }
        : { status: "unchecked" },
    size: size ? { bytes: size.bytes, complete: size.complete } : null,
    lastUsedAt:
      size?.lastUsedAt == null
        ? null
        : DateTime.formatIso(DateTime.makeUnsafe(Math.floor(size.lastUsedAt))),
  };
};

const make = Effect.gen(function* () {
  const settings = yield* Settings.ServerSettingsService;
  const serverConfig = yield* ServerConfig.ServerConfig;
  const registry = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const recycleBin = yield* RecycleBin.RecycleBin;
  const random = yield* SecureRandom.SecureRandom;
  const hostEnvironment = ManagedProviders.providerHostEnvironment(
    settings.managedPolicy,
    yield* HostProcess.Environment,
  );
  const context = yield* Effect.context<
    | Digest.Digest
    | FileSystem.FileSystem
    | Path.Path
    | ProcessRunner.ProcessRunner
    | ChildProcessSpawner.ChildProcessSpawner
  >();
  // One change at a time, so two windows cannot add the same folder twice.
  const changes = yield* Semaphore.make(1);
  // A sign-in check runs the account's CLI, which holds its files and would make the folder anew:
  // it and a removal wait for each other.
  const checking = new Map<string, Semaphore.Semaphore>();
  const checkLock = (id: string) => {
    const lock = checking.get(id) ?? Semaphore.makeUnsafe(1);
    checking.set(id, lock);
    return lock;
  };
  const notices = yield* PubSub.unbounded<"changed" | "refresh">();

  // Known only after the shell answered, which can take seconds with a slow profile.
  const shellVariables = yield* Ref.make<NodeJS.ProcessEnv>({});
  /**
   * An app started from a menu or as a service does not get what a shell profile sets, so an
   * account in a folder named only there would stay unseen. Asked once, when someone looks.
   */
  const askShell = yield* Effect.cached(
    Effect.gen(function* () {
      const unset = FOLDER_VARIABLES.filter((name) => !hostEnvironment[name]?.trim());
      if (unset.length === 0) return false;
      const variables =
        (yield* HostProcess.Platform) === "win32"
          ? yield* (yield* WindowsShellEnvironment)(unset, { loadProfile: true })
          : yield* readLoginShellVariables(unset);
      const allowed = ManagedProviders.providerHostEnvironment(settings.managedPolicy, variables);
      yield* Ref.set(shellVariables, allowed);
      return Object.keys(allowed).length > 0;
    }).pipe(Effect.provideContext(context)),
  );

  const find = Effect.fnUntraced(function* (current: Pick<ServerSettings, "providerInstances">) {
    return yield* findAccountFolders(
      current,
      serverConfig,
      hostEnvironment,
      yield* Ref.get(shellVariables),
    );
  }, Effect.provideContext(context));

  /** What an account that works in a found folder is saved as. */
  const accountIn = (
    driver: ProviderDriverKind,
    folder: string,
    current: Pick<ServerSettings, "providerInstances">,
  ): ProviderInstanceConfig => {
    const first = current.providerInstances[defaultInstanceIdForDriver(driver)];
    const binaryPath = first?.driver === driver ? configString(first.config, "binaryPath") : "";
    return {
      driver,
      enabled: true,
      // Only the login in the folder counts, not one from the server's environment.
      accountSetup: "done",
      config: {
        ...(driver === "codex" ? { setupMode: "existing" } : {}),
        ...(binaryPath ? { binaryPath } : {}),
        homePath: folder,
      },
    };
  };

  const signIn = (
    account: FoundAccountFolder,
    current: Pick<ServerSettings, "providerInstances">,
  ) =>
    readAccountSignIn(
      accountIn(account.driver, account.folder, current),
      hostEnvironment,
      serverConfig.stateDir,
    ).pipe(Effect.provideContext(context));

  const look = Effect.fn("FoundAccounts.look")(function* (sizes: Sizes) {
    const current = yield* settings.getSettings.pipe(Effect.mapError(failed));
    const found = yield* find(current);
    const apps = yield* findOtherApps({
      ...(yield* Ref.get(shellVariables)),
      ...hostEnvironment,
    }).pipe(Effect.provideContext(context));
    const view = (): FoundAccountList => ({
      accounts: found.map((account) => describe(account, sizes)),
      apps,
    });
    const work = found
      .filter((account) => account.problem === null && !sizes.has(account.id))
      .map((account) =>
        measureAccountFolder(account.realFolder).pipe(
          Effect.map((size) => void sizes.set(account.id, size)),
        ),
      );
    return Stream.concat(
      Stream.sync(view),
      Stream.fromIterable(work).pipe(
        Stream.mapEffect((step) => step.pipe(Effect.map(view)), {
          concurrency: CONCURRENT_MEASUREMENTS,
          unordered: true,
        }),
      ),
    );
  });

  const subscribe = Effect.gen(function* () {
    const heard = yield* PubSub.subscribe(notices);
    const saved = yield* settings.subscribeChanges;
    const sizes: Sizes = new Map();
    return Stream.make("changed" as const).pipe(
      Stream.concat(
        Stream.mergeAll(
          [
            Stream.fromSubscription(heard),
            Stream.fromEffect(askShell).pipe(
              Stream.filter((foundSome) => foundSome),
              Stream.map(() => "changed" as const),
            ),
            saved.pipe(
              Stream.map((next) => next.providerInstances),
              Stream.changesWith(Equal.equals),
              Stream.map(() => "changed" as const),
            ),
          ],
          { concurrency: "unbounded" },
        ),
      ),
      Stream.switchMap((notice) => {
        if (notice === "refresh") sizes.clear();
        return Stream.unwrap(look(sizes));
      }),
    );
  }).pipe(Stream.unwrap);

  const byId = Effect.fnUntraced(function* (
    id: string,
    current: Pick<ServerSettings, "providerInstances">,
  ) {
    const account = (yield* find(current)).find((candidate) => candidate.id === id);
    return account ?? (yield* new FoundAccountError({ reason: "gone" }));
  });

  const checkSignIn = Effect.fn("FoundAccounts.checkSignIn")(function* (
    input: FoundAccountCheckInput,
  ) {
    return yield* Effect.gen(function* () {
      const current = yield* settings.getSettings.pipe(Effect.mapError(failed));
      const account = yield* byId(input.accountId, current);
      if (account.problem !== null) return yield* new FoundAccountError({ reason: "unreachable" });
      if (signsInHere(account)) return { status: "concordia" } as const;
      return yield* signIn(account, current);
    }).pipe(checkLock(input.accountId).withPermit);
  });

  const announce = PubSub.publish(notices, "changed").pipe(Effect.asVoid);
  /** One at a time, and every window's list follows, also after a refusal. */
  const asChange = <A, E, R>(change: Effect.Effect<A, E, R>) =>
    change.pipe(changes.withPermit, Effect.ensuring(announce));

  const use = Effect.fn("FoundAccounts.use")(function* (input: FoundAccountUseInput) {
    const current = yield* settings.getSettings.pipe(Effect.mapError(failed));
    const account = yield* byId(input.accountId, current);
    if (account.problem !== null) return yield* new FoundAccountError({ reason: "unreachable" });
    const [user] = account.signsIn;
    if (user?.enabled) return { instanceId: user.instanceId };
    if (user !== undefined) {
      const { instanceId } = user;
      yield* settings
        .updateProviderInstance({ operation: "turnOnAccount", instanceId })
        .pipe(Effect.mapError(failed));
      return { instanceId };
    }
    const suffix = (yield* random.uuidV4().pipe(Effect.mapError(failed)))
      .replaceAll("-", "")
      .slice(0, 12);
    const instanceId = ProviderInstanceId.make(`${account.driver}_${suffix}`);
    yield* settings
      .updateProviderInstance({
        operation: "adoptAccount",
        instanceId,
        instance: {
          ...accountIn(account.driver, account.folder, current),
          displayName: input.displayName,
        },
      })
      .pipe(Effect.mapError(failed));
    return { instanceId };
  }, asChange);

  /** An account that was just taken out of Concordia can still be closing its chats. */
  const isClosing = Effect.fnUntraced(function* (folder: string) {
    for (const instance of yield* registry.listInstances) {
      const key = instance.auth?.credentialBinding?.key;
      const used = key === undefined ? undefined : folderOfCredentialKey(key);
      if (used !== undefined && (yield* isSameFolder(used, folder))) return true;
    }
    return false;
  }, Effect.provideContext(context));

  const remove = Effect.fn("FoundAccounts.remove")(function* (input: FoundAccountRemoveInput) {
    yield* (
      settings
        // Holds back every settings change, so no account can start to use the folder meanwhile.
        .withSettingsSnapshot((current) =>
          Effect.gen(function* () {
            const account = yield* byId(input.accountId, current);
            const { keepReason, realFolder } = account;
            if (keepReason !== null) return yield* new FoundAccountError({ reason: keepReason });
            const others = (yield* find(current)).filter(({ id }) => id !== account.id);
            const linked = yield* isLinkedInto(
              realFolder,
              others.map((other) => other.realFolder),
            );
            if (linked !== false) {
              return yield* new FoundAccountError({ reason: linked ? "shared" : "sharedUnknown" });
            }
            const inUse =
              (yield* isClosing(realFolder)) ||
              (yield* isAccountFolderInUse(realFolder).pipe(Effect.provideContext(context)));
            if (inUse !== false) {
              return yield* new FoundAccountError({ reason: inUse ? "inUse" : "useUnknown" });
            }
            // Looking for programs takes a moment, in which a link can take the folder's place.
            const again = yield* byId(input.accountId, current);
            if (again.keepReason !== null || again.realFolder !== realFolder) {
              return yield* new FoundAccountError({ reason: "gone" });
            }
            yield* recycleBin.moveFolder(realFolder).pipe(
              Effect.mapError(
                (cause) =>
                  new FoundAccountError({
                    reason: cause.reason === "unavailable" ? "noRecycleBin" : cause.reason,
                    cause,
                  }),
              ),
            );
          }),
        )
        .pipe(
          checkLock(input.accountId).withPermit,
          Effect.catchTags({ ServerSettingsError: (cause) => Effect.fail(failed(cause)) }),
        )
    );
  }, asChange);

  return FoundAccounts.of({
    subscribe,
    refresh: PubSub.publish(notices, "refresh").pipe(Effect.asVoid),
    use,
    checkSignIn,
    remove,
  });
});

export const layer = Layer.effect(FoundAccounts, make);
