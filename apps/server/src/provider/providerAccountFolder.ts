import {
  CodexSettings,
  defaultInstanceIdForDriver,
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderAccountFolderCreateInput,
  type ProviderInstanceConfig,
  type ProviderInstanceConfigMap,
  type ResolvedProviderInstanceEnvironment,
  type ServerSettings,
} from "@concordia/contracts";
import { mergeProviderInstanceEnvironment } from "@concordia/provider-core/server/instanceEnvironment";
import { resolveHomePath } from "@concordia/provider-core/server/pathExpansion";
import { writeFileStringAtomically } from "@concordia/shared/atomicWrite";
import * as HostProcess from "@concordia/shared/HostProcess";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import type { ServerConfig } from "../config.ts";
import { resolveClaudeHomePath } from "./Drivers/ClaudeHome.ts";
import { resolveCodexHomeLayout } from "./Drivers/CodexHomeLayout.ts";

const CLAUDE = ProviderDriverKind.make("claudeAgent");
const CODEX = ProviderDriverKind.make("codex");

/** Drivers whose CLI keeps one sign-in per folder, with the folder name prefix of each. */
const FOLDER_PREFIX: ReadonlyMap<ProviderDriverKind, string> = new Map([
  [CLAUDE, "claude"],
  [CODEX, "codex"],
]);

/**
 * Variables that decide which login, or whose endpoint, a CLI uses before it looks at its own
 * folder. Endpoints count: a gateway answers with its own account and would receive the new login.
 * So do launch arguments, which can name either, and a second folder that keeps account data.
 */
const LOGIN_VARIABLES: ReadonlyMap<ProviderDriverKind, ReadonlyArray<string>> = new Map([
  [
    CLAUDE,
    [
      "ANTHROPIC_API_KEY",
      "ANTHROPIC_AUTH_TOKEN",
      "ANTHROPIC_BASE_URL",
      "ANTHROPIC_CUSTOM_HEADERS",
      "ANTHROPIC_ENVIRONMENT_KEY",
      "ANTHROPIC_FEDERATION_RULE_ID",
      "ANTHROPIC_IDENTITY_TOKEN",
      "ANTHROPIC_IDENTITY_TOKEN_FILE",
      "ANTHROPIC_ORGANIZATION_ID",
      "ANTHROPIC_PROFILE",
      "ANTHROPIC_SERVICE_ACCOUNT_ID",
      "ANTHROPIC_UNIX_SOCKET",
      "ANTHROPIC_WORKSPACE_ID",
      "CLAUDE_CODE_ACCOUNT_UUID",
      "CLAUDE_CODE_API_KEY_FILE_DESCRIPTOR",
      "CLAUDE_CODE_CUSTOM_OAUTH_URL",
      "CLAUDE_CODE_FEDERATION_CACHE_DIR",
      "CLAUDE_CODE_HOST_AUTH_ENV_VAR",
      "CLAUDE_CODE_HOST_CREDS_FILE",
      "CLAUDE_CODE_OAUTH_REFRESH_TOKEN",
      "CLAUDE_CODE_OAUTH_SCOPES",
      "CLAUDE_CODE_OAUTH_TOKEN",
      "CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR",
      "CLAUDE_CODE_ORGANIZATION_UUID",
      "CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST",
      "CLAUDE_CODE_SESSION_ACCESS_TOKEN",
      "CLAUDE_CODE_SESSION_IDENTITY_TOKEN",
      "CLAUDE_CODE_USER_EMAIL",
      "CLAUDE_CODE_USE_ANTHROPIC_AWS",
      "CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD",
      "CLAUDE_CODE_USE_BEDROCK",
      "CLAUDE_CODE_USE_FOUNDRY",
      "CLAUDE_CODE_USE_GATEWAY",
      "CLAUDE_CODE_USE_MANTLE",
      "CLAUDE_CODE_USE_VERTEX",
      "CLAUDE_CODE_WEBSOCKET_AUTH_FILE_DESCRIPTOR",
      "CLAUDE_SECURESTORAGE_CONFIG_DIR",
      "CLAUDE_SESSION_INGRESS_TOKEN_FILE",
      "CLAUDE_TRUSTED_DEVICE_TOKEN",
    ],
  ],
  [
    CODEX,
    [
      "CODEX_ACCESS_TOKEN",
      "CODEX_API_KEY",
      "CODEX_APP_SERVER_LOGIN_CLIENT_ID",
      "CODEX_APP_SERVER_LOGIN_ISSUER",
      "CODEX_OSS_BASE_URL",
      "CODEX_OSS_PORT",
      "CODEX_REFRESH_TOKEN_URL_OVERRIDE",
      "CODEX_REVOKE_TOKEN_URL_OVERRIDE",
      "CODEX_SQLITE_HOME",
      "CONCORDIA_CODEX_LAUNCH_ARGS",
      "OPENAI_API_KEY",
      "OPENAI_BASE_URL",
      "OPENAI_IDENTITY_TOKEN_FILE",
      "OPENAI_IDENTITY_TOKEN_SOURCE",
      "OPENAI_ORGANIZATION",
      "OPENAI_PROJECT",
    ],
  ],
]);

const decodeCodexSettings = Schema.decodeSync(CodexSettings);

export function configString(config: unknown, key: string): string {
  if (config === null || typeof config !== "object") return "";
  const value = (config as Record<string, unknown>)[key];
  return typeof value === "string" ? value.trim() : "";
}

/** Every Claude and Codex account, including one that is off, unavailable, or never configured. */
export function folderAccounts(
  settings: Pick<ServerSettings, "providerInstances">,
): ReadonlyArray<readonly [ProviderInstanceId, ProviderInstanceConfig]> {
  const accounts: ProviderInstanceConfigMap = {
    [defaultInstanceIdForDriver(CLAUDE)]: { driver: CLAUDE },
    [defaultInstanceIdForDriver(CODEX)]: { driver: CODEX },
    ...settings.providerInstances,
  };
  return Object.entries(accounts)
    .filter(([, instance]) => FOLDER_PREFIX.has(instance.driver))
    .map(([id, instance]) => [ProviderInstanceId.make(id), instance] as const);
}

/**
 * The folder where an account's CLI keeps its sign-in, resolved as its driver resolves it, and the
 * others it keeps files in, such as the one a Codex shadow home shares its chats with. Managed Codex
 * has no `folder`, because Concordia stores its sign-in, but its chats are in the folders it names.
 */
export const resolveAccountFolders = Effect.fn("providerAccountFolder.resolveAccountFolders")(
  function* (instance: ProviderInstanceConfig, hostEnvironment: NodeJS.ProcessEnv) {
    const homePath = configString(instance.config, "homePath");
    const environment = yield* mergeProviderInstanceEnvironment(
      instance.environment,
      hostEnvironment,
    );
    // A home folder that the account's own variables move, which only the CLI follows. Codex asks
    // Windows itself for it.
    const windows = (yield* HostProcess.Platform) === "win32";
    const userHome =
      (windows ? instance.driver === CLAUDE && environment.USERPROFILE : environment.HOME) ||
      (yield* HostProcess.HomeDirectory);
    const inDefaultFolder = Effect.provideService(HostProcess.HomeDirectory, userHome);
    if (instance.driver === CLAUDE) {
      const claudeHome = resolveClaudeHomePath({ homePath }, environment);
      return {
        folder: yield* homePath ? claudeHome : inDefaultFolder(claudeHome),
        otherFolders: [],
      };
    }
    if (instance.driver !== CODEX) return undefined;
    const config = decodeCodexSettings({
      homePath,
      shadowHomePath: configString(instance.config, "shadowHomePath"),
    });
    if (configString(instance.config, "setupMode") === "managed") {
      // `CodexManagedRuntime` ignores CODEX_HOME, so only its own settings can name a folder.
      const { sharedHomePath, effectiveHomePath } = yield* resolveCodexHomeLayout(config);
      return {
        folder: undefined,
        otherFolders: [
          ...(config.homePath ? [sharedHomePath] : []),
          ...(config.shadowHomePath && effectiveHomePath ? [effectiveHomePath] : []),
        ],
      };
    }
    // Not trimmed, because the driver passes the variable on as it is.
    const variable = environment.CODEX_HOME?.trim() ? environment.CODEX_HOME : "";
    const configured = config.homePath || config.shadowHomePath || variable;
    const codexHome = resolveCodexHomeLayout({ ...config, homePath: config.homePath || variable });
    const layout = yield* configured ? codexHome : inDefaultFolder(codexHome);
    return {
      folder: layout.effectiveHomePath ?? layout.sharedHomePath,
      otherFolders: layout.mode === "authOverlay" ? [layout.sharedHomePath] : [],
    };
  },
);

export const resolveAccountFolder = (
  instance: ProviderInstanceConfig,
  hostEnvironment: NodeJS.ProcessEnv,
) =>
  resolveAccountFolders(instance, hostEnvironment).pipe(Effect.map((folders) => folders?.folder));

/**
 * What an account Concordia made a folder for runs with, before its own variables: none of the
 * server's logins. Empty for every other account, which keeps running as it always did.
 */
export const isolatedAccountEnvironment = Effect.fn(
  "providerAccountFolder.isolatedAccountEnvironment",
)(function* (
  instance: ProviderInstanceConfig,
): Effect.fn.Return<ResolvedProviderInstanceEnvironment> {
  if (instance.accountSetup === undefined) return [];
  const windows = (yield* HostProcess.Platform) === "win32";
  const own = new Set(
    instance.environment?.map(({ name }) => (windows ? name.toUpperCase() : name)),
  );
  const environment = (LOGIN_VARIABLES.get(instance.driver) ?? []).map((name) => ({
    name,
    value: undefined as string | undefined,
    sensitive: false,
  }));
  const homePath = configString(instance.config, "homePath");
  if (instance.driver === CLAUDE && homePath) {
    // Claude keeps a Console sign-in without an API key here, outside CLAUDE_CONFIG_DIR, so
    // accounts would share it: https://code.claude.com/docs/en/authentication
    environment.push({
      name: "ANTHROPIC_CONFIG_DIR",
      value: resolveHomePath(homePath, yield* HostProcess.HomeDirectory, "anthropic"),
      sensitive: false,
    });
  }
  return environment.filter(({ name }) => !own.has(name));
});

/** True when nothing in the account's own settings names a folder, so it lands in the default one. */
export function leavesFolderEmpty(instance: ProviderInstanceConfig): boolean {
  const variable = instance.driver === CLAUDE ? "CLAUDE_CONFIG_DIR" : "CODEX_HOME";
  return (
    !configString(instance.config, "homePath") &&
    !configString(instance.config, "shadowHomePath") &&
    !instance.environment?.some(
      ({ name, value }) =>
        name.toUpperCase() === variable && (typeof value !== "string" || value.trim().length > 0),
    )
  );
}

/** A folder that does not exist yet is resolved through its closest parent that does. */
const canonicalPath = Effect.fn("providerAccountFolder.canonicalPath")(function* (folder: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const missing: string[] = [];
  for (let current = path.resolve(folder); ; current = path.dirname(current)) {
    const real = yield* fileSystem.realPath(current).pipe(Effect.option);
    if (Option.isSome(real)) return path.join(real.value, ...missing);
    if (path.dirname(current) === current) return path.resolve(folder);
    missing.unshift(path.basename(current));
  }
});

/** What makes a folder the same one, also through links and in different letter case. */
export const identify = Effect.fn("providerAccountFolder.identify")(function* (folder: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const platform = yield* HostProcess.Platform;
  const canonical = yield* canonicalPath(folder);
  // Windows file ids do not fit in a JavaScript number, so two different folders could look equal.
  const file =
    platform === "win32"
      ? undefined
      : yield* fileSystem.stat(canonical).pipe(
          Effect.map(({ dev, ino }) =>
            Option.isSome(ino) ? `${String(dev)}:${String(ino.value)}` : undefined,
          ),
          Effect.orElseSucceed(() => undefined),
        );
  const ignoresCase = platform === "win32" || platform === "darwin";
  return { path: ignoresCase ? canonical.toLowerCase() : canonical, file };
});

/** Whether two paths reach one folder, also through links and different letter case. */
export const isSameFolder = Effect.fn("providerAccountFolder.isSameFolder")(function* (
  left: string,
  right: string,
) {
  const [a, b] = yield* Effect.all([identify(left), identify(right)]);
  return a.path === b.path || (a.file !== undefined && a.file === b.file);
});

/** What Concordia wrote down when it made a folder: whose it is, and how to know it again. */
const AccountFolderRecord = Schema.Struct({
  instanceId: ProviderInstanceId,
  driver: ProviderDriverKind,
  marker: Schema.NonEmptyString,
});
const AccountFolderRecordJson = Schema.fromJsonString(AccountFolderRecord);
const encodeRecord = Schema.encodeEffect(AccountFolderRecordJson);
const decodeRecord = Schema.decodeEffect(AccountFolderRecordJson);

/** Holds the record's marker, so another folder put in the same place is not mistaken for ours. */
const MARKER_FILE = ".concordia-account";

type ServerFolders = Pick<ServerConfig["Service"], "baseDir" | "stateDir">;

export const homesFolder = (path: Path.Path, { baseDir }: ServerFolders) =>
  path.join(baseDir, "homes");
const recordFile = (path: Path.Path, { stateDir }: ServerFolders, name: string) =>
  path.join(stateDir, "account-folders", `${name}.json`);

/**
 * Whether `createAccountFolder` made `folder` for this very account. Its name proves nothing:
 * anyone can make a folder with such a name and sign in there.
 */
export const isCreatedAccountFolder = Effect.fn("providerAccountFolder.isCreatedAccountFolder")(
  function* (
    folder: string,
    account: { readonly instanceId: ProviderInstanceId; readonly driver: ProviderDriverKind },
    server: ServerFolders,
  ) {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const canonical = yield* canonicalPath(folder);
    const name = path.basename(canonical).toLowerCase();
    if (!/^(?:claude|codex)-[0-9a-f]{12}$/.test(name)) return false;
    if (!(yield* isSameFolder(path.dirname(canonical), homesFolder(path, server)))) return false;
    return yield* Effect.gen(function* () {
      const record = yield* fileSystem
        .readFileString(recordFile(path, server, name))
        .pipe(Effect.flatMap(decodeRecord));
      const marker = yield* fileSystem.readFileString(path.join(canonical, MARKER_FILE));
      return (
        record.instanceId === account.instanceId &&
        record.driver === account.driver &&
        record.marker === marker
      );
    }).pipe(Effect.orElseSucceed(() => false));
  },
);

/**
 * Whether a CLI saved a login in `folder`, by file name only: the file is never opened. A login in
 * the macOS Keychain, or an API key in Claude's settings, does not show.
 */
export const holdsLogin = Effect.fn("providerAccountFolder.holdsLogin")(function* (
  driver: ProviderDriverKind,
  folder: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const names = (directory: string) =>
    fileSystem
      .readDirectory(directory)
      .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed([])));
  const file = driver === CLAUDE ? ".credentials.json" : "auth.json";
  if ((yield* names(folder)).some((name) => name.toLowerCase() === file)) return true;
  return (
    driver === CLAUDE && (yield* names(path.join(folder, "anthropic", "credentials"))).length > 0
  );
});

/** The folder a running account's sign-in uses, from the key its driver gave it. */
export const folderOfCredentialKey = (key: string) =>
  /^(?:claude:home|codex):(.+)$/s.exec(key)?.[1];

/**
 * Creates `<baseDir>/homes/<provider>-<random id>` and records which account it is for. Elsewhere
 * than on Windows only this user can open it; Windows ignores the mode, so there it has the access
 * list of Concordia's data folder.
 */
export const createAccountFolder = Effect.fn("providerAccountFolder.createAccountFolder")(
  function* (input: ProviderAccountFolderCreateInput, server: ServerFolders) {
    const { driver } = input;
    const prefix = FOLDER_PREFIX.get(driver);
    if (prefix === undefined) return undefined;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const random = yield* SecureRandom.SecureRandom;
    const id = (yield* random.uuidV4()).replaceAll("-", "").slice(0, 12);
    const instanceId = input.instanceId ?? ProviderInstanceId.make(`${driver}_${id}`);
    const name = `${prefix}-${id}`;
    const homes = homesFolder(path, server);
    yield* fileSystem.makeDirectory(homes, { recursive: true, mode: 0o700 });
    const homePath = path.join(homes, name);
    // Not recursive: an existing folder is an error, never a folder to reuse.
    yield* fileSystem.makeDirectory(homePath, { mode: 0o700 });
    const marker = yield* random.uuidV4();
    yield* fileSystem.writeFileString(path.join(homePath, MARKER_FILE), marker, {
      flag: "wx",
      mode: 0o600,
    });
    yield* writeFileStringAtomically({
      filePath: recordFile(path, server, name),
      contents: yield* encodeRecord({ instanceId, driver, marker }),
    });
    return { homePath, instanceId };
  },
);
