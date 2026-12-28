import type { CSSProperties } from "react";
import { useRef, useState } from "react";
import { msg, T, useGT, useMessages, type Msg } from "gt-react";
import { type SidebarProjectGroupingMode } from "@concordia/contracts";
import * as Schema from "effect/Schema";
import {
  DEFAULT_ENVIRONMENT_IDENTIFICATION_MODE,
  DEFAULT_UNIFIED_SETTINGS,
  type ChatWidth,
  type DiffLayout,
  SidebarProjectSortOrder,
  type HtmlPreviewWidth,
  type EffortDisplay,
  type EnvironmentIdentificationMode,
  MAX_APPEARANCE_CONTRAST,
  MAX_GLASS_OPACITY,
  MAX_PANEL_ANIMATION_DURATION_MS,
  MIN_APPEARANCE_CONTRAST,
  MIN_GLASS_OPACITY,
  MIN_PANEL_ANIMATION_DURATION_MS,
} from "@concordia/contracts/settings";
import {
  resolveEnvironmentStage,
  resolveSidebarStageBackdropVariant,
  type SidebarStageBackdropVariant,
  useEnvironmentStageLabel,
} from "../SidebarStageBackdrop";
import { useCustomThemes } from "../../hooks/useCustomThemes";
import { useEnvironmentIdentificationMode } from "../../hooks/useSettings";
import { useTheme } from "../../hooks/useTheme";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { ThemeLibrary } from "./ThemeSettings";
import {
  SettingResetButton,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { PanelAnimationsPreview } from "./PanelAnimationsPreview";
import { TypographyRows } from "./TypographySettings";
import { ThreadDetailsItemsRow } from "./ThreadDetailsItemsRow";
import { SidebarRowLayoutRow } from "./SidebarRowLayoutRow";
import { PullRequestLinksOpenInAppSetting } from "./IntegrationsSettings";
import { ScopedSwitch } from "./ScopedSwitch";
import { SettingsFold, SettingsMore } from "./SettingsFold";
import { SettingsGroup } from "./SettingsGroup";
import { SettingsScopeSentence } from "./SettingsScopeSentence";
import { SidebarNavigationSettings } from "./SidebarNavigationSettings";
import {
  isProjectGroupingEnabled,
  projectGroupingModeFromToggle,
  readLastEnabledProjectGroupingMode,
  rememberEnabledProjectGroupingMode,
} from "./SettingsPanels.logic";

export function LookSettingsPanel() {
  const gt = useGT();
  const m = useMessages();
  const settings = useScopedSettings();
  const theme = useTheme();
  const customThemes = useCustomThemes();
  const [isImportThemeOpen, setIsImportThemeOpen] = useState(false);
  const library = {
    ...theme,
    customThemes,
    initialAppearance: theme.resolvedTheme,
    isImportOpen: isImportThemeOpen,
    onImportOpenChange: setIsImportThemeOpen,
  };
  return (
    <SettingsPageContainer>
      <SettingsSection id="color-scheme" title={gt`Color scheme`} variant="plain">
        <ThemeLibrary part="modes" {...library} />
      </SettingsSection>
      <div className="flex flex-col gap-2">
        <SettingsFold
          fold="themes"
          content="sections"
          summary={gt`Colors, contrast ${{ contrast: settings.appearanceContrast }}%, glass ${{ glass: settings.glassOpacity }}%`}
        >
          <SettingsSection id="theme" title={gt`Themes`} variant="plain" hideTitle>
            <ThemeLibrary part="themes" {...library} />
          </SettingsSection>
          <SettingsGroup>
            <ContrastRow />
            <GlassOpacityRow />
          </SettingsGroup>
        </SettingsFold>
        <SettingsFold fold="typography" summary={gt`Interface, prompt, code and terminal`}>
          <TypographyRows />
        </SettingsFold>
        <SettingsGroup>
          <ChatWidthRow />
        </SettingsGroup>
      </div>
      <SettingsMore>
        <SettingsFold fold="chat-details" summary={gt`Details card, effort, math, previews`}>
          <ThreadDetailsItemsRow />
          <EffortDisplayRow />
          <MathRenderingRow />
          <HtmlPreviewWidthRow />
          <ComposerContextRow />
        </SettingsFold>
        <SettingsFold fold="sidebar" summary={gt`Rows, order, entries, groups`}>
          <SidebarRowLayoutRow />
          <SidebarNavigationSettings />
          <ProjectGroupingRow />
          <ProjectOrderRow />
          <WorkingShelfRow />
          <ChatShortcutNumbersRow />
          <BoringSidebarRow />
          <div className="pt-3">
            <SettingsScopeSentence />
            <ThreadGroupsRow />
          </div>
          <ThreadGroupTintRow />
        </SettingsFold>
        <SettingsFold
          fold="diffs"
          summary={gt`${{ layout: m(DIFF_LAYOUT_LABELS[settings.diffLayout]) }}, colors, what opens by itself`}
        >
          <DiffLayoutRow />
          <HideWhitespaceRow />
          <DiffFileStateRow />
          <DiffColorsSettingsRow />
          <ProactivePanelsRow />
          <PullRequestLinksOpenInAppSetting />
        </SettingsFold>
        <SettingsFold fold="panels-and-windows" summary={gt`Width, animations, version label`}>
          <SharedPanelWidthRow />
          <PanelAnimationsRow />
          <EnvironmentIdentificationRow />
        </SettingsFold>
      </SettingsMore>
    </SettingsPageContainer>
  );
}

const ENVIRONMENT_IDENTIFICATION_LABELS: Record<EnvironmentIdentificationMode, string> = {
  artwork: msg("Artwork"),
  "nightly-artwork": msg("Nightly artwork"),
  "dev-artwork": msg("Dev artwork"),
  pill: msg("Version pill"),
  none: msg("None"),
};

// The default "artwork" follows the running channel, so it is labeled as what that channel shows:
// Nightly's art, the pill on a dev build, or "None" on Latest. The other channel's art is offered as a fixed choice.
function environmentIdentificationOptions(
  stageVariant: SidebarStageBackdropVariant | null,
): ReadonlyArray<readonly [EnvironmentIdentificationMode, string]> {
  if (stageVariant === "dev") {
    return [
      ["artwork", msg("Version pill")],
      ["dev-artwork", msg("Dev artwork")],
      ["nightly-artwork", msg("Nightly artwork")],
      ["none", msg("None")],
    ];
  }
  if (stageVariant === "nightly") {
    return [
      ["artwork", msg("Nightly artwork")],
      ["dev-artwork", msg("Dev artwork")],
      ["pill", msg("Version pill")],
      ["none", msg("None")],
    ];
  }
  return [
    ["artwork", msg("None")],
    ["nightly-artwork", msg("Nightly artwork")],
    ["dev-artwork", msg("Dev artwork")],
  ];
}

const CHAT_WIDTH_LABELS: Record<ChatWidth, string | Msg> = {
  comfortable: msg("Comfortable"),
  wide: msg("Wide"),
  full: msg({ context: "chat width" })`Full`,
};

const HTML_PREVIEW_WIDTH_LABELS: Record<HtmlPreviewWidth, string | Msg> = {
  chat: msg({ context: "HTML preview width" })`Match chat`,
  wide: CHAT_WIDTH_LABELS.wide,
  full: CHAT_WIDTH_LABELS.full,
};

const EFFORT_DISPLAY_LABELS: Record<EffortDisplay, string | Msg> = {
  label: msg({ context: "show effort as a word" })`Word`,
  bars: msg({ context: "show effort as bars" })`Bars`,
};

function ContrastRow() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const appearanceContrastRatio =
    (settings.appearanceContrast - MIN_APPEARANCE_CONTRAST) /
    (MAX_APPEARANCE_CONTRAST - MIN_APPEARANCE_CONTRAST);
  const appearanceContrastSliderStyle = {
    "--settings-slider-progress": `${appearanceContrastRatio * 100}%`,
    "--settings-slider-fill-offset": `${0.5 - appearanceContrastRatio}rem`,
  } as CSSProperties;
  return (
    <SettingsRow
      {...searchableSetting("setting-appearance-contrast")}
      description={gt`Adjust the contrast of colors and borders across the interface.`}
      resetAction={
        settings.appearanceContrast !== DEFAULT_UNIFIED_SETTINGS.appearanceContrast ? (
          <SettingResetButton
            ariaLabel={gt`Reset contrast to default`}
            onClick={() =>
              updateSettings({
                appearanceContrast: DEFAULT_UNIFIED_SETTINGS.appearanceContrast,
              })
            }
          />
        ) : null
      }
      control={
        <div className="flex w-full items-center gap-3 sm:w-52">
          <output
            className="min-w-12 rounded-md bg-muted px-2 py-1 text-center font-mono text-xs font-medium tabular-nums text-foreground"
            htmlFor="appearance-contrast"
          >
            {settings.appearanceContrast}%
          </output>
          <input
            aria-label={gt`Contrast`}
            className="settings-slider min-w-0 flex-1"
            id="appearance-contrast"
            max={MAX_APPEARANCE_CONTRAST}
            min={MIN_APPEARANCE_CONTRAST}
            onChange={(event) => {
              const appearanceContrast = Number(event.currentTarget.value);
              if (
                Number.isInteger(appearanceContrast) &&
                appearanceContrast >= MIN_APPEARANCE_CONTRAST &&
                appearanceContrast <= MAX_APPEARANCE_CONTRAST
              ) {
                updateSettings({ appearanceContrast });
              }
            }}
            step={5}
            style={appearanceContrastSliderStyle}
            type="range"
            value={settings.appearanceContrast}
          />
        </div>
      }
    />
  );
}

function GlassOpacityRow() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const glassOpacityRatio =
    (settings.glassOpacity - MIN_GLASS_OPACITY) / (MAX_GLASS_OPACITY - MIN_GLASS_OPACITY);
  const glassOpacitySliderStyle = {
    "--settings-slider-progress": `${glassOpacityRatio * 100}%`,
    "--settings-slider-fill-offset": `${0.5 - glassOpacityRatio}rem`,
  } as CSSProperties;
  return (
    <SettingsRow
      {...searchableSetting("setting-glass-opacity")}
      description={gt`Higher values make menus, dialogs, and the composer more solid.`}
      resetAction={
        settings.glassOpacity !== DEFAULT_UNIFIED_SETTINGS.glassOpacity ? (
          <SettingResetButton
            ariaLabel={gt`Reset glass opacity to default`}
            onClick={() => updateSettings({ glassOpacity: DEFAULT_UNIFIED_SETTINGS.glassOpacity })}
          />
        ) : null
      }
      control={
        <div className="flex w-full items-center gap-3 sm:w-52">
          <output
            className="min-w-12 rounded-md bg-muted px-2 py-1 text-center font-mono text-xs font-medium tabular-nums text-foreground"
            htmlFor="glass-opacity"
          >
            {settings.glassOpacity}%
          </output>
          <input
            aria-label={gt`Glass opacity`}
            className="settings-slider min-w-0 flex-1"
            id="glass-opacity"
            max={MAX_GLASS_OPACITY}
            min={MIN_GLASS_OPACITY}
            onChange={(event) => {
              const glassOpacity = Number(event.currentTarget.value);
              if (
                Number.isInteger(glassOpacity) &&
                glassOpacity >= MIN_GLASS_OPACITY &&
                glassOpacity <= MAX_GLASS_OPACITY
              ) {
                updateSettings({ glassOpacity });
              }
            }}
            step={5}
            style={glassOpacitySliderStyle}
            type="range"
            value={settings.glassOpacity}
          />
        </div>
      }
    />
  );
}

function ChatWidthRow() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      {...searchableSetting("chat-width")}
      description={gt`Set how wide messages and the composer can grow on large screens.`}
      resetAction={
        settings.chatWidth !== DEFAULT_UNIFIED_SETTINGS.chatWidth ? (
          <SettingResetButton
            ariaLabel={gt`Reset chat width to default`}
            onClick={() => updateSettings({ chatWidth: DEFAULT_UNIFIED_SETTINGS.chatWidth })}
          />
        ) : null
      }
      control={
        <div className="w-full sm:w-40">
          <Select
            value={settings.chatWidth}
            onValueChange={(value) => {
              if (value === "comfortable" || value === "wide" || value === "full")
                updateSettings({ chatWidth: value });
            }}
          >
            <SelectTrigger size="sm" className="w-full min-w-0" aria-label={gt`Chat width`}>
              <SelectValue>{m(CHAT_WIDTH_LABELS[settings.chatWidth])}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              <SelectItem value="comfortable">{gt`Comfortable (default)`}</SelectItem>
              <SelectItem value="wide">{m(CHAT_WIDTH_LABELS.wide)}</SelectItem>
              <SelectItem value="full">{m(CHAT_WIDTH_LABELS.full)}</SelectItem>
            </SelectPopup>
          </Select>
        </div>
      }
    />
  );
}

function EffortDisplayRow() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      {...searchableSetting("effort-display")}
      description={gt`Show reasoning effort in the composer as its name, such as High, or as bars.`}
      resetAction={
        settings.effortDisplay !== DEFAULT_UNIFIED_SETTINGS.effortDisplay ? (
          <SettingResetButton
            ariaLabel={gt`Reset effort display to default`}
            onClick={() =>
              updateSettings({ effortDisplay: DEFAULT_UNIFIED_SETTINGS.effortDisplay })
            }
          />
        ) : null
      }
      control={
        <div className="w-full sm:w-40">
          <Select
            value={settings.effortDisplay}
            onValueChange={(value) => {
              if (value === "bars" || value === "label") updateSettings({ effortDisplay: value });
            }}
          >
            <SelectTrigger size="sm" className="w-full min-w-0" aria-label={gt`Effort display`}>
              <SelectValue>{m(EFFORT_DISPLAY_LABELS[settings.effortDisplay])}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              <SelectItem value="label">{gt`Word (default)`}</SelectItem>
              <SelectItem value="bars">{m(EFFORT_DISPLAY_LABELS.bars)}</SelectItem>
            </SelectPopup>
          </Select>
        </div>
      }
    />
  );
}

function MathRenderingRow() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      {...searchableSetting("math-rendering")}
      description={gt`Typeset LaTeX math, such as $x^2$ or \\[x^2\\], in messages and Markdown previews. The composer keeps TeX source editable.`}
      resetAction={
        settings.mathRenderingEnabled !== DEFAULT_UNIFIED_SETTINGS.mathRenderingEnabled ? (
          <SettingResetButton
            ariaLabel={gt`Reset math rendering to default`}
            onClick={() =>
              updateSettings({
                mathRenderingEnabled: DEFAULT_UNIFIED_SETTINGS.mathRenderingEnabled,
              })
            }
          />
        ) : null
      }
      control={
        <Switch
          checked={settings.mathRenderingEnabled}
          onCheckedChange={(checked) => updateSettings({ mathRenderingEnabled: Boolean(checked) })}
          aria-label={gt`Render math`}
        />
      }
    />
  );
}

function HtmlPreviewWidthRow() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      {...searchableSetting("html-preview-width")}
      description={gt`Let HTML previews in a chat grow wider than its messages, which stay centered.`}
      resetAction={
        settings.htmlPreviewWidth !== DEFAULT_UNIFIED_SETTINGS.htmlPreviewWidth ? (
          <SettingResetButton
            ariaLabel={gt`Reset HTML preview width to default`}
            onClick={() =>
              updateSettings({ htmlPreviewWidth: DEFAULT_UNIFIED_SETTINGS.htmlPreviewWidth })
            }
          />
        ) : null
      }
      control={
        <div className="w-full sm:w-40">
          <Select
            value={settings.htmlPreviewWidth}
            onValueChange={(value) => {
              if (value === "chat" || value === "wide" || value === "full")
                updateSettings({ htmlPreviewWidth: value });
            }}
          >
            <SelectTrigger size="sm" className="w-full min-w-0" aria-label={gt`HTML preview width`}>
              <SelectValue>{m(HTML_PREVIEW_WIDTH_LABELS[settings.htmlPreviewWidth])}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              <SelectItem value="chat">{gt`Match chat (default)`}</SelectItem>
              <SelectItem value="wide">{m(HTML_PREVIEW_WIDTH_LABELS.wide)}</SelectItem>
              <SelectItem value="full">{m(HTML_PREVIEW_WIDTH_LABELS.full)}</SelectItem>
            </SelectPopup>
          </Select>
        </div>
      }
    />
  );
}

function ComposerContextRow() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      {...searchableSetting("composer-context")}
      description={gt`Keep branch and worktree controls below the composer after a chat starts.`}
      resetAction={
        settings.persistComposerContextStrip !==
        DEFAULT_UNIFIED_SETTINGS.persistComposerContextStrip ? (
          <SettingResetButton
            ariaLabel={gt`Reset composer context to default`}
            onClick={() =>
              updateSettings({
                persistComposerContextStrip: DEFAULT_UNIFIED_SETTINGS.persistComposerContextStrip,
              })
            }
          />
        ) : null
      }
      control={
        <Switch
          checked={settings.persistComposerContextStrip}
          onCheckedChange={(checked) =>
            updateSettings({ persistComposerContextStrip: Boolean(checked) })
          }
          aria-label={gt`Keep composer context visible in active chats`}
        />
      }
    />
  );
}

function ProjectGroupingRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const lastEnabledProjectGroupingMode = useRef<SidebarProjectGroupingMode>(
    readLastEnabledProjectGroupingMode(),
  );
  return (
    <SettingsRow
      {...setting("project-grouping")}
      description={<T>Combine matching repositories across environments.</T>}
      resetAction={
        settings.sidebarProjectGroupingMode !==
        DEFAULT_UNIFIED_SETTINGS.sidebarProjectGroupingMode ? (
          <SettingResetButton
            ariaLabel={gt`Reset project grouping to default`}
            onClick={() =>
              updateSettings({
                sidebarProjectGroupingMode: DEFAULT_UNIFIED_SETTINGS.sidebarProjectGroupingMode,
              })
            }
          />
        ) : null
      }
      control={
        <Switch
          checked={isProjectGroupingEnabled(settings.sidebarProjectGroupingMode)}
          onCheckedChange={(checked) => {
            if (!checked && settings.sidebarProjectGroupingMode !== "separate") {
              lastEnabledProjectGroupingMode.current = settings.sidebarProjectGroupingMode;
              rememberEnabledProjectGroupingMode(settings.sidebarProjectGroupingMode);
            }
            updateSettings({
              sidebarProjectGroupingMode: projectGroupingModeFromToggle(
                checked,
                lastEnabledProjectGroupingMode.current,
              ),
            });
          }}
          aria-label={gt`Project grouping`}
        />
      }
    />
  );
}

const SIDEBAR_PROJECT_SORT_ORDER_LABELS: Record<SidebarProjectSortOrder, string> = {
  updated_at: msg("Last user message"),
  created_at: msg("Created at"),
  manual: msg("Manual"),
};
const isSidebarProjectSortOrder = Schema.is(SidebarProjectSortOrder);

function ProjectOrderRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      {...setting("project-order")}
      description={<T>Order of projects in the sidebar project picker and command palette.</T>}
      resetAction={
        settings.sidebarProjectSortOrder !== DEFAULT_UNIFIED_SETTINGS.sidebarProjectSortOrder ? (
          <SettingResetButton
            ariaLabel={gt`Reset project order to default`}
            onClick={() =>
              updateSettings({
                sidebarProjectSortOrder: DEFAULT_UNIFIED_SETTINGS.sidebarProjectSortOrder,
              })
            }
          />
        ) : null
      }
      control={
        <Select
          value={settings.sidebarProjectSortOrder}
          onValueChange={(value) => {
            if (isSidebarProjectSortOrder(value)) {
              updateSettings({ sidebarProjectSortOrder: value });
            }
          }}
        >
          <SelectTrigger
            size="sm"
            className="w-full sm:w-auto sm:min-w-44!"
            aria-label={gt`Project order`}
          >
            <SelectValue>
              {m(SIDEBAR_PROJECT_SORT_ORDER_LABELS[settings.sidebarProjectSortOrder])}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            {SidebarProjectSortOrder.literals.map((sortOrder) => (
              <SelectItem hideIndicator key={sortOrder} value={sortOrder}>
                {m(SIDEBAR_PROJECT_SORT_ORDER_LABELS[sortOrder])}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
    />
  );
}

function WorkingShelfRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      {...setting("working-shelf")}
      description={
        <T>
          Fold working and monitoring chats into a Working section. They return to the top of the
          inbox when they need you. The boring sidebar has no Working section.
        </T>
      }
      resetAction={
        settings.sidebarWorkingShelfEnabled !==
        DEFAULT_UNIFIED_SETTINGS.sidebarWorkingShelfEnabled ? (
          <SettingResetButton
            ariaLabel={gt`Reset working section to default`}
            onClick={() =>
              updateSettings({
                sidebarWorkingShelfEnabled: DEFAULT_UNIFIED_SETTINGS.sidebarWorkingShelfEnabled,
              })
            }
          />
        ) : null
      }
      control={
        <Switch
          checked={settings.sidebarWorkingShelfEnabled}
          onCheckedChange={(checked) =>
            updateSettings({ sidebarWorkingShelfEnabled: Boolean(checked) })
          }
          aria-label={gt`Working section`}
        />
      }
    />
  );
}

function ChatShortcutNumbersRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      {...setting("chat-shortcut-numbers")}
      description={
        <T>
          Number chats in the sidebar while you hold the shortcut key, such as Ctrl or ⌘. The
          shortcuts work even when this is off.
        </T>
      }
      resetAction={
        settings.sidebarJumpHintsEnabled !== DEFAULT_UNIFIED_SETTINGS.sidebarJumpHintsEnabled ? (
          <SettingResetButton
            ariaLabel={gt`Reset chat shortcut numbers to default`}
            onClick={() =>
              updateSettings({
                sidebarJumpHintsEnabled: DEFAULT_UNIFIED_SETTINGS.sidebarJumpHintsEnabled,
              })
            }
          />
        ) : null
      }
      control={
        <Switch
          checked={settings.sidebarJumpHintsEnabled}
          onCheckedChange={(checked) =>
            updateSettings({ sidebarJumpHintsEnabled: Boolean(checked) })
          }
          aria-label={gt`Chat shortcut numbers`}
        />
      }
    />
  );
}

function BoringSidebarRow() {
  const searchableSetting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const gt = useGT();
  return (
    <SettingsRow
      {...searchableSetting("boring-sidebar")}
      status={<T>Beta. It can change in any update.</T>}
      devicePreference
      description={gt`Group sidebar chats into project folders. Pinned chats stay on top, and Snoozed and Settled stay below the folders.`}
      control={
        <Switch
          checked={settings.boringSidebarEnabled}
          onCheckedChange={(checked) => updateSettings({ boringSidebarEnabled: Boolean(checked) })}
          aria-label={gt`Boring sidebar (group by project)`}
        />
      }
    >
      {settings.boringSidebarEnabled ? (
        <div className="mt-2 mb-2 border-l-2 border-border/60 ps-3">
          <BoringSidebarMultilineRow />
        </div>
      ) : null}
    </SettingsRow>
  );
}

function BoringSidebarMultilineRow() {
  const searchableSetting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const gt = useGT();
  return (
    <SettingsRow
      {...searchableSetting("boring-sidebar-multiline")}
      devicePreference
      className="px-0 py-2 sm:px-0"
      description={gt`Show folder chats on two lines: the title, then the items you place on the sidebar chat card in Sidebar chat rows.`}
      control={
        <Switch
          checked={settings.boringSidebarMultilineRows}
          onCheckedChange={(checked) =>
            updateSettings({ boringSidebarMultilineRows: Boolean(checked) })
          }
          aria-label={gt`Two-line folder rows`}
        />
      }
    />
  );
}

function ThreadGroupTintRow() {
  const searchableSetting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const gt = useGT();
  return (
    <SettingsRow
      {...searchableSetting("thread-group-tint")}
      status={<T>Beta. It can change in any update.</T>}
      devicePreference
      description={gt`Tint a chat group and its chats with the group's icon color.`}
      control={
        <Switch
          checked={settings.sidebarThreadGroupTint}
          onCheckedChange={(checked) =>
            updateSettings({ sidebarThreadGroupTint: Boolean(checked) })
          }
          aria-label={gt`Group color background`}
        />
      }
    />
  );
}

function ThreadGroupsRow() {
  const searchableSetting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const gt = useGT();
  return (
    <SettingsRow
      serverScoped
      {...searchableSetting("thread-groups")}
      status={<T>Beta. It can change in any update.</T>}
      settingKeys={["threadGroupsEnabled"]}
      description={gt`In the sidebar, choose Add to group… or Move to group… (under Organize if shown). Forks and agent-started chats join automatically. Subagents stay separate.`}
      control={
        <ScopedSwitch
          settingKeys={["threadGroupsEnabled"]}
          checked={settings.threadGroupsEnabled}
          onCheckedChange={(checked) => updateSettings({ threadGroupsEnabled: Boolean(checked) })}
          aria-label={gt`Chat groups`}
        />
      }
    />
  );
}

const DIFF_LAYOUT_LABELS: Record<DiffLayout, string | Msg> = {
  stacked: msg({ context: "diff layout" })`Stacked`,
  split: msg({ context: "diff layout" })`Split`,
};

function DiffLayoutRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const messages = useMessages();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      {...setting("diff-layout")}
      description={gt`Show diffs stacked or side by side. The toggle in the diff toolbar changes this too.`}
      resetAction={
        settings.diffLayout !== DEFAULT_UNIFIED_SETTINGS.diffLayout ? (
          <SettingResetButton
            ariaLabel={gt`Reset diff layout to default`}
            onClick={() => updateSettings({ diffLayout: DEFAULT_UNIFIED_SETTINGS.diffLayout })}
          />
        ) : null
      }
      control={
        <Select
          value={settings.diffLayout}
          onValueChange={(value) => {
            if (value === "stacked" || value === "split") {
              updateSettings({ diffLayout: value });
            }
          }}
        >
          <SelectTrigger size="sm" className="w-full sm:w-40" aria-label={gt`Diff layout`}>
            <SelectValue>{messages(DIFF_LAYOUT_LABELS[settings.diffLayout])}</SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            <SelectItem hideIndicator value="stacked">
              {messages(DIFF_LAYOUT_LABELS.stacked)}
            </SelectItem>
            <SelectItem hideIndicator value="split">
              {messages(DIFF_LAYOUT_LABELS.split)}
            </SelectItem>
          </SelectPopup>
        </Select>
      }
    />
  );
}

function HideWhitespaceRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      {...setting("hide-whitespace-changes")}
      description={gt`Set whether the diff panel ignores whitespace-only edits by default.`}
      resetAction={
        settings.diffIgnoreWhitespace !== DEFAULT_UNIFIED_SETTINGS.diffIgnoreWhitespace ? (
          <SettingResetButton
            ariaLabel={gt`Reset diff whitespace changes to default`}
            onClick={() =>
              updateSettings({
                diffIgnoreWhitespace: DEFAULT_UNIFIED_SETTINGS.diffIgnoreWhitespace,
              })
            }
          />
        ) : null
      }
      control={
        <Switch
          checked={settings.diffIgnoreWhitespace}
          onCheckedChange={(checked) => updateSettings({ diffIgnoreWhitespace: Boolean(checked) })}
          aria-label={gt`Hide whitespace changes by default`}
        />
      }
    />
  );
}

function DiffFileStateRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      {...setting("default-diff-file-state")}
      description={gt`Start with files expanded or collapsed when opening diffs or a pull request's Code tab.`}
      resetAction={
        settings.diffFilesCollapsed !== DEFAULT_UNIFIED_SETTINGS.diffFilesCollapsed ? (
          <SettingResetButton
            ariaLabel={gt`Reset default diff file state to default`}
            onClick={() =>
              updateSettings({
                diffFilesCollapsed: DEFAULT_UNIFIED_SETTINGS.diffFilesCollapsed,
              })
            }
          />
        ) : null
      }
      control={
        <Select
          value={settings.diffFilesCollapsed ? "collapsed" : "expanded"}
          onValueChange={(value) => {
            if (value === "expanded" || value === "collapsed") {
              updateSettings({ diffFilesCollapsed: value === "collapsed" });
            }
          }}
        >
          <SelectTrigger
            size="sm"
            className="w-full sm:w-40"
            aria-label={gt`Default diff file state`}
          >
            <SelectValue>{settings.diffFilesCollapsed ? gt`Collapsed` : gt`Expanded`}</SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            <SelectItem hideIndicator value="expanded">
              <T>Expanded</T>
            </SelectItem>
            <SelectItem hideIndicator value="collapsed">
              <T>Collapsed</T>
            </SelectItem>
          </SelectPopup>
        </Select>
      }
    />
  );
}

function DiffColorsSettingsRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      {...setting("diff-color-scheme")}
      description={gt`Choose colors for additions and deletions, including change counts.`}
      resetAction={
        settings.diffColorScheme !== DEFAULT_UNIFIED_SETTINGS.diffColorScheme ? (
          <SettingResetButton
            ariaLabel={gt`Reset diff colors to default`}
            onClick={() =>
              updateSettings({ diffColorScheme: DEFAULT_UNIFIED_SETTINGS.diffColorScheme })
            }
          />
        ) : null
      }
      control={
        <div className="w-full sm:w-auto sm:min-w-40">
          <Select
            value={settings.diffColorScheme}
            onValueChange={(value) => {
              if (value === "red-green" || value === "blue-orange")
                updateSettings({ diffColorScheme: value });
            }}
          >
            <SelectTrigger size="sm" className="w-full min-w-0" aria-label={gt`Diff colors`}>
              <span
                aria-hidden="true"
                className={
                  settings.diffColorScheme === "blue-orange"
                    ? "flex shrink-0 flex-row-reverse gap-1"
                    : "flex shrink-0 gap-1"
                }
              >
                <span className="size-2 rounded-full bg-diff-deletion" />
                <span className="size-2 rounded-full bg-diff-addition" />
              </span>
              <SelectValue>
                {settings.diffColorScheme === "blue-orange" ? gt`Blue & orange` : gt`Red & green`}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              <SelectItem value="red-green">
                <T>Red & green (default)</T>
              </SelectItem>
              <SelectItem value="blue-orange">
                <T>Blue & orange</T>
              </SelectItem>
            </SelectPopup>
          </Select>
        </div>
      }
    />
  );
}

function ProactivePanelsRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      {...setting("proactive-panels")}
      description={gt`Open active subagents and linked pull requests first. Otherwise, open Changes for edits to at least 3 files or 50 lines.`}
      resetAction={
        settings.proactivePanelsEnabled !== DEFAULT_UNIFIED_SETTINGS.proactivePanelsEnabled ? (
          <SettingResetButton
            ariaLabel={gt`Reset proactive panels to default`}
            onClick={() =>
              updateSettings({
                proactivePanelsEnabled: DEFAULT_UNIFIED_SETTINGS.proactivePanelsEnabled,
              })
            }
          />
        ) : null
      }
      control={
        <Switch
          checked={settings.proactivePanelsEnabled}
          onCheckedChange={(checked) =>
            updateSettings({ proactivePanelsEnabled: Boolean(checked) })
          }
          aria-label={gt`Open subagents, pull requests, and changes panels proactively`}
        />
      }
    />
  );
}

function SharedPanelWidthRow() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      {...searchableSetting("shared-panel-width")}
      description={gt`Use one right panel width in every chat. When off, each chat keeps its own width.`}
      resetAction={
        settings.sharedPanelWidth !== DEFAULT_UNIFIED_SETTINGS.sharedPanelWidth ? (
          <SettingResetButton
            ariaLabel={gt`Reset shared panel width to default`}
            onClick={() =>
              updateSettings({ sharedPanelWidth: DEFAULT_UNIFIED_SETTINGS.sharedPanelWidth })
            }
          />
        ) : null
      }
      control={
        <Switch
          checked={settings.sharedPanelWidth}
          onCheckedChange={(checked) => updateSettings({ sharedPanelWidth: Boolean(checked) })}
          aria-label={gt`Use the same right panel width in every chat`}
        />
      }
    />
  );
}

function PanelAnimationsRow() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const panelAnimationDurationRatio =
    (settings.panelAnimationDurationMs - MIN_PANEL_ANIMATION_DURATION_MS) /
    (MAX_PANEL_ANIMATION_DURATION_MS - MIN_PANEL_ANIMATION_DURATION_MS);
  const panelAnimationDurationSliderStyle = {
    "--settings-slider-progress": `${panelAnimationDurationRatio * 100}%`,
    "--settings-slider-fill-offset": `${0.5 - panelAnimationDurationRatio}rem`,
  } as CSSProperties;
  return (
    <SettingsRow
      {...searchableSetting("panel-animations")}
      description={gt`Set how fast panels open and close.`}
      control={
        <div className="grid w-full grid-cols-[5rem_minmax(0,1fr)] items-center gap-3 sm:w-auto sm:grid-cols-[7rem_13rem] sm:gap-4">
          <PanelAnimationsPreview durationMs={settings.panelAnimationDurationMs} />
          <div className="flex w-full items-center gap-3">
            <output
              className="min-w-16 rounded-md bg-muted px-2 py-1 text-center font-mono text-xs font-medium tabular-nums text-foreground"
              htmlFor="panel-animation-duration"
            >
              {settings.panelAnimationDurationMs} ms
            </output>
            <input
              aria-label={gt`Panel animation duration`}
              className="settings-slider min-w-0 flex-1"
              id="panel-animation-duration"
              max={MAX_PANEL_ANIMATION_DURATION_MS}
              min={MIN_PANEL_ANIMATION_DURATION_MS}
              onChange={(event) => {
                const panelAnimationDurationMs = Number(event.currentTarget.value);
                if (
                  Number.isInteger(panelAnimationDurationMs) &&
                  panelAnimationDurationMs >= MIN_PANEL_ANIMATION_DURATION_MS &&
                  panelAnimationDurationMs <= MAX_PANEL_ANIMATION_DURATION_MS
                ) {
                  updateSettings({ panelAnimationDurationMs });
                }
              }}
              step={25}
              style={panelAnimationDurationSliderStyle}
              type="range"
              value={settings.panelAnimationDurationMs}
            />
          </div>
        </div>
      }
      resetAction={
        settings.panelAnimationDurationMs !== DEFAULT_UNIFIED_SETTINGS.panelAnimationDurationMs ? (
          <SettingResetButton
            ariaLabel={gt`Reset panel animations to default`}
            onClick={() =>
              updateSettings({
                panelAnimationDurationMs: DEFAULT_UNIFIED_SETTINGS.panelAnimationDurationMs,
              })
            }
          />
        ) : null
      }
    />
  );
}

function EnvironmentIdentificationRow() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const environmentStageLabel = useEnvironmentStageLabel();
  const environmentStageVariant = resolveEnvironmentStage(environmentStageLabel);
  const environmentIdentificationOptionList =
    environmentIdentificationOptions(environmentStageVariant);
  const environmentIdentificationLabel = m(
    environmentIdentificationOptionList.find(
      ([value]) => value === settings.environmentIdentificationMode,
    )?.[1] ?? ENVIRONMENT_IDENTIFICATION_LABELS[settings.environmentIdentificationMode],
  );
  const effectiveEnvironmentIdentificationMode = useEnvironmentIdentificationMode();
  const themeHidesEnvironmentArtwork =
    effectiveEnvironmentIdentificationMode === "pill" &&
    resolveSidebarStageBackdropVariant(
      environmentStageLabel,
      settings.environmentIdentificationMode,
    ) !== null;
  const environmentIdentificationDescription = themeHidesEnvironmentArtwork
    ? environmentStageVariant
      ? gt`Only built-in themes show artwork, so this theme shows the version pill.`
      : gt`Only built-in themes show artwork.`
    : environmentStageVariant
      ? gt`Choose how Dev and Nightly environments are identified.`
      : gt`Show Dev or Nightly artwork in the sidebar header.`;
  return (
    <SettingsRow
      {...searchableSetting("environment-identification")}
      description={environmentIdentificationDescription}
      resetAction={
        settings.environmentIdentificationMode !== DEFAULT_ENVIRONMENT_IDENTIFICATION_MODE ? (
          <SettingResetButton
            ariaLabel={gt`Reset environment identification to default`}
            onClick={() =>
              updateSettings({
                environmentIdentificationMode: DEFAULT_ENVIRONMENT_IDENTIFICATION_MODE,
              })
            }
          />
        ) : null
      }
      control={
        <Select
          value={settings.environmentIdentificationMode}
          onValueChange={(value) => {
            const option = environmentIdentificationOptionList.find(
              ([optionValue]) => optionValue === value,
            );
            if (option) updateSettings({ environmentIdentificationMode: option[0] });
          }}
        >
          <SelectTrigger
            size="sm"
            className="w-full sm:w-40"
            aria-label={gt`Environment identification`}
          >
            <SelectValue>{environmentIdentificationLabel}</SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            {environmentIdentificationOptionList.map(([value, label]) => (
              <SelectItem hideIndicator key={value} value={value}>
                {m(label)}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
    />
  );
}
