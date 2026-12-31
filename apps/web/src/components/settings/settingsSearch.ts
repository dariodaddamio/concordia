import { HOSTED_APP_CHANNEL } from "~/branding";
import { isElectron } from "~/env";
import { isMacPlatform, isWindowsPlatform, normalizeSearchText } from "~/lib/utils";
import { STATIC_KEYBINDING_COMMANDS, type KeybindingCommand } from "@concordia/contracts";
import type { EnvironmentId } from "@concordia/contracts";
import type { EnvironmentConnectionPhase } from "@concordia/client-runtime/connection";
import {
  sourceControlClients,
  type SourceControlDefinition,
} from "@concordia/client-runtime/source-control-clients";
import { DEFAULT_KEYBINDINGS } from "@concordia/shared/keybindings";
import * as Schema from "effect/Schema";
import { mSource, msg, useMessages, type Msg } from "gt-react";
import { TYPOGRAPHY_ADVANCED_STORAGE_KEY } from "../../appearanceFonts";
import { writeLocalStorageValue } from "../../hooks/useLocalStorage";
import type { MessageResolver } from "../../i18n/messages";
import { commandLabel } from "./KeybindingsSettings.logic";
import type { ResolvedSettingsScope } from "./settingsScope";

export type SettingsPath =
  | "/settings/start"
  | "/settings/accounts"
  | "/settings/alerts"
  | "/settings/chats"
  | "/settings/look"
  | "/settings/code"
  | "/settings/computers"
  | "/settings/extras"
  | "/settings/general"
  | "/settings/keybindings"
  | "/settings/voice"
  | "/settings/browser"
  | "/settings/snap-shot"
  | "/settings/devices"
  | "/settings/scheduled-tasks"
  | "/settings/maintenance"
  | "/settings/diagnostics"
  | "/settings/labs"
  | "/settings/archived"
  | "/settings/about";

/**
 * Parts of a page that stay closed until they are opened. Each entry of the search index that
 * names one is found, linked and opened through it.
 */
export const SETTINGS_FOLDS = {
  "limits-in-detail": { to: "/settings/accounts", title: msg("Limits in detail") },
  "updates-and-checks": { to: "/settings/accounts", title: msg("Updates and checks") },
  "account-tools": { to: "/settings/accounts", title: msg("Tools") },
  "account-secrets": { to: "/settings/accounts", title: msg("Secrets") },
  notifications: { to: "/settings/alerts", title: msg("Notifications") },
  confirmations: { to: "/settings/alerts", title: msg("Ask before I lose something") },
  "screen-reader": { to: "/settings/alerts", title: msg("Screen reader") },
  "auto-settle": { to: "/settings/chats", title: msg("Tidy up finished chats") },
  "reading-chats": { to: "/settings/chats", title: msg("How chats read") },
  "writing-messages": { to: "/settings/chats", title: msg("Writing messages") },
  "text-generation": { to: "/settings/chats", title: msg("Models and names") },
  "snooze-and-projects": { to: "/settings/chats", title: msg("Snooze and new projects") },
  themes: { to: "/settings/look", title: msg("Themes") },
  typography: { to: "/settings/look", title: msg("Fonts") },
  "chat-details": { to: "/settings/look", title: msg("Chat details") },
  sidebar: { to: "/settings/look", title: msg("Sidebar") },
  diffs: { to: "/settings/look", title: msg("Diffs") },
  "panels-and-windows": { to: "/settings/look", title: msg("Panels and windows") },
  "your-projects": { to: "/settings/code", title: msg("Your projects") },
  "hosts-and-accounts": { to: "/settings/code", title: msg("Hosts and accounts") },
  "commit-writing": { to: "/settings/code", title: msg("Commit and pull request writing") },
  merging: { to: "/settings/code", title: msg("Merging") },
  worktrees: { to: "/settings/code", title: msg("Worktrees") },
  "issues-and-reviews": { to: "/settings/code", title: msg("Issues and reviews") },
  "reaching-this-computer": {
    to: "/settings/computers",
    title: msg("How other devices reach this computer"),
  },
  "network-details": { to: "/settings/computers", title: msg("Network details") },
} as const satisfies Record<string, { readonly to: SettingsPath; readonly title: string }>;

export type SettingsFoldId = keyof typeof SETTINGS_FOLDS;

export type SettingsSearchScope =
  | "environment"
  | "environment-defaults"
  | "project-defaults"
  | "project"
  | "checkout";

export interface SettingsSearchItem {
  readonly id: string;
  readonly title: string | Msg;
  readonly to: SettingsPath;
  /** The closed part of the page that holds this setting; a jump to it opens that part. */
  readonly fold?: SettingsFoldId;
  readonly targetId?: string;
  readonly keybindingCommand?: KeybindingCommand;
  readonly searchTerms?: ReadonlyArray<string | Msg>;
  readonly scope?: SettingsSearchScope;
  readonly desktopOnly?: boolean;
  readonly macOnly?: boolean;
  readonly windowsOnly?: boolean;
  readonly releaseChannelOnly?: boolean;
  readonly secretProvidersOnly?: boolean;
  /** Shown when Tools is available on a connected environment. */
  readonly mcpGatewayOnly?: boolean;
  readonly environmentOnly?: boolean;
  readonly providerSettingsOnly?: boolean;
  readonly localBackendManagementOnly?: boolean;
  readonly localEnvironmentOnly?: boolean;
  readonly primaryEnvironmentOnly?: boolean;
  readonly wslAvailableOnly?: boolean;
  readonly peerLinksOnly?: boolean;
  readonly fastWorktreeCheckoutOnly?: boolean;
  readonly fileSearchRulesOnly?: boolean;
  readonly textGeneratorsOnly?: boolean;
  readonly secondary?: boolean;
  readonly requiresThreadAutoSettlement?: boolean;
}

export interface SettingsSearchAvailability {
  readonly localEnvironmentDisabled?: boolean;
  readonly hasEnvironment: boolean;
  readonly hasProviderSettingsEnvironment: boolean;
  readonly canManageLocalBackend: boolean;
  readonly isWslSettingsRowVisible: boolean;
  readonly hasThreadAutoSettlement: boolean;
  readonly hasPeerLinkHost?: boolean;
  readonly hasFastWorktreeCheckoutEnvironment?: boolean;
  readonly hasFileSearchRulesEnvironment?: boolean;
  /** An environment without a provider allow-list, which hides text generators. */
  readonly hasTextGeneratorsEnvironment?: boolean;
  readonly hasPrimaryEnvironment?: boolean;
  readonly hasSecretProvidersEnvironment?: boolean;
  readonly hasMcpGatewayEnvironment?: boolean;
}

export const SETTINGS_SECTION_LABELS: Readonly<Record<SettingsPath, string>> = {
  "/settings/start": msg("Start here"),
  "/settings/accounts": msg("Accounts & limits"),
  "/settings/alerts": msg("Questions & alerts"),
  "/settings/chats": msg("Chats"),
  "/settings/look": msg("Look"),
  "/settings/code": msg("Projects & code"),
  "/settings/computers": msg("Phone & computers"),
  "/settings/extras": msg("Extras"),
  "/settings/general": msg("Keyboard & general"),
  "/settings/keybindings": msg("Keybindings"),
  "/settings/voice": msg("Voice"),
  "/settings/browser": msg("Browser"),
  "/settings/snap-shot": msg("SnapShots"),
  "/settings/devices": msg("Devices"),
  "/settings/scheduled-tasks": msg("Scheduled tasks"),
  "/settings/maintenance": msg("Maintenance"),
  "/settings/diagnostics": msg("Diagnostics"),
  "/settings/labs": msg("Labs"),
  "/settings/archived": msg("Archive"),
  "/settings/about": msg("About"),
};

/** The sidebar, top to bottom. */
export const SETTINGS_PAGES = [
  "/settings/start",
  "/settings/accounts",
  "/settings/alerts",
  "/settings/chats",
  "/settings/look",
  "/settings/code",
  "/settings/computers",
  "/settings/extras",
  "/settings/general",
] as const satisfies ReadonlyArray<SettingsPath>;

/** Set apart below the pages, under Advanced, which stays closed until it is opened. */
export const SETTINGS_ADVANCED_PAGES = [
  "/settings/maintenance",
  "/settings/labs",
  "/settings/archived",
  "/settings/about",
] as const satisfies ReadonlyArray<SettingsPath>;

/** Pages behind a row of another page. The sidebar marks the page that links to them. */
export const SETTINGS_DETAIL_PAGE_PARENTS: Readonly<Record<string, SettingsPath>> = {
  "/settings/voice": "/settings/extras",
  "/settings/browser": "/settings/extras",
  "/settings/snap-shot": "/settings/extras",
  "/settings/devices": "/settings/extras",
  "/settings/scheduled-tasks": "/settings/extras",
  "/settings/keybindings": "/settings/general",
  "/settings/diagnostics": "/settings/maintenance",
  "/settings/open-source-licenses": "/settings/about",
};

export function keybindingSearchAnchorId<Command extends KeybindingCommand>(command: Command) {
  return `keybinding-${command}` as const;
}

const untranslated = ((message) => message) as MessageResolver;

const KEYBINDING_SEARCH_ITEMS = STATIC_KEYBINDING_COMMANDS.toSorted((left, right) =>
  commandLabel(left).localeCompare(commandLabel(right)),
).map((command) => {
  const defaultKeys = DEFAULT_KEYBINDINGS.filter((binding) => binding.command === command).map(
    (binding) => binding.key,
  );
  return {
    id: keybindingSearchAnchorId(command),
    title: commandLabel(command, untranslated),
    to: "/settings/keybindings" as const,
    keybindingCommand: command,
    searchTerms: [command, ...defaultKeys],
    secondary: true,
  };
});

export function sourceControlHostSettingsSearchId(kind: string) {
  return `source-control-host-${kind}` as const;
}

/** Each host's own settings: its accounts and token, or the fields of its settings form. */
function sourceControlHostSearchItems(
  definitions: ReadonlyArray<SourceControlDefinition>,
): ReadonlyArray<
  SettingsSearchItem & { readonly id: ReturnType<typeof sourceControlHostSettingsSearchId> }
> {
  return definitions.flatMap((definition) => {
    if (!definition.settings) return [];
    const names = [definition.label, ...(definition.searchKeywords ?? [])].join(" ");
    const { credentials } = definition;
    return [
      {
        id: sourceControlHostSettingsSearchId(definition.kind),
        title: credentials
          ? msg`${{ label: definition.label }} accounts and token`
          : msg`${{ label: definition.label }} credentials`,
        to: "/settings/code" as const,
        fold: "hosts-and-accounts" as const,
        searchTerms: [
          credentials
            ? `${names} ${credentials.cliName} account login user host switch multiple accounts disable sign in token personal access token pat api key credential${credentials.accountRules ? " owner organization org work company per repository" : ""}`
            : `${names} ${Object.keys(definition.settings.fields).join(" ")} token credentials sign in`,
        ],
        environmentOnly: true,
        scope: "environment-defaults" as const,
      },
    ];
  });
}

/** For settings that apply to every host. */
const SOURCE_CONTROL_HOST_LABELS = sourceControlClients.definitions
  .map((definition) => definition.label)
  .join(" ");
const SOURCE_CONTROL_HOST_TERMS = sourceControlClients.definitions
  .flatMap((definition) => [definition.label, ...(definition.searchKeywords ?? [])])
  .join(" ");

const SETTINGS_SEARCH_ITEMS = [
  {
    id: "storage-worktree-keep-when",
    targetId: "storage-worktrees",
    title: msg("Keep worktrees with local changes"),
    to: "/settings/code",
    fold: "worktrees",
    scope: "project-defaults",
    searchTerms: [
      msg(
        "any local files uncommitted changes edited tracked files ignored env build output cleanup",
      ),
    ],
  },
  {
    id: "storage-delete-now",
    title: msg("Delete now"),
    to: "/settings/maintenance",
    scope: "environment-defaults",
    searchTerms: [msg("storage cleanup run now results report removed kept failed")],
  },
  {
    id: "storage-worktrees",
    title: msg("Worktree cleanup"),
    to: "/settings/code",
    fold: "worktrees",
    scope: "project-defaults",
    searchTerms: [
      msg("Automatic worktree cleanup"),
      msg("Delete worktrees with deleted chats"),
      msg("Delete merged worktrees"),
      msg("Delete inactive worktrees"),
      msg("Delete settled worktrees"),
      msg("Delete unchanged worktrees"),
      msg(
        "disk storage automatic delete deleted archived chats old inactive merged settled unchanged worktrees retention days project inherit off custom",
      ),
    ],
  },
  {
    id: "storage-worktrees-location",
    title: msg("Worktree location"),
    to: "/settings/code",
    fold: "worktrees",
    scope: "environment-defaults",
    searchTerms: [
      msg({ context: "settings section about creating worktrees" })`Creation`,
      msg("worktree location folder directory path drive external disk"),
    ],
  },
  {
    id: "storage-artifacts",
    title: msg("Artifacts and logs"),
    to: "/settings/maintenance",
    scope: "environment-defaults",
    searchTerms: [
      msg(
        "disk storage delete old browser artifacts screenshots captures rotated logs cleanup retention",
      ),
    ],
  },
  {
    id: "project-defaults",
    title: msg("Project defaults and overrides"),
    to: "/settings/chats",
    scope: "project-defaults",
    searchTerms: [msg("model workspace environments projects inheritance checkout")],
  },
  {
    id: "project-overview",
    title: msg("Project overview"),
    to: "/settings/code",
    scope: "project",
    fold: "your-projects",
    searchTerms: [
      msg("Pin"),
      msg("Pinned projects come first in project pickers."),
      msg("name icon emoji image checkout remove delete"),
    ],
  },
  {
    id: "project-issue-decisions",
    title: msg("Show issues that need a decision"),
    to: "/settings/code",
    scope: "project",
    fold: "your-projects",
    searchTerms: [msg("github label inbox answer comment needs attention bell")],
  },
  {
    id: "default-model",
    title: msg("Default model"),
    to: "/settings/chats",
    scope: "project-defaults",
    searchTerms: [msg("new chat project provider reasoning effort")],
  },
  {
    id: "fallback-model",
    title: msg("Fallback model"),
    to: "/settings/chats",
    fold: "text-generation",
    scope: "environment-defaults",
    searchTerms: [msg("fallback agent provider out of usage new chats")],
    environmentOnly: true,
  },
  {
    id: "default-permissions",
    title: msg("Permissions"),
    to: "/settings/chats",
    scope: "project-defaults",
    searchTerms: [
      msg("new chat default runtime mode supervised approvals auto accept edits full access"),
    ],
  },
  {
    id: "color-scheme",
    title: msg("Color scheme"),
    to: "/settings/look",
    searchTerms: [msg("appearance light dark system mode")],
  },
  {
    id: "theme",
    title: msg("Themes"),
    to: "/settings/look",
    fold: "themes",
    searchTerms: [msg("appearance colors palette custom import")],
  },
  {
    // Prefixed because the slider control already owns the `appearance-contrast` id.
    id: "setting-appearance-contrast",
    title: msg("Contrast"),
    to: "/settings/look",
    fold: "themes",
    searchTerms: [msg("colors borders interface")],
  },
  {
    // Prefixed because the slider control already owns the `glass-opacity` id.
    id: "setting-glass-opacity",
    title: msg("Glass opacity"),
    to: "/settings/look",
    fold: "themes",
    searchTerms: [msg("transparent transparency solid menus dialogs composer")],
  },
  {
    id: "diff-color-scheme",
    title: msg("Diff colors"),
    to: "/settings/look",
    fold: "diffs",
    searchTerms: [
      msg("red green blue orange additions deletions changes counts palette colorblind"),
    ],
  },
  {
    id: "chat-width",
    title: msg("Chat width"),
    to: "/settings/look",
    searchTerms: [msg("wide full width column layout messages composer monitor")],
  },
  {
    id: "html-preview-width",
    title: msg("HTML preview width"),
    to: "/settings/look",
    fold: "chat-details",
    searchTerms: [msg("wide full width inline page render chart dashboard artifact centered")],
  },
  {
    id: "thread-details-items",
    title: msg("Chat details"),
    to: "/settings/look",
    fold: "chat-details",
    searchTerms: [
      msg(
        "customize show hide panel card environment editor scripts branch pull request git changes servers automations lineage usage limits 5 hour weekly quota tokens context window",
      ),
    ],
  },
  {
    id: "sidebar-row-layout",
    title: msg("Sidebar chat rows"),
    to: "/settings/look",
    fold: "sidebar",
    searchTerms: [
      msg(
        "customize layout sidebar chat row card line branch worktree environment machine project pull request issues terminals agents hide move",
      ),
    ],
  },
  {
    id: "effort-display",
    title: msg("Effort display"),
    to: "/settings/look",
    fold: "chat-details",
    searchTerms: [msg("reasoning effort thinking bars graph word label level composer")],
  },
  {
    id: "math-rendering",
    title: msg("Render math"),
    to: "/settings/look",
    fold: "chat-details",
    searchTerms: [msg("latex tex katex equations formulas markdown")],
  },
  {
    id: "panel-animations",
    title: msg("Panel animations"),
    to: "/settings/look",
    fold: "panels-and-windows",
  },
  {
    id: "environment-identification",
    title: msg("Environment identification"),
    to: "/settings/look",
    fold: "panels-and-windows",
    searchTerms: [msg("dev nightly latest channel artwork pill label hide none")],
  },
  {
    id: "interface-font",
    title: msg("Interface font"),
    to: "/settings/look",
    fold: "typography",
    searchTerms: [msg("typography family size system sans")],
  },
  {
    id: "prompt-font",
    title: msg("Prompt font"),
    to: "/settings/look",
    fold: "typography",
    searchTerms: [msg("typography family size composer input")],
  },
  {
    id: "code-font",
    title: msg("Code font"),
    to: "/settings/look",
    fold: "typography",
    searchTerms: [msg("typography family size monospace code blocks diffs file previews")],
  },
  {
    id: "terminal-font",
    title: msg("Terminal font"),
    to: "/settings/look",
    fold: "typography",
    searchTerms: [msg("typography family size monospace output")],
  },
  {
    id: "separate-fonts",
    title: msg("Separate fonts"),
    to: "/settings/look",
    fold: "typography",
    searchTerms: [msg("typography advanced prompt code terminal font family size individually")],
  },
  {
    id: "font-smoothing",
    title: msg("Font smoothing"),
    to: "/settings/look",
    fold: "typography",
    searchTerms: [msg("typography text grayscale anti aliasing macos thin")],
    macOnly: true,
  },
  {
    id: "word-wrap",
    title: msg("Word wrap"),
    to: "/settings/look",
    fold: "typography",
    searchTerms: [msg("long lines code blocks diffs file previews")],
  },
  {
    id: "composer-context",
    title: msg("Composer context"),
    to: "/settings/look",
    fold: "chat-details",
  },
  {
    id: "shared-panel-width",
    title: msg("Shared panel width"),
    to: "/settings/look",
    fold: "panels-and-windows",
    searchTerms: [msg("right side panel diff changes browser resize size every all chats")],
  },
  {
    id: "project-grouping",
    title: msg("Project grouping"),
    to: "/settings/look",
    fold: "sidebar",
    searchTerms: [msg("combine matching repositories environments sidebar")],
  },
  {
    id: "navigation-entries",
    title: msg("Navigation entries"),
    to: "/settings/look",
    fold: "sidebar",
    searchTerms: [msg("hide show sidebar tabs pull requests issues usage")],
  },
  {
    id: "project-order",
    title: msg("Project order"),
    to: "/settings/look",
    fold: "sidebar",
    searchTerms: [msg("sort projects sidebar manual created recent")],
  },
  {
    id: "snooze-options",
    title: msg("Snooze options"),
    to: "/settings/chats",
    fold: "snooze-and-projects",
    searchTerms: [msg("snooze presets times later tonight tomorrow next week remind")],
    environmentOnly: true,
    scope: "environment-defaults",
  },
  {
    id: "cloud-agent-monitor",
    title: msg("Tell chats about their cloud agents"),
    to: "/settings/accounts",
    searchTerms: [msg("claude cloud agent monitor wake finished failed stuck notify")],
  },
  {
    id: "snooze-limited-threads",
    title: msg("Snooze until limits reset"),
    to: "/settings/accounts",
    fold: "limits-in-detail",
    searchTerms: [msg("usage quota rate limit reset wake recover continue")],
  },
  {
    id: "auto-resume-limited-threads",
    title: msg("Resume after usage limits"),
    to: "/settings/accounts",
    fold: "limits-in-detail",
    searchTerms: [msg("usage quota rate limit reset recover continue")],
  },
  {
    id: "working-shelf",
    title: msg("Working section"),
    to: "/settings/look",
    fold: "sidebar",
    searchTerms: [msg("hide fold running monitoring chats inbox sidebar shelf")],
  },
  {
    id: "chat-shortcut-numbers",
    title: msg("Chat shortcut numbers"),
    to: "/settings/look",
    fold: "sidebar",
    searchTerms: [msg("jump hints badges ctrl cmd hold 1-9 sidebar keyboard")],
  },
  {
    id: "boring-sidebar",
    title: msg("Boring sidebar (group by project)"),
    to: "/settings/look",
    fold: "sidebar",
    searchTerms: [msg("beta folders project tree classic sidebar")],
  },
  {
    id: "thread-groups",
    title: msg("Chat groups"),
    to: "/settings/look",
    fold: "sidebar",
    scope: "environment-defaults",
    searchTerms: [
      msg(
        "beta group related chats sidebar machines add to group move to group organize by topic projects forks subagents",
      ),
    ],
  },
  {
    id: "thread-group-tint",
    title: msg("Group color background"),
    to: "/settings/look",
    fold: "sidebar",
    searchTerms: [msg("beta chat group tint colour background highlight sidebar")],
  },
  {
    id: "boring-sidebar-multiline",
    title: msg("Two-line folder rows"),
    to: "/settings/look",
    fold: "sidebar",
    // Shown inside the boring sidebar row only while it is on, so search lands on the parent.
    targetId: "boring-sidebar",
    searchTerms: [msg("beta boring sidebar folder rows multiline branch pull request details")],
  },
  {
    id: "broadcast-mode",
    title: msg("Broadcast mode"),
    to: "/settings/labs",
    searchTerms: [msg("streaming screen sharing privacy secrets")],
  },
  {
    id: "thread-popout-windows",
    title: msg("Chat pop-out windows"),
    to: "/settings/labs",
    searchTerms: [msg("beta popout pop out detach floating standalone chat window")],
    desktopOnly: true,
  },

  {
    id: "open-threads-at-last-user-message",
    title: msg("Open chats at your last message"),
    to: "/settings/chats",
    fold: "reading-chats",
    searchTerms: [msg("scroll position anchor jump bottom end last message reply start reading")],
  },
  {
    id: "tool-call-visibility",
    title: msg("Tool calls in chat"),
    to: "/settings/chats",
    fold: "reading-chats",
    searchTerms: [
      msg(
        "hide tool calls commands edits searches work log activity quiet chat zen final answers only",
      ),
    ],
  },
  {
    id: "screen-reader-announcements",
    title: msg("Screen reader announcements"),
    to: "/settings/alerts",
    fold: "screen-reader",
    searchTerms: [
      msg(
        "accessibility a11y screen reader nvda jaws voiceover orca narrator speech announce read aloud messages activity steps",
      ),
    ],
  },
  {
    id: "screen-reader-window-title",
    title: msg("Screen reader window title"),
    to: "/settings/alerts",
    fold: "screen-reader",
    searchTerms: [
      msg(
        "accessibility a11y screen reader nvda jaws voiceover orca narrator window title tab title alt tab taskbar chat status order working approval",
      ),
    ],
  },
  {
    id: "guest-links",
    title: msg("Guest links"),
    to: "/settings/computers",
    fold: "network-details",
    scope: "environment-defaults",
    searchTerms: [msg("beta share guest invite link teammate watch")],
  },
  {
    id: "workflows-beta",
    title: msg("Workflows"),
    to: "/settings/labs",
    scope: "environment-defaults",
    searchTerms: [msg("beta workflow durable runs automation steps schedule webhook folder")],
  },
  {
    id: "workflow-skipped-runs",
    title: msg("Skipped runs kept"),
    to: "/settings/labs",
    // Shown only while workflows are on, so search lands on the switch that turns them on.
    targetId: "workflows-beta",
    scope: "environment-defaults",
    searchTerms: [msg("workflow history retention delete old skipped runs webhook")],
  },
  {
    id: "background-compaction-beta",
    title: msg("Background compaction"),
    to: "/settings/accounts",
    fold: "limits-in-detail",
    scope: "environment-defaults",
    searchTerms: [
      msg("beta compact compaction context window summarize pause codex claude pi opencode"),
    ],
  },
  {
    id: "mcp-gateway-beta",
    title: msg("MCP gateway"),
    to: "/settings/accounts",
    fold: "account-tools",
    scope: "environment-defaults",
    searchTerms: [msg("beta mcp server gateway sign in oauth token claude codex connector proxy")],
  },
  {
    id: "simlock-hosts",
    title: msg("Simlock device hosts (alpha)"),
    to: "/settings/labs",
    scope: "environment-defaults",
    searchTerms: [
      msg("beta alpha simlock callstack simulator emulator ios android pool lease gateway"),
    ],
  },
  {
    id: "worktree-fast-checkout",
    title: msg("Fast worktree checkout"),
    to: "/settings/labs",
    scope: "environment",
    fastWorktreeCheckoutOnly: true,
    searchTerms: [msg("beta fast worktree checkout clone apfs copy-on-write cache macos speed")],
  },
  {
    id: "voice-transcription-destination",
    title: msg("Transcribe with"),
    to: "/settings/voice",
    searchTerms: [
      msg(
        "send microphone audio dictation destination speech voice stt transcription environment machine consent privacy cloud OpenAI Grok OpenRouter",
      ),
    ],
  },
  {
    id: "read-aloud",
    title: msg("Read aloud"),
    to: "/settings/voice",
    searchTerms: [
      msg("tts text to speech speak read aloud Grok OpenRouter ElevenLabs voice playback"),
    ],
  },
  {
    id: "voice-microphone",
    title: msg("Microphone"),
    to: "/settings/voice",
    searchTerms: [msg("mic input audio device order priority preferred")],
  },
  {
    id: "dictation-shortcut-mode",
    title: msg("Dictation shortcut"),
    to: "/settings/voice",
    searchTerms: [msg("speech voice keyboard hotkey hold toggle auto")],
  },
  {
    id: "speech-language",
    title: msg("Transcription language"),
    to: "/settings/voice",
    searchTerms: [msg("speech voice translate english auto detect")],
  },
  {
    id: "speech-dictionary",
    title: msg("Dictionary"),
    to: "/settings/voice",
    searchTerms: [
      msg("Your dictionary"),
      msg("speech voice transcription vocabulary names glossary alias"),
    ],
  },
  {
    id: "speech-project-dictionary",
    title: msg("Project dictionary"),
    to: "/settings/voice",
    scope: "project-defaults",
    searchTerms: [
      msg("Shared dictionary"),
      msg("speech voice transcription vocabulary shared dictionary team environment glossary"),
    ],
  },
  {
    id: "speech-post-processing-model",
    title: msg("Cleanup model"),
    to: "/settings/voice",
    scope: "environment",
    searchTerms: [msg("speech voice transcript cleanup provider model post-processing")],
  },
  {
    id: "speech-correction-word",
    title: msg("Correction cue"),
    to: "/settings/voice",
    searchTerms: [msg("speech voice cleanup sorry scratch that fix mistake")],
  },
  {
    id: "speech-silence-filtering",
    title: msg("Silence filtering"),
    to: "/settings/voice",
    searchTerms: [msg("voice speech vad silero pauses noise")],
  },
  {
    id: "remove-filler-words",
    title: msg("Remove filler words"),
    to: "/settings/voice",
    searchTerms: [msg("voice speech transcription hesitation um uh cleanup")],
  },
  {
    id: "speech-post-processing",
    title: msg("Clean up transcripts"),
    to: "/settings/voice",
    searchTerms: [
      msg("Cleanup"),
      msg("speech transcription polish clean provider prompt post-processing"),
    ],
  },
  {
    id: "voice-raw-audio",
    title: msg("Raw audio"),
    to: "/settings/voice",
    searchTerms: [
      msg("Attach a recording instead of transcribing it when the model supports audio."),
    ],
  },
  {
    id: "speech-models",
    title: msg("Transcription models"),
    to: "/settings/voice",
    searchTerms: [
      msg(
        "speech voice stt download whisper parakeet canary moonshine accuracy speed benchmark languages",
      ),
    ],
  },
  {
    id: "speech-hardware",
    title: msg("Transcription hardware and model unloading"),
    to: "/settings/voice",
    searchTerms: [msg("speech voice stt advanced gpu cpu acceleration memory unload idle")],
  },
  {
    id: "speech-streaming",
    title: msg("Streaming transcription"),
    to: "/settings/voice",
    searchTerms: [
      msg("speech voice stt advanced native live preview batch after stopping slow lag"),
    ],
  },
  {
    id: "microphone-test",
    title: msg("Test microphone"),
    to: "/settings/voice",
    searchTerms: [msg("test mic audio playback loopback record input level")],
  },
  {
    id: "transcription-test",
    title: msg("Test model"),
    to: "/settings/voice",
    searchTerms: [msg("test voice speech model transcription recognition")],
  },
  {
    id: "auto-settle-inactive-threads",
    title: msg("Auto-settle inactive chats"),
    to: "/settings/chats",
    fold: "auto-settle",
    searchTerms: [msg("sidebar inactivity days no activity automatically")],
    requiresThreadAutoSettlement: true,
    scope: "project-defaults",
  },
  {
    id: "ask-in-question-box",
    title: msg("Ask for decisions in the question box"),
    to: "/settings/alerts",
    scope: "environment-defaults",
    searchTerms: [msg("agent questions decision card ask reply beside the chat")],
  },
  {
    id: "fresh-session-when-full",
    title: msg("Fresh session when the context is full"),
    to: "/settings/accounts",
    scope: "environment-defaults",
    searchTerms: [msg("context full handoff map compaction new session automatic")],
  },
  {
    id: "fresh-session-percent",
    title: msg("Context counts as full at"),
    to: "/settings/accounts",
    scope: "environment-defaults",
    searchTerms: [msg("context full percentage threshold limit window handoff map new session")],
  },
  {
    id: "fresh-session-tokens",
    title: msg("Context limit in tokens"),
    to: "/settings/accounts",
    scope: "environment-defaults",
    searchTerms: [
      msg("context full tokens limit 350000 1M large window handoff map new session off"),
    ],
  },
  {
    id: "compact-idle-threads",
    title: msg("Idle chats"),
    to: "/settings/accounts",
    fold: "limits-in-detail",
    scope: "environment-defaults",
    searchTerms: [
      msg(
        "claude compact idle chats compaction fresh session break cache tokens usage summary resume",
      ),
    ],
  },
  {
    id: "auto-settle-merged-threads",
    title: msg("Auto-settle merged chats"),
    to: "/settings/chats",
    fold: "auto-settle",
    searchTerms: [msg("pull request merge closed automatically sidebar")],
    requiresThreadAutoSettlement: true,
    scope: "project-defaults",
  },
  {
    id: "keep-threads-with-pull-requests",
    title: msg("Keep chats with a PR"),
    to: "/settings/chats",
    fold: "auto-settle",
    targetId: "auto-settle-inactive-threads",
    searchTerms: [msg("pull request inactivity auto-settle merge close sidebar")],
    requiresThreadAutoSettlement: true,
    scope: "project-defaults",
  },
  {
    id: "days-before-auto-settle",
    title: msg("Days of inactivity before auto-settle"),
    to: "/settings/chats",
    fold: "auto-settle",
    targetId: "auto-settle-inactive-threads",
    searchTerms: [msg("chat timeout activity sidebar")],
    requiresThreadAutoSettlement: true,
    scope: "project-defaults",
  },
  {
    id: "thread-notifications",
    title: msg("Chat notifications"),
    to: "/settings/alerts",
    fold: "notifications",
    searchTerms: [msg("notification sound alert completion input approval desktop")],
  },
  {
    id: "in-app-notifications",
    title: msg("In-app notifications"),
    to: "/settings/alerts",
    fold: "notifications",
    searchTerms: [msg("notification toast popup completion input approval failure")],
  },
  ...(isElectron
    ? [
        {
          id: "app-icon-status",
          title: msg("Status on the app icon"),
          to: "/settings/alerts",
          fold: "notifications",
          searchTerms: [msg("taskbar icon dot badge number color status")],
        } as const,
      ]
    : []),
  {
    id: "language",
    title: msg("Language"),
    to: "/settings/general",
    searchTerms: [
      msg(
        "locale translation english deutsch german español spanish français french português portuguese brasil brazilian chinese 中文 japanese 日本語 korean 한국어 russian русский swedish svenska sprache idioma langue 语言 言語 언어 язык",
      ),
    ],
  },
  {
    id: "usage-limits-show-used",
    title: msg("Show usage consumed"),
    to: "/settings/accounts",
    searchTerms: [msg("usage limits bars direction used remaining quota percent")],
  },
  {
    id: "time-format",
    title: msg("Time format"),
    to: "/settings/general",
    searchTerms: [msg("timestamp clock locale system browser os 12 hour 24 hour")],
  },
  {
    id: "response-streaming",
    title: msg("Response streaming"),
    to: "/settings/chats",
    fold: "reading-chats",
    scope: "project-defaults",
    searchTerms: [msg("output token paragraph buffered wait turn legacy")],
  },
  {
    id: "hide-whitespace-changes",
    title: msg("Hide whitespace changes"),
    to: "/settings/look",
    fold: "diffs",
    searchTerms: [msg("diff ignore spaces edits default")],
  },
  {
    id: "default-diff-file-state",
    title: msg("Default diff file state"),
    to: "/settings/look",
    fold: "diffs",
    searchTerms: [msg("collapsed expanded collapse expand files pull request pr code tab")],
  },
  {
    id: "diff-layout",
    title: msg("Diff layout"),
    to: "/settings/look",
    fold: "diffs",
    searchTerms: [msg("stacked split side by side unified inline view")],
  },
  {
    id: "proactive-panels",
    title: msg("Open subagents, pull requests, and changes panels proactively"),
    to: "/settings/look",
    fold: "diffs",
    searchTerms: [
      msg(
        "proactive automatically open subagents agents diff pull request pr right panel agent completion",
      ),
    ],
  },
  {
    id: "skills-in-slash-menu",
    title: msg("Show skills in slash menu"),
    to: "/settings/chats",
    fold: "writing-messages",
    searchTerms: [msg("command menu dollar $ slash /")],
  },
  {
    id: "composer-rich-text",
    title: msg("Rich text composer"),
    to: "/settings/chats",
    fold: "writing-messages",
    searchTerms: [msg("composer rich text tiptap bold italic markdown styled wysiwyg")],
  },
  {
    id: "send-shortcut",
    title: msg("Send shortcut"),
    to: "/settings/general",
    searchTerms: [msg("enter return command ctrl multiline prompt new line composer")],
  },
  {
    id: "resize-image-attachments",
    title: msg("Resize image attachments"),
    to: "/settings/chats",
    fold: "writing-messages",
    searchTerms: [
      msg("downscale scale 2000px original full resolution photo screenshot upload composer"),
    ],
  },
  {
    id: "follow-up-behavior",
    title: msg("Follow-up behavior"),
    to: "/settings/chats",
    searchTerms: [
      msg("Follow-ups"),
      msg("queue steer running turn send default behavior composer"),
    ],
  },
  {
    id: "side-thread-open-target",
    title: msg("Open subagents and side chats in"),
    to: "/settings/chats",
    fold: "reading-chats",
    searchTerms: [
      msg(
        "subagent side chat linked chat click right panel side panel main view command ctrl middle click",
      ),
    ],
  },
  {
    id: "provider-update-checks",
    title: msg("Provider update checks"),
    to: "/settings/accounts",
    fold: "updates-and-checks",
    searchTerms: [
      msg("installed cli versions newer available codex claude cursor grok fx kiro opencode"),
    ],
    scope: "environment-defaults",
  },
  {
    id: "continue-threads-after-server-update",
    title: msg("Continue chats after restarts"),
    to: "/settings/maintenance",
    scope: "project-defaults",
    searchTerms: [
      msg(
        "resume running active interrupted work restart reboot machine crash desktop update automatically",
      ),
    ],
  },
  {
    id: "keep-awake-while-agents-work",
    title: msg("Keep awake while agents work"),
    to: "/settings/maintenance",
    scope: "environment-defaults",
    searchTerms: [msg("caffeinate sleep prevent stay awake power laptop lid inhibit")],
  },
  {
    id: "background-activity",
    title: msg("Background activity"),
    to: "/settings/maintenance",
    scope: "environment-defaults",
    searchTerms: [
      msg(
        "balanced performance battery saver advanced git fetch provider health refresh host power monitor idle policy",
      ),
    ],
  },
  {
    id: "new-threads",
    title: msg("New chats"),
    to: "/settings/chats",
    scope: "project-defaults",
    searchTerms: [msg("default workspace mode draft local worktree")],
  },
  {
    id: "worktree-submodules",
    title: msg("Submodules"),
    to: "/settings/code",
    fold: "worktrees",
    scope: "project-defaults",
    searchTerms: [
      msg({ context: "settings section about creating worktrees" })`Creation`,
      msg("git submodule init recursive top-level none worktree concordia.json"),
    ],
  },
  {
    id: "start-from-origin",
    title: msg("Start from remote"),
    to: "/settings/code",
    fold: "worktrees",
    scope: "project-defaults",
    searchTerms: [
      msg({ context: "settings section about creating worktrees" })`Creation`,
      msg("new worktrees start remote origin latest fetched branch local"),
    ],
  },
  {
    id: "keep-out-of-file-search",
    title: msg("Keep out of Windows file search"),
    to: "/settings/code",
    scope: "project-defaults",
    fileSearchRulesOnly: true,
    searchTerms: [msg("SearchIndexer index indexing exclude folder slow processor performance")],
  },
  {
    id: "windows-antivirus",
    title: msg("Windows antivirus and computer load"),
    to: "/settings/code",
    scope: "project-defaults",
    fileSearchRulesOnly: true,
    searchTerms: ["Microsoft Defender", "Dev Drive", msg("Leave folders out of the scans")],
  },
  {
    id: "add-project-starts-in",
    title: msg("Add project starts in"),
    to: "/settings/chats",
    fold: "snooze-and-projects",
    scope: "environment-defaults",
    searchTerms: [msg("New projects"), msg("base directory folder browser path home")],
  },
  {
    id: "ghq-clone-layout",
    title: msg("Clone into host folders"),
    to: "/settings/chats",
    fold: "snooze-and-projects",
    scope: "environment-defaults",
    searchTerms: [
      msg("New projects"),
      msg("ghq clone destination host owner repository root layout"),
    ],
  },
  {
    id: "unpin-confirmation",
    title: msg("Unpin confirmation"),
    to: "/settings/alerts",
    fold: "confirmations",
    searchTerms: [msg("Confirmations"), msg("ask before chat pinned section")],
  },
  {
    id: "archive-confirmation",
    title: msg("Archive confirmation"),
    to: "/settings/alerts",
    fold: "confirmations",
    searchTerms: [msg("Confirmations"), msg("ask before chat second click inline action")],
  },
  {
    id: "delete-confirmation",
    title: msg("Delete confirmation"),
    to: "/settings/alerts",
    fold: "confirmations",
    searchTerms: [msg("Confirmations"), msg("ask before chat chat history")],
  },
  {
    id: "terminal-close-confirmation",
    title: msg("Terminal close confirmation"),
    to: "/settings/alerts",
    fold: "confirmations",
    searchTerms: [msg("Confirmations"), "ask before delete stop process shell console history"],
  },
  {
    id: "quit-confirmation",
    title: msg("Quit shortcut"),
    to: "/settings/general",
    searchTerms: [
      msg("Confirmations"),
      msg("confirmation desktop app exit direct hold double click press twice"),
    ],
    desktopOnly: true,
  },
  {
    id: "text-generation-model",
    title: msg("Text generation model"),
    to: "/settings/chats",
    fold: "text-generation",
    scope: "project-defaults",
    searchTerms: [msg("generated chat titles source control content default provider")],
  },
  {
    id: "tell-agents-time",
    title: msg("Tell agents the time"),
    to: "/settings/chats",
    fold: "writing-messages",
    scope: "environment-defaults",
    searchTerms: [msg("clock date timestamp time zone away pause night message sent agents know")],
  },
  {
    id: "prompt-suggestions",
    title: msg("Suggest next prompt"),
    to: "/settings/chats",
    fold: "writing-messages",
    scope: "environment-defaults",
    searchTerms: [
      msg(
        "tab complete autocomplete completion predict next prompt message claude codex ghost text",
      ),
    ],
  },
  {
    id: "thread-title-instructions",
    title: msg("Chat title instructions"),
    to: "/settings/chats",
    fold: "text-generation",
    scope: "project-defaults",
    searchTerms: [msg("generated chat titles prompt custom style naming rename regenerate")],
  },
  {
    id: "app-version",
    title: msg("Version"),
    to: "/settings/about",
    searchTerms: [msg("about check for updates download install upgrade release")],
  },
  {
    id: "update-track",
    title: msg("Update channel"),
    to: "/settings/about",
    searchTerms: [msg("release track stable early alpha beta nightly prerelease")],
    releaseChannelOnly: true,
  },
  {
    id: "cli-command",
    title: msg("concordia command"),
    to: "/settings/about",
    searchTerms: [msg("cli terminal shell path install command line")],
    desktopOnly: true,
  },
  {
    id: "send-feedback",
    title: msg("Send feedback"),
    to: "/settings/about",
    searchTerms: [msg("report a problem bug idea wish github issue screenshot log")],
  },
  {
    id: "welcome-page",
    title: msg("Welcome page"),
    to: "/settings/about",
    primaryEnvironmentOnly: true,
    searchTerms: [msg("onboarding setup first run getting started agents import projects")],
  },
  {
    id: "privacy-policy",
    title: msg("Privacy policy"),
    to: "/settings/about",
    searchTerms: [msg("Legal"), msg("telemetry analytics usage data tracking legal opt out")],
  },
  {
    id: "telemetry-export",
    title: msg("OpenTelemetry export"),
    to: "/settings/diagnostics",
    targetId: "telemetry-export",
    scope: "environment",
    searchTerms: [msg("OTel OTLP telemetry export endpoints logs traces metrics Grafana")],
  },
  {
    id: "diagnostics",
    title: msg("Diagnostics"),
    to: "/settings/maintenance",
    searchTerms: [
      msg("logs traces processes resource history failures spans cpu memory"),
      msg("Live Processes"),
      msg("Latest Failures"),
      msg("Most Common Failures"),
      msg("Slowest Spans"),
      msg("Top Span Names"),
      msg("Resource monitor"),
      msg("Host & collection"),
      msg("Resource timeline"),
      msg("Live process tree"),
      msg("Instrumented application I/O"),
    ],
  },
  {
    id: "open-source-licenses",
    title: msg("Open source licenses"),
    to: "/settings/about",
    searchTerms: [msg("Legal"), msg("Third-party notices")],
  },
  {
    id: "keybindings",
    title: msg("Keybindings"),
    to: "/settings/keybindings",
    searchTerms: [msg("keyboard shortcuts hotkeys commands bindings json")],
  },
  ...KEYBINDING_SEARCH_ITEMS,
  {
    id: "snap-shot-enabled",
    title: msg("SnapShots"),
    searchTerms: [msg("window capture screenshot")],
    to: "/settings/snap-shot",
  },
  {
    id: "snap-shot-accessibility",
    title: msg("Include app text"),
    to: "/settings/snap-shot",
    targetId: "snap-shot-enabled",
    searchTerms: [
      msg("capture accessibility data text UI structure elements privacy omit agent context"),
    ],
  },
  {
    id: "snap-shot-shortcut",
    title: msg("Capture shortcut"),
    to: "/settings/snap-shot",
    targetId: "snap-shot-enabled",
  },
  {
    id: "snap-shot-sound",
    title: msg("Capture sound"),
    to: "/settings/snap-shot",
    targetId: "snap-shot-enabled",
  },
  {
    id: "snap-shot-flash",
    title: msg("Capture flash"),
    to: "/settings/snap-shot",
    targetId: "snap-shot-enabled",
  },
  {
    id: "snap-shot-animations",
    title: msg("Capture animations"),
    to: "/settings/snap-shot",
    targetId: "snap-shot-enabled",
  },
  {
    id: "providers",
    title: msg("Providers"),
    to: "/settings/accounts",
    searchTerms: [
      msg("ChatGPT account"),
      msg(
        "agents cli codex claude cursor grok fx kiro opencode antigravity google sign in sign out install subscription instances authentication api key models configuration binary path config directory codex_home shadow home endpoint arguments environment variables display name accent color custom favorite hidden auto compact native sessions import resume",
      ),
    ],
  },
  {
    id: "found-accounts",
    title: msg("Found on this computer"),
    to: "/settings/accounts",
    searchTerms: [
      msg("accounts claude codex folders home use remove move recycle bin clean up tidy duplicate"),
    ],
    providerSettingsOnly: true,
  },
  {
    id: "account-switch",
    title: msg("At a usage limit"),
    to: "/settings/accounts",
    searchTerms: [
      msg(
        "go on with another account at a limit switch automatically order next account stand-in model return reset claude codex",
      ),
      msg("account role lead worker captain delegate hand over"),
    ],
    providerSettingsOnly: true,
  },
  {
    id: "usage-providers",
    title: msg("Usage providers"),
    to: "/settings/accounts",
    fold: "limits-in-detail",
    searchTerms: [
      msg(
        "usage sources CLIProxyAPI CLI proxy hub quota subscription limits management key add remove",
      ),
    ],
    providerSettingsOnly: true,
  },
  {
    id: "text-generators",
    title: msg("Text generators"),
    to: "/settings/accounts",
    fold: "account-tools",
    searchTerms: [
      msg(
        "model api api key openai openrouter anthropic ollama lm studio custom endpoint base url chat titles commit messages",
      ),
    ],
    providerSettingsOnly: true,
    textGeneratorsOnly: true,
  },
  {
    id: "provider-auto-update",
    title: msg("Automatically update provider CLIs"),
    to: "/settings/accounts",
    fold: "updates-and-checks",
    providerSettingsOnly: true,
  },
  {
    id: "provider-health-check-interval",
    title: msg("Health check interval"),
    to: "/settings/accounts",
    fold: "updates-and-checks",
    searchTerms: [
      msg("refresh availability versions auth state models background probes seconds off"),
    ],
    providerSettingsOnly: true,
  },
  {
    id: "scheduled-tasks",
    title: msg("Scheduled tasks"),
    to: "/settings/scheduled-tasks",
  },
  {
    id: "mcp-servers",
    title: msg("MCP servers"),
    to: "/settings/accounts",
    fold: "account-tools",
    scope: "environment",
    mcpGatewayOnly: true,
    // One entry: Found in your agents is hidden from connections that can't add servers.
    searchTerms: [
      msg("tools mcp server add edit remove sign in sign out oauth gateway connector token revoke"),
      msg("import mcp servers claude codex grok cursor kiro antigravity config"),
    ],
  },
  {
    id: "agent-browser-access",
    title: msg("Agent browser access"),
    to: "/settings/browser",
    scope: "project-defaults",
    searchTerms: [msg("allow disable enable open drive preview tools sessions project override")],
  },
  {
    id: "web-page-reading",
    title: msg("Read web pages as text"),
    to: "/settings/browser",
    targetId: "browser-agent-access",
    searchTerms: [msg("agents fetch public website markdown light browser memory robots")],
  },
  {
    id: "device-sources",
    title: msg("Device sources"),
    to: "/settings/devices",
    searchTerms: [
      msg(
        "device hosts ssh remote mac mini identity key connection eas expo cloud simlock pool gateway local simulators",
      ),
    ],
  },
  {
    id: "agent-device-access",
    title: msg("Agents can use devices"),
    to: "/settings/devices",
    targetId: "devices",
    searchTerms: [msg("allow simulator emulator ios android drive tools sessions")],
  },
  {
    id: "device-hub",
    title: msg("Use devices"),
    to: "/settings/devices",
    targetId: "devices",
    searchTerms: [msg("device hub simulator emulator ios android install start version")],
  },
  {
    id: "device-platform-support",
    title: msg("Local simulators"),
    to: "/settings/devices",
    targetId: "device-sources",
    searchTerms: [msg("simulator support xcode android studio sdk avd runtime")],
  },
  {
    id: "browser-profiles",
    title: msg("Browser profiles"),
    to: "/settings/browser",
    targetId: "browser",
    searchTerms: [msg("Browsing")],
  },
  {
    id: "browser-default-profile",
    title: msg("Default browser profile"),
    to: "/settings/browser",
    targetId: "browser-profiles",
  },
  {
    id: "browser-default-viewport",
    title: msg("Default browser viewport"),
    to: "/settings/browser",
    searchTerms: [msg("preview size width height device desktop mobile rotate")],
  },
  {
    id: "browser-default-zoom",
    title: msg("Default browser zoom"),
    to: "/settings/browser",
    searchTerms: [msg("preview page scale tabs percent")],
  },
  {
    id: "browser-default-appearance",
    title: msg("Default browser appearance"),
    to: "/settings/browser",
    searchTerms: [msg("preview color scheme light dark system os")],
  },
  {
    id: "browser-recording-frame-rate",
    title: msg("Browser recording frame rate"),
    to: "/settings/browser",
  },
  {
    id: "browser-recording-key-presses",
    title: msg("Show key presses in recordings"),
    to: "/settings/browser",
    searchTerms: [msg("browser preview keyboard shortcuts keystrokes overlay capture")],
  },
  {
    id: "browser-recording-mouse-presses",
    title: msg("Show mouse presses in recordings"),
    to: "/settings/browser",
    searchTerms: [msg("browser preview clicks buttons drag overlay capture")],
  },
  {
    id: "browser-link-target",
    title: msg("Open links in"),
    to: "/settings/browser",
    searchTerms: [msg("links default browser in-app browser external open")],
  },
  {
    id: "browser-search-engine",
    title: msg("Search engine"),
    to: "/settings/browser",
    searchTerms: [msg("address bar duckduckgo google bing brave kagi ecosia custom url")],
  },
  {
    id: "pull-request-links-open-in-app",
    title: msg("Open pull requests in Concordia"),
    to: "/settings/look",
    fold: "diffs",
    searchTerms: [
      `pr commit links ${SOURCE_CONTROL_HOST_LABELS} browser external click default pull request view panel`,
    ],
  },
  {
    id: "browser-auto-show-floating-preview",
    title: msg("Auto-show floating preview"),
    to: "/settings/browser",
    searchTerms: [msg("agent opens browser device simulator pop into view hide")],
  },
  {
    id: "automatic-pull",
    title: msg("Automatically pull"),
    to: "/settings/code",
    fold: "merging",
    scope: "project-defaults",
    searchTerms: [msg("auto pull default branch current checkout fast forward upstream")],
  },
  {
    id: "remove-agent-credits-on-merge",
    title: msg("Remove agent credits when merging"),
    to: "/settings/code",
    fold: "merging",
    scope: "project-defaults",
    searchTerms: [
      `pull request ${SOURCE_CONTROL_HOST_LABELS} squash co-authored-by attribution claude codex generated`,
    ],
  },
  {
    id: "pull-request-merge-method",
    title: msg("Default merge method"),
    to: "/settings/code",
    fold: "merging",
    scope: "project-defaults",
    searchTerms: [msg("pull request merge squash rebase last selected")],
  },
  {
    id: "issue-trackers",
    title: msg("Issue trackers"),
    to: "/settings/code",
    fold: "issues-and-reviews",
    scope: "environment-defaults",
    searchTerms: [msg("linear jira issues tracker team api key connect bind project")],
  },
  {
    id: "source-control",
    title: msg("Source control"),
    to: "/settings/code",
    fold: "hosts-and-accounts",
    scope: "environment-defaults",
    searchTerms: [
      msg("Version Control"),
      msg("Server environment"),
      `version control git ${SOURCE_CONTROL_HOST_TERMS} hosting integrations credentials scan server environment`,
    ],
  },
  {
    id: "git-fetch-interval",
    title: msg("Git fetch interval"),
    to: "/settings/maintenance",
    targetId: "background-activity",
    searchTerms: [
      msg("automatic remote branch refresh background credentials security keys seconds off"),
    ],
    environmentOnly: true,
    scope: "environment-defaults",
  },
  {
    id: "worktree-branch-naming",
    title: msg("Worktree branch naming"),
    to: "/settings/code",
    fold: "worktrees",
    searchTerms: [
      msg("Branches"),
      msg("static semantic prefix custom prompt instructions feat fix refactor chore"),
    ],
    environmentOnly: true,
    scope: "project-defaults",
  },
  ...sourceControlHostSearchItems(sourceControlClients.definitions),
  {
    id: "source-control-writing-style",
    title: msg("Commit and pull request writing"),
    to: "/settings/code",
    fold: "commit-writing",
    searchTerms: [
      msg("Commits & pull requests"),
      msg(
        "repository conventions conventional commits custom instructions commit messages change pr pull request merge request titles descriptions body style prompt write my own",
      ),
    ],
    environmentOnly: true,
    scope: "project-defaults",
  },
  {
    id: "follow-change-request-templates",
    title: msg("Follow pull request templates"),
    to: "/settings/code",
    fold: "commit-writing",
    searchTerms: [
      msg("Commits & pull requests"),
      msg("repository pr pull request merge request change request description structure"),
    ],
    environmentOnly: true,
    scope: "project-defaults",
  },
  {
    id: "source-control-writer-model",
    title: msg("Source control writer model"),
    to: "/settings/code",
    fold: "commit-writing",
    searchTerms: [
      msg("Commits & pull requests"),
      msg("override generated commit change request pr titles descriptions branch bookmark"),
    ],
    environmentOnly: true,
    scope: "project-defaults",
  },
  {
    id: "review-guides",
    title: msg("Review guides (beta)"),
    to: "/settings/code",
    scope: "environment-defaults",
    fold: "issues-and-reviews",
    searchTerms: [
      msg("Commits & pull requests"),
      msg("pull request pr guided review guide tour beta experimental"),
    ],
    environmentOnly: true,
  },
  {
    id: "review-guide-model",
    title: msg("Review guide model"),
    to: "/settings/code",
    fold: "issues-and-reviews",
    // Hidden until review guides are on, so a search lands on the switch that shows it.
    targetId: "review-guides",
    searchTerms: [msg("pull request pr guided review guide brief maintainer")],
    environmentOnly: true,
    scope: "project-defaults",
  },
  {
    id: "review-guide-instructions",
    title: msg("Review guide instructions"),
    to: "/settings/code",
    fold: "issues-and-reviews",
    targetId: "review-guides",
    searchTerms: [msg("pull request pr guided review guide preferences taste prompt custom")],
    environmentOnly: true,
    scope: "project-defaults",
  },
  {
    id: "project-actions",
    title: msg("Actions"),
    to: "/settings/code",
    fold: "your-projects",
    scope: "project-defaults",
    searchTerms: [
      msg("commands scripts setup run dev server checkout worktree concordia.json import"),
    ],
  },
  {
    id: "t3-code-import",
    title: msg("Bring over your work from T3 Code"),
    to: "/settings/code",
    scope: "environment-defaults",
    environmentOnly: true,
    searchTerms: [msg("import migrate copy chats projects settings t3code")],
  },
  {
    id: "project-repositories",
    title: msg("Repositories"),
    to: "/settings/code",
    scope: "project",
    fold: "your-projects",
    searchTerms: [msg("tracked folders multi repo workspace code-workspace rescan add folder")],
  },
  {
    id: "environment-icon",
    title: msg("Environment icon"),
    to: "/settings/computers",
    targetId: "connections-environment",
    searchTerms: [msg("machine glyph sidebar mac mini studio laptop desktop server cloud vm")],
  },
  {
    id: "local-environment",
    title: msg("Local environment"),
    to: "/settings/computers",
    searchTerms: [msg("turn off on disable enable local server agents remote only restart")],
    desktopOnly: true,
  },
  {
    id: "network-access",
    title: msg("Network access"),
    to: "/settings/computers",
    fold: "reaching-this-computer",
    searchTerms: [msg("expose backend remote pairing local machine interfaces host restart")],
    localBackendManagementOnly: true,
  },
  {
    id: "tailscale-https",
    title: msg("Tailscale HTTPS"),
    to: "/settings/computers",
    fold: "reaching-this-computer",
    searchTerms: [msg("serve magicdns endpoint remote secure network")],
    desktopOnly: true,
    localBackendManagementOnly: true,
  },
  {
    id: "wsl-backend",
    title: msg("WSL backend"),
    to: "/settings/computers",
    fold: "network-details",
    searchTerms: [
      msg(
        "windows subsystem linux distro second server projects stop windows backend restart wsl only",
      ),
    ],
    desktopOnly: true,
    windowsOnly: true,
    localBackendManagementOnly: true,
    wslAvailableOnly: true,
  },
  {
    id: "mcp-url",
    localEnvironmentOnly: true,
    title: msg("MCP URL"),
    to: "/settings/computers",
    fold: "network-details",
    searchTerms: [msg("outside agents chatgpt claude codex hosted bot oauth server address copy")],
  },
  {
    id: "preview-tunnel",
    title: msg("Preview tunnel"),
    to: "/settings/computers",
    fold: "network-details",
    searchTerms: [
      msg("localhost loopback port forwarding open on this device browser tabs stream security"),
    ],
  },
  {
    id: "connections-environment",
    title: msg("This machine"),
    to: "/settings/computers",
    searchTerms: [
      msg(
        "connections server backend local remote access administrative permissions scope pairing links qr code authorized clients sessions revoke endpoint",
      ),
    ],
  },
  {
    id: "linked-environments",
    peerLinksOnly: true,
    title: msg("Linked environments"),
    to: "/settings/computers",
    targetId: "linked-environments",
    searchTerms: [msg("link peer another machine vps agents work there handoff pairing code")],
  },
  {
    id: "remote-environments",
    title: msg("Environments"),
    to: "/settings/computers",
    searchTerms: [msg("add pair backend host code ssh config agent tunnel saved")],
  },
  {
    id: "load-balancing",
    title: msg("Load balancing"),
    to: "/settings/computers",
    fold: "network-details",
    searchTerms: [
      msg(
        "automatic machine environment resources cpu memory capacity preference weight shared projects",
      ),
    ],
  },
  {
    id: "pull-request-routing",
    title: msg("Pull request sharing"),
    to: "/settings/computers",
    fold: "network-details",
    searchTerms: [
      `pull request routing trusted environments shared credentials permissions read actions source control ${SOURCE_CONTROL_HOST_LABELS}`,
    ],
  },
  {
    id: "secret-providers",
    title: msg("Secret providers"),
    to: "/settings/accounts",
    fold: "account-secrets",
    searchTerms: [msg("1password vault credentials api key")],
    secretProvidersOnly: true,
  },
  {
    id: "secret-providers-add",
    title: msg("Add secret provider"),
    to: "/settings/accounts",
    fold: "account-secrets",
    targetId: "secret-providers",
    searchTerms: [msg("new 1password vault op cli account")],
    secretProvidersOnly: true,
  },
  {
    id: "archive",
    title: msg("Archived chats"),
    to: "/settings/archived",
    scope: "project-defaults",
    searchTerms: [msg("restore reopen deleted history projects")],
  },
] as const satisfies ReadonlyArray<SettingsSearchItem>;

export type SettingsSearchItemId = (typeof SETTINGS_SEARCH_ITEMS)[number]["id"];

const SEARCH_ITEMS_BY_ID = new Map(SETTINGS_SEARCH_ITEMS.map((item) => [item.id, item] as const));

/** What earlier versions called these pages. Old links and bookmarks still use the names. */
const RENAMED_SETTINGS_PATHS: ReadonlyMap<string, SettingsPath> = new Map([
  ["/settings/providers", "/settings/accounts"],
  ["/settings/tools", "/settings/accounts"],
  ["/settings/secrets", "/settings/accounts"],
  ["/settings/chat", "/settings/chats"],
  ["/settings/threads", "/settings/chats"],
  ["/settings/appearance", "/settings/look"],
  ["/settings/diffs", "/settings/look"],
  ["/settings/projects", "/settings/code"],
  ["/settings/source-control", "/settings/code"],
  ["/settings/worktrees", "/settings/code"],
  ["/settings/connections", "/settings/computers"],
  ["/settings/access", "/settings/computers"],
  ["/settings/integrations", "/settings/browser"],
  ["/settings/storage", "/settings/maintenance"],
  ["/settings/beta", "/settings/labs"],
]);
/** Old pages that are one closed part of a page now, so their plain address opens that part. */
const RENAMED_SETTINGS_FOLDS: ReadonlyMap<string, string> = new Map([
  ["/settings/tools", "account-tools"],
  ["/settings/secrets", "account-secrets"],
  ["/settings/diffs", "diffs"],
  ["/settings/source-control", "hosts-and-accounts"],
  ["/settings/worktrees", "worktrees"],
]);
/** Section anchors that moved but are not search results themselves, with what stands there now. */
const MOVED_SECTION_ANCHORS: ReadonlyMap<string, SettingsPlace> = new Map([
  ["composer", { to: "/settings/chats", hash: "writing-messages" }],
  ["follow-ups", { to: "/settings/chats", hash: "follow-up-behavior" }],
  ["side-threads", { to: "/settings/chats", hash: "side-thread-open-target" }],
  ["opening-threads", { to: "/settings/chats", hash: "open-threads-at-last-user-message" }],
  ["activity", { to: "/settings/chats", hash: "tool-call-visibility" }],
  ["new-projects", { to: "/settings/chats", hash: "add-project-starts-in" }],
  ["snooze", { to: "/settings/chats", hash: "snooze-options" }],
  ["usage-limits", { to: "/settings/accounts", hash: "limits-in-detail" }],
  ["mcp-failures", { to: "/settings/accounts", hash: "mcp-failures" }],
  ["remembered-tool-approvals", { to: "/settings/accounts", hash: "remembered-tool-approvals" }],
  ["appearance", { to: "/settings/look", hash: "color-scheme" }],
  ["appearance-interface", { to: "/settings/look", hash: "themes" }],
  ["pull-requests", { to: "/settings/look", hash: "diffs" }],
  ["source-control-defaults", { to: "/settings/code", hash: "merging" }],
  ["source-control-text-generation", { to: "/settings/code", hash: "commit-writing" }],
  ["worktree-creation", { to: "/settings/code", hash: "worktrees" }],
  ["worktree-branches", { to: "/settings/code", hash: "worktree-branch-naming" }],
  ["this-app", { to: "/settings/computers", hash: "local-environment" }],
  ["authorized-clients", { to: "/settings/computers", hash: "authorized-clients" }],
  ["about", { to: "/settings/about", hash: "about" }],
]);

export interface SettingsPlace {
  readonly to: SettingsPath;
  readonly hash: string;
}

const isSettingsFoldId = (id: string): id is SettingsFoldId => Object.hasOwn(SETTINGS_FOLDS, id);

/** Where an old settings link now lives, or null when it is current. */
export function movedSettingsPlace(pathname: string, hash: string): SettingsPlace | null {
  const items: readonly SettingsSearchItem[] = SETTINGS_SEARCH_ITEMS;
  const item = hash
    ? (items.find((candidate) => candidate.id === hash) ??
      items.find((candidate) => candidate.targetId === hash))
    : undefined;
  const renamed = RENAMED_SETTINGS_PATHS.get(pathname);
  const place: SettingsPlace | undefined = item
    ? {
        to: item.to,
        // Some rows stand for themselves and hold another setting too.
        hash: items.some(({ targetId }) => targetId === hash) ? hash : (item.targetId ?? hash),
      }
    : isSettingsFoldId(hash)
      ? { to: SETTINGS_FOLDS[hash].to, hash }
      : (MOVED_SECTION_ANCHORS.get(hash) ??
        (renamed && { to: renamed, hash: hash || (RENAMED_SETTINGS_FOLDS.get(pathname) ?? "") }));
  return place === undefined || (place.to === pathname && place.hash === hash) ? null : place;
}

/** Sections that links name but search does not, by the closed part they stand in. */
const FOLD_SECTION_ANCHORS: Partial<Record<SettingsFoldId, ReadonlyArray<string>>> = {
  "account-tools": ["mcp-failures", "remembered-tool-approvals"],
};

/** The anchors a jump can name that stand inside this closed part. */
export function settingsFoldTargetIds(fold: SettingsFoldId): ReadonlyArray<string> {
  const items: readonly SettingsSearchItem[] = SETTINGS_SEARCH_ITEMS;
  return [
    ...items.flatMap((item) => (item.fold === fold ? [item.id, item.targetId ?? item.id] : [])),
    ...(FOLD_SECTION_ANCHORS[fold] ?? []),
  ];
}

/** Where a search result stands, such as "Chats, How chats read". */
export function settingsPlaceLabel(
  item: Pick<SettingsSearchItem, "to" | "fold">,
  m: MessageResolver,
): string {
  const page = m(SETTINGS_SECTION_LABELS[item.to]);
  return item.fold ? `${page} · ${m(SETTINGS_FOLDS[item.fold].title)}` : page;
}

export function getSettingsSearchTargetScope(targetId: string) {
  const items: readonly SettingsSearchItem[] = SETTINGS_SEARCH_ITEMS;
  const item =
    items.find((candidate) => candidate.id === targetId) ??
    items.find((candidate) => candidate.targetId === targetId);
  return item
    ? {
        title: item.title,
        scope: item.scope ?? null,
        ...(item.requiresThreadAutoSettlement ? { requiresThreadAutoSettlement: true } : {}),
      }
    : null;
}

interface AutoSettlementSearchEnvironment {
  readonly environmentId: EnvironmentId;
  readonly connection: { readonly phase: EnvironmentConnectionPhase };
  readonly serverConfig: object | null;
}

export function getThreadAutoSettlementSearchAvailability(
  environments: readonly AutoSettlementSearchEnvironment[],
  scope?: Pick<ResolvedSettingsScope, "kind" | "environmentIds">,
) {
  const connected = environments.filter(
    (environment) =>
      environment.connection.phase === "connected" && environment.serverConfig !== null,
  );
  const eligibleEnvironmentIds = connected.map((environment) => environment.environmentId);
  const selected = connected.filter((environment) =>
    scope?.environmentIds.includes(environment.environmentId),
  );
  return {
    eligibleEnvironmentIds,
    isTargetAvailable:
      scope !== undefined &&
      scope.kind !== "unavailable" &&
      selected.length > 0 &&
      selected.every((environment) => eligibleEnvironmentIds.includes(environment.environmentId)),
  };
}

export function isSettingsSearchScopeAvailable(
  requiredScope: SettingsSearchScope | null,
  scopeKind: ResolvedSettingsScope["kind"],
): boolean {
  switch (requiredScope) {
    case null:
      return true;
    case "environment":
    case "checkout":
      return requiredScope === scopeKind;
    case "project":
      return scopeKind === "project" || scopeKind === "checkout";
    case "environment-defaults":
      return scopeKind === "environment" || scopeKind === "all";
    case "project-defaults":
      return (
        scopeKind === "environment" ||
        scopeKind === "all" ||
        scopeKind === "project" ||
        scopeKind === "checkout"
      );
  }
}

function searchableSetting(id: SettingsSearchItemId): {
  readonly id: string;
  readonly title: string | Msg;
} {
  const { id: anchorId, title } = SEARCH_ITEMS_BY_ID.get(id)!;
  return { id: anchorId, title };
}

/** `searchableSetting` with its title in the active language, for spreading onto a row. */
export function useSearchableSetting() {
  const m = useMessages();
  return (id: SettingsSearchItemId) => {
    const setting = searchableSetting(id);
    return { ...setting, title: m(setting.title) };
  };
}

export function filterAvailableSettingsSearchItems(
  availability: SettingsSearchAvailability,
): ReadonlyArray<SettingsSearchItem> {
  const items: ReadonlyArray<SettingsSearchItem> = SETTINGS_SEARCH_ITEMS;
  return items.filter(
    (item) =>
      (!item.environmentOnly || availability.hasEnvironment) &&
      (!item.providerSettingsOnly || availability.hasProviderSettingsEnvironment) &&
      (!item.localBackendManagementOnly || availability.canManageLocalBackend) &&
      (!item.localEnvironmentOnly || !availability.localEnvironmentDisabled) &&
      (!item.primaryEnvironmentOnly || availability.hasPrimaryEnvironment === true) &&
      (!item.wslAvailableOnly || availability.isWslSettingsRowVisible) &&
      (!item.requiresThreadAutoSettlement || availability.hasThreadAutoSettlement) &&
      (!item.peerLinksOnly || availability.hasPeerLinkHost === true) &&
      (!item.fastWorktreeCheckoutOnly ||
        availability.hasFastWorktreeCheckoutEnvironment === true) &&
      (!item.fileSearchRulesOnly || availability.hasFileSearchRulesEnvironment === true) &&
      (!item.textGeneratorsOnly || availability.hasTextGeneratorsEnvironment === true) &&
      (!item.secretProvidersOnly || availability.hasSecretProvidersEnvironment === true) &&
      (!item.mcpGatewayOnly || availability.hasMcpGatewayEnvironment === true),
  );
}

/** The settings that exist on this platform and app channel. */
export function settingsForThisPlatform(
  items: ReadonlyArray<SettingsSearchItem>,
): ReadonlyArray<SettingsSearchItem> {
  const platform = typeof navigator === "undefined" ? "" : navigator.platform;
  return items.filter(
    (item) =>
      (isElectron || item.desktopOnly !== true) &&
      (!item.releaseChannelOnly || isElectron || HOSTED_APP_CHANNEL !== null) &&
      (!item.macOnly || isMacPlatform(platform)) &&
      (!item.windowsOnly || isWindowsPlatform(platform)),
  );
}

function titleMatchRank(title: string, query: string, queryTokens: ReadonlyArray<string>): number {
  if (title === query) return 5;
  if (title.startsWith(query)) return 4;
  if (title.includes(query)) return 3;
  return queryTokens.every((token) => title.includes(token)) ? 2 : 0;
}

export function searchSettings(
  query: string,
  items: ReadonlyArray<SettingsSearchItem> = SETTINGS_SEARCH_ITEMS,
  translate: (message: string | Msg) => string = mSource,
): ReadonlyArray<SettingsSearchItem> {
  const normalizedQuery = normalizeSearchText(query);
  if (normalizedQuery.length === 0) return [];
  const queryTokens = normalizedQuery.split(" ");

  return settingsForThisPlatform(items)
    .flatMap((item, index) => {
      const title = normalizeSearchText(mSource(item.title));
      // The title as displayed, so search also works in the active language.
      const displayedTitle = normalizeSearchText(translate(item.title));
      const places = [
        SETTINGS_SECTION_LABELS[item.to],
        ...(item.fold ? [SETTINGS_FOLDS[item.fold].title] : []),
      ];
      const fields = [
        title,
        displayedTitle,
        ...places.flatMap((place) => [
          normalizeSearchText(place),
          normalizeSearchText(translate(place)),
        ]),
        ...(item.searchTerms ?? []).map((term) => normalizeSearchText(mSource(term))),
        ...(item.searchTerms ?? []).map((term) => normalizeSearchText(translate(term))),
      ];
      if (!queryTokens.every((token) => fields.some((field) => field.includes(token)))) return [];

      const rank = Math.max(
        titleMatchRank(title, normalizedQuery, queryTokens),
        titleMatchRank(displayedTitle, normalizedQuery, queryTokens),
        fields.some((field) => field.includes(normalizedQuery)) ? 1 : 0,
      );
      return [{ item, index, rank }];
    })
    .toSorted(
      (left, right) =>
        Number(left.item.secondary ?? false) - Number(right.item.secondary ?? false) ||
        right.rank - left.rank ||
        left.index - right.index,
    )
    .map(({ item }) => item);
}

// These rows only exist with separate fonts on, so a search jump to one turns them on.
const ADVANCED_TYPOGRAPHY_TARGET_IDS: ReadonlySet<string> = new Set([
  "prompt-font",
  "terminal-font",
]);

export function isAdvancedTypographyTarget(targetId: string): boolean {
  return ADVANCED_TYPOGRAPHY_TARGET_IDS.has(targetId);
}

/**
 * Opens the persisted section a search result lives in before jumping to it, so
 * its row is mounted to scroll to. The terminal reads the same flag, so it must
 * stay on after the jump.
 */
export function revealSettingsSearchTarget(targetId: string): void {
  if (isAdvancedTypographyTarget(targetId)) {
    writeLocalStorageValue(TYPOGRAPHY_ADVANCED_STORAGE_KEY, true, false, Schema.Boolean);
  }
}
