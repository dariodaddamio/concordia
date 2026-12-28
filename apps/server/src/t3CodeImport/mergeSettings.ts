import {
  ClientSettingsSchema,
  DEFAULT_CLIENT_SETTINGS,
  DEFAULT_SERVER_SETTINGS,
  defaultInstanceIdForDriver,
  KeybindingRule,
  type ProjectId,
  type ProviderInstanceConfig,
  ProviderInstanceId,
  ServerSettings,
  type ServerSettingsPatch,
  isSecretReference,
} from "@concordia/contracts";
import { expandHomePath } from "@concordia/provider-core/server/pathExpansion";
import { DEFAULT_KEYBINDINGS } from "@concordia/shared/keybindings";
import { isSameOrInsideProjectPath } from "@concordia/shared/path";
import * as Equal from "effect/Equal";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { mapSettingsSecrets } from "../settingsSecrets.ts";

/**
 * The settings an import copies. Everything else stays behind, also a setting added later: some
 * hold a login or a link to another machine (secret providers, usage sources, source control
 * hosts, MCP servers, telemetry URLs, device hosts), and some would let Concordia act on what T3
 * Code still owns (worktree folders and cleanup, automatic resuming, guest links, workflows).
 */
const COPIED_SETTINGS = [
  "responseStreamingMode",
  "enableProviderUpdateChecks",
  "autoUpdateProviders",
  "continueThreadsAfterServerUpdate",
  "keepAwakeWhileAgentsWork",
  "enableAgentBrowserAccess",
  "speechProjectCustomWords",
  "defaultAutoPull",
  "defaultProjectScripts",
  "defaultModelSelection",
  "fallbackModelSelection",
  "defaultRuntimeMode",
  "defaultThreadEnvMode",
  "newWorktreesStartFromOrigin",
  "worktreeSubmodules",
  "sidebarAutoSettleAfterDays",
  "sidebarAutoSettleKeepPullRequests",
  "sidebarAutoSettleOnMerge",
  "idleCompaction",
  "snoozePresets",
  "hiddenThreadTags",
  "hideTaggedThreads",
  "threadGroupsEnabled",
  "promptSuggestionsEnabled",
  "backgroundCompactionEnabled",
  "disabledAgentMcpServers",
  "disabledSkills",
  "backgroundActivity",
  "defaultTheme",
  "defaultThemeSetAt",
  "defaultAppearance",
  "defaultAppearanceSetAt",
  "defaultSidebarRowLayout",
  "defaultSidebarRowLayoutSetAt",
  "addProjectBaseDirectory",
  "ghqCloneLayout",
  "textGenerationModelSelection",
  "threadTitleInstructions",
  "branchNamingMode",
  "branchNamePrefix",
  "branchNameInstructions",
  "removeAgentCreditsOnMerge",
  "sourceControlWritingStyle",
  "sourceControlWriterModelSelection",
  "reviewGuidesEnabled",
  "reviewGuideModelSelection",
  "reviewGuideInstructions",
  "pullRequestMergeMethod",
  "offeredSourceControlProviders",
  "favorites",
  "providerModelPreferences",
  "usageHistoryRetentionDays",
  "usagePriceOverrides",
  "usageModelAliases",
] as const satisfies ReadonlyArray<keyof ServerSettings & keyof ServerSettingsPatch>;

/** Client settings about this installation or device rather than a preference. */
const KEPT_CLIENT_SETTINGS: ReadonlySet<string> = new Set([
  "onboardingCompletedAt",
  "githubStarPromptDismissed",
  "labsWarningAccepted",
  "loadBalancingEnabled",
  "loadBalancingWeights",
  "browserProfiles",
  "browserDefaultProfileId",
  "voiceMicrophone",
  "voiceMicrophones",
  // T3 Code may be running and hold the same global shortcut.
  "snapShotEnabled",
  "snapShotShortcut",
  "sidebarProjectGroupingOverrides",
]);

const LOGIN_FOLDER_NAME = /home|dir/i;
const SECRET_NAME = /key|token|secret|passw|auth|credential|cookie|session/i;

/** What earlier imports brought. A value the user has since reset or removed does not come back. */
export const ImportRecord = Schema.Struct({
  settings: Schema.Array(Schema.String),
  clientSettings: Schema.Array(Schema.String),
  keybindings: Schema.Array(Schema.String),
  accounts: Schema.Array(Schema.String),
  themes: Schema.Array(Schema.String),
});
export type ImportRecord = typeof ImportRecord.Type;
export const EMPTY_IMPORT_RECORD: ImportRecord = {
  settings: [],
  clientSettings: [],
  keybindings: [],
  accounts: [],
  themes: [],
};

const encodeServerSettings = Schema.encodeSync(ServerSettings);
const decodeServerSettings = Schema.decodeUnknownExit(ServerSettings);
const decodeClientSettings = Schema.decodeUnknownExit(ClientSettingsSchema);
const encodeClientSettings = Schema.encodeSync(ClientSettingsSchema);
const decodeKeybindingRule = Schema.decodeUnknownOption(KeybindingRule);

const asRecord = (value: unknown): Record<string, unknown> =>
  Predicate.isObject(value) && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const DEFAULTS = asRecord(encodeServerSettings(DEFAULT_SERVER_SETTINGS));
const CLIENT_DEFAULTS = asRecord(encodeClientSettings(DEFAULT_CLIENT_SETTINGS));

/** One value this build cannot read must not cost the others. */
const decodeSetting = (key: string, value: unknown) =>
  Exit.match(decodeServerSettings({ [key]: value }), {
    onFailure: () => undefined,
    onSuccess: (settings) => settings,
  });

export interface AccountToAdd {
  readonly instanceId: ProviderInstanceId;
  readonly instance: ProviderInstanceConfig;
  readonly needsSignIn: boolean;
}

/**
 * An account as an entry: secrets are cleared, and anything that points into T3 Code's own folder
 * is dropped. An extra account that loses its login folder, or its key without having a folder,
 * would silently use the default login, so it starts turned off.
 */
function accountEntry(
  instanceId: ProviderInstanceId,
  source: ProviderInstanceConfig,
  t3CodeHome: string,
  homeDirectory: string,
): AccountToAdd {
  let needsSignIn = false;
  const cleared = mapSettingsSecrets(
    { ...DEFAULT_SERVER_SETTINGS, providerInstances: { [instanceId]: source } },
    (secret) => {
      if (!secret.sensitive) return { value: secret.value, redacted: false };
      if (secret.redacted || secret.value !== "") needsSignIn = true;
      return { value: "", redacted: false };
    },
  ).providerInstances[instanceId]!;
  const inT3Code = (value: unknown) =>
    typeof value === "string" &&
    value !== "" &&
    isSameOrInsideProjectPath(t3CodeHome, expandHomePath(value, homeDirectory));
  let lostFolder = false;
  const config = asRecord(cleared.config);
  const keptConfig = Object.fromEntries(
    Object.entries(config).flatMap(([key, value]) => {
      if (inT3Code(value)) {
        if (LOGIN_FOLDER_NAME.test(key)) lostFolder = true;
        return [];
      }
      // A reference names a secret provider that is not copied.
      if (isSecretReference(value)) {
        needsSignIn = true;
        return [];
      }
      return [[key, value]];
    }),
  );
  const environment = cleared.environment?.flatMap((variable) => {
    if (inT3Code(variable.value)) {
      lostFolder = true;
      return [];
    }
    const plain = !variable.sensitive && typeof variable.value === "string";
    if (plain && (variable.value === "" || !SECRET_NAME.test(variable.name))) return [variable];
    needsSignIn = true;
    return [{ name: variable.name, value: "", sensitive: true }];
  });
  const { accountSetup: _setup, ...rest } = cleared;
  const settingsLeft = [
    ...Object.entries(keptConfig),
    ...(environment ?? []).map(({ name, value }) => [name, value] as const),
  ];
  const hasFolder = settingsLeft.some(
    ([name, value]) => LOGIN_FOLDER_NAME.test(name) && typeof value === "string" && value !== "",
  );
  const usesDefaultLogin =
    lostFolder ||
    (needsSignIn && !hasFolder && instanceId !== defaultInstanceIdForDriver(source.driver));
  return {
    instanceId,
    needsSignIn: needsSignIn || lostFolder,
    instance: {
      ...rest,
      ...(source.config === undefined ? {} : { config: keptConfig }),
      ...(environment === undefined ? {} : { environment }),
      ...(usesDefaultLogin ? { enabled: false } : {}),
    },
  };
}

/**
 * What to change so Concordia gains T3 Code's settings. A value Concordia has set itself wins, and
 * so does its default once an import has brought that setting before.
 */
export function mergeServerSettings(input: {
  readonly t3Code: unknown;
  readonly current: ServerSettings;
  readonly record: ImportRecord;
  readonly t3CodeHome: string;
  readonly homeDirectory: string;
  /** Concordia's project for each T3 Code project that has one. */
  readonly projectIds: ReadonlyMap<string, ProjectId>;
  readonly isLocked: (key: string) => boolean;
}) {
  const source = asRecord(input.t3Code);
  const current = asRecord(encodeServerSettings(input.current));
  const patch: Record<string, unknown> = {};
  const settings: Array<string> = [];
  for (const key of COPIED_SETTINGS) {
    if (!(key in source) || input.record.settings.includes(key) || input.isLocked(key)) continue;
    const decoded = decodeSetting(key, source[key]);
    if (decoded === undefined) continue;
    const theirs = asRecord(encodeServerSettings(decoded))[key];
    if (Equal.equals(theirs, DEFAULTS[key]) || !Equal.equals(current[key], DEFAULTS[key])) continue;
    patch[key] = decoded[key];
    settings.push(key);
  }

  const overrides = decodeSetting("projectSettingsOverrides", source.projectSettingsOverrides);
  const projectOverrides: Record<string, unknown> = {};
  for (const [id, entry] of Object.entries(overrides?.projectSettingsOverrides ?? {})) {
    const projectId = input.projectIds.get(id);
    const recordKey = `projectSettingsOverrides.${id}`;
    if (projectId === undefined || input.record.settings.includes(recordKey)) continue;
    if (input.isLocked("projectSettingsOverrides")) continue;
    if (input.current.projectSettingsOverrides[projectId] !== undefined) continue;
    // MCP servers can hold logins, and worktree cleanup deletes folders T3 Code may still use.
    const { mcpServers: _servers, worktreeCleanup: _cleanup, ...kept } = asRecord(entry);
    if (Object.keys(kept).length === 0) continue;
    projectOverrides[projectId] = kept;
    settings.push(recordKey);
  }
  if (Object.keys(projectOverrides).length > 0) patch.projectSettingsOverrides = projectOverrides;

  const accounts: Array<AccountToAdd> = [];
  for (const [id, raw] of Object.entries(asRecord(source.providerInstances))) {
    if (input.record.accounts.includes(id) || input.isLocked("providerInstances")) continue;
    const instance = Object.entries(
      decodeSetting("providerInstances", { [id]: raw })?.providerInstances ?? {},
    )[0]?.[1];
    if (instance === undefined) continue;
    const instanceId = ProviderInstanceId.make(id);
    if (Object.hasOwn(input.current.providerInstances, instanceId)) continue;
    accounts.push(accountEntry(instanceId, instance, input.t3CodeHome, input.homeDirectory));
  }
  return { patch: patch as ServerSettingsPatch, settings, accounts };
}

/** The desktop app's own settings that differ from the defaults, for the client to merge. */
export function copiedClientSettings(t3Code: unknown, record: ImportRecord) {
  const document = asRecord(t3Code);
  const source = asRecord("settings" in document ? document.settings : document);
  const copied: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    if (KEPT_CLIENT_SETTINGS.has(key) || record.clientSettings.includes(key)) continue;
    if (!(key in CLIENT_DEFAULTS)) continue;
    const decoded = decodeClientSettings({ [key]: value });
    if (Exit.isFailure(decoded)) continue;
    const encoded = asRecord(encodeClientSettings(decoded.value))[key];
    if (!Equal.equals(encoded, CLIENT_DEFAULTS[key])) copied[key] = encoded;
  }
  return copied;
}

const ruleText = ({ key, command, when }: KeybindingRule) => JSON.stringify([key, command, when]);
const slotText = ({ key, when }: KeybindingRule) => JSON.stringify([key, when]);
const DEFAULT_RULES = new Set(DEFAULT_KEYBINDINGS.map(ruleText));

/**
 * Shortcuts are kept per command. The file also lists the defaults, so a command counts as changed
 * only when one of its rules is not a default. A key Concordia's user gave to something else stays.
 */
export function mergeKeybindings(input: {
  readonly t3Code: ReadonlyArray<unknown>;
  readonly current: ReadonlyArray<unknown>;
  readonly record: ImportRecord;
}) {
  const rules = (entries: ReadonlyArray<unknown>) =>
    entries.flatMap((entry) => Option.toArray(decodeKeybindingRule(entry)));
  const isCustom = (rule: KeybindingRule) => !DEFAULT_RULES.has(ruleText(rule));
  const current = rules(input.current);
  const changedHere = new Set<string>(current.filter(isCustom).map((rule) => rule.command));
  const usedHere = new Set(current.filter(isCustom).map(slotText));
  const added: Array<KeybindingRule> = [];
  const commands: Array<string> = [];
  for (const [command, theirs] of Map.groupBy(rules(input.t3Code), (rule) => rule.command)) {
    if (!theirs.some(isCustom) || changedHere.has(command)) continue;
    if (input.record.keybindings.includes(command)) continue;
    if (theirs.some((rule) => usedHere.has(slotText(rule)))) continue;
    added.push(...theirs);
    commands.push(command);
  }
  const replaced = new Set(commands);
  const kept = input.current.filter((entry) => {
    const rule = Option.getOrUndefined(decodeKeybindingRule(entry));
    return rule === undefined || !replaced.has(rule.command);
  });
  return { entries: [...kept, ...added], commands };
}
