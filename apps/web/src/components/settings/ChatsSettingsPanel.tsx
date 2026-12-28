import {
  DEFAULT_UNIFIED_SETTINGS,
  MAX_SIDEBAR_AUTO_SETTLE_AFTER_DAYS,
  MIN_SIDEBAR_AUTO_SETTLE_AFTER_DAYS,
  type ResponseStreamingMode,
  ToolCallVisibility,
} from "@concordia/contracts/settings";
import { createModelSelection, pickModelSelection } from "@concordia/shared/model";
import { resolvePastedPath } from "@concordia/shared/path";
import { ProviderDriverKind, type ProviderInstanceId } from "@concordia/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import { msg, type Msg, part, plural, T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import {
  DEFAULT_RESIZE_IMAGE_ATTACHMENTS,
  useResizeImageAttachments,
} from "../../hooks/useResizeImageAttachments";
import { isMacPlatform } from "../../lib/utils";
import {
  getTextGenerationModelOptionsByInstance,
  resolveAppModelSelectionState,
  selectsPlanAgent,
} from "../../modelSelection";
import { useEnvironmentProvidersIgnoringCheckedAt } from "../../state/environments";
import { EMPTY_SERVER_PROVIDERS } from "../../state/server";
import { useTextGenerationTargets } from "../../textGenerators";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { TraitsPicker } from "../chat/TraitsPicker";
import { DraftInput } from "../ui/draft-input";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import { ProjectDefaultsSettings } from "./ProjectDefaultsSettings";
import { ScopedSwitch } from "./ScopedSwitch";
import { SettingsFold, SettingsMergedRow, SettingsMore } from "./SettingsFold";
import {
  autoSettleDaysField,
  cancelAutoSettleDaysField,
  commitAutoSettleDaysField,
  editAutoSettleDaysField,
  failAutoSettleDaysField,
  syncAutoSettleDaysField,
} from "./SettingsPanels.logic";
import { useSettingsScope } from "./SettingsScopeContext";
import {
  SETTINGS_PICKER_TRIGGER_CLASSNAME,
  SettingResetButton,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { SettingsSignpost } from "./SettingsSignpost";
import { SnoozePresetsRow } from "./SnoozePresetsSettings";
import { ThreadTitleInstructionsSettings } from "./ThreadTitleInstructionsSettings";
import { useScopedModelDisabledReason } from "./useScopedModelAvailability";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "./useScopedSettings";

const MODIFIER_LABEL = isMacPlatform(navigator.platform) ? "⌘" : "Ctrl";

export function ChatsSettingsPanel() {
  const gt = useGT();
  const settings = useScopedSettings();
  const { connectedEnvironments, scope } = useSettingsScope();
  const isProjectScope = scope.kind === "project" || scope.kind === "checkout";
  const days = settings.sidebarAutoSettleAfterDays;
  const inactive =
    days === null
      ? gt`Quiet chats stay where they are.`
      : gt`${plural(
          { count: days },
          {
            one: part`Chats without activity for ${{ count: days }} day settle.`,
            other: part`Chats without activity for ${{ count: days }} days settle.`,
          },
        )}`;
  return (
    <SettingsPageContainer>
      <ProjectDefaultsSettings category="general" />
      <SettingsSection id="chat-behavior" title={gt`While you work`}>
        <FollowUpBehaviorRow />
        {connectedEnvironments.length > 0 ? (
          <SettingsMergedRow
            fold="auto-settle"
            summary={
              settings.sidebarAutoSettleOnMerge
                ? gt`${{ inactive }} Merged ones settle too.`
                : gt`${{ inactive }} Merged ones stay.`
            }
          >
            <AutoSettleRows />
          </SettingsMergedRow>
        ) : null}
        <SettingsSignpost
          title={gt`Ask before deleting a chat`}
          description={gt`When the app asks "Are you sure?", also for archiving and terminals.`}
          to="/settings/alerts"
          hash="delete-confirmation"
        />
      </SettingsSection>
      <SettingsMore>
        <SettingsFold fold="reading-chats" summary={gt`Tool calls, streaming, where chats open`}>
          <ToolCallVisibilityRow />
          <ResponseStreamingRow />
          <OpenAtLastMessageRow />
          <SideThreadTargetRow />
        </SettingsFold>
        <SettingsFold
          fold="writing-messages"
          summary={gt`Rich text, skills, suggestions, time, images`}
        >
          <RichTextComposerRow />
          <SkillsInSlashMenuRow />
          <PromptSuggestionsRow />
          <TellAgentsTimeRow />
          <ResizeImageAttachmentsRow />
        </SettingsFold>
        <SettingsFold fold="text-generation" summary={gt`Fallback, chat titles and generated text`}>
          {isProjectScope ? null : <ProjectDefaultsSettings category="fallback" />}
          <TextGenerationModelRow />
          <ThreadTitleInstructionsSettings />
        </SettingsFold>
        <SettingsFold
          fold="snooze-and-projects"
          summary={gt`Snooze times, and where projects are added`}
        >
          {isProjectScope ? null : <SnoozePresetsRow />}
          <AddProjectStartsInRow />
          <GhqCloneLayoutRow />
        </SettingsFold>
      </SettingsMore>
    </SettingsPageContainer>
  );
}

function FollowUpBehaviorRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      devicePreference
      {...setting("follow-up-behavior")}
      description={
        settings.sendShortcut === "mod-enter-multiline"
          ? gt`Queue follow-ups while the agent runs or steer the current run. Press ${{ modifier: MODIFIER_LABEL }} + Enter for single-line prompts or ${{ modifier: MODIFIER_LABEL }} + Shift + Enter for multiline prompts to do the opposite for one message.`
          : settings.sendShortcut === "mod-enter"
            ? gt`Queue follow-ups while the agent runs or steer the current run. Press ${{ modifier: MODIFIER_LABEL }} + Shift + Enter to do the opposite for one message.`
            : gt`Queue follow-ups while the agent runs or steer the current run. Press ${{ modifier: MODIFIER_LABEL }} + Enter to do the opposite for one message.`
      }
      resetAction={
        settings.followUpBehavior !== DEFAULT_UNIFIED_SETTINGS.followUpBehavior ? (
          <SettingResetButton
            ariaLabel={gt`Reset follow-up behavior to default`}
            onClick={() =>
              updateSettings({
                followUpBehavior: DEFAULT_UNIFIED_SETTINGS.followUpBehavior,
              })
            }
          />
        ) : null
      }
      control={
        <Select
          value={settings.followUpBehavior}
          onValueChange={(value) => {
            if (value === "queue" || value === "steer") {
              updateSettings({ followUpBehavior: value });
            }
          }}
        >
          <SelectTrigger size="sm" className="w-auto min-w-0" aria-label={gt`Follow-up behavior`}>
            <SelectValue>
              {settings.followUpBehavior === "queue" ? gt`Queue` : gt`Steer`}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            <SelectItem value="queue">
              <T>Queue</T>
            </SelectItem>
            <SelectItem value="steer">
              <T>Steer</T>
            </SelectItem>
          </SelectPopup>
        </Select>
      }
    />
  );
}

const AUTO_SETTLE_DEFAULT_DAYS = DEFAULT_UNIFIED_SETTINGS.sidebarAutoSettleAfterDays ?? 7;

function AutoSettleDaysInput({
  value,
  onCommit,
}: {
  value: number;
  onCommit: (days: number, options: { onFailed: () => void }) => void;
}) {
  const gt = useGT();
  const [stored, setField] = useState(() => autoSettleDaysField(value));
  const field = syncAutoSettleDaysField(stored, value);
  if (field !== stored) setField(field);

  const commit = () => {
    const next = commitAutoSettleDaysField(field);
    setField(next.field);
    if (next.submit === null) return;
    const { revision } = next.field;
    onCommit(next.submit, {
      onFailed: () => setField((current) => failAutoSettleDaysField(current, revision)),
    });
  };

  return (
    <Input
      size="sm"
      type="number"
      min={MIN_SIDEBAR_AUTO_SETTLE_AFTER_DAYS}
      max={MAX_SIDEBAR_AUTO_SETTLE_AFTER_DAYS}
      className="w-full sm:w-24"
      value={field.draft}
      onChange={(event) => setField(editAutoSettleDaysField(field, event.target.value))}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) {
          // Base UI's Escape dismiss skips isComposing, not a bare keyCode 229 from an IME.
          if (event.key === "Escape") event.stopPropagation();
          return;
        }
        if (event.key === "Enter") commit();
        if (event.key === "Escape" && field.dirty) {
          // An unhandled Escape closes the settings page, and the blur that follows would save.
          event.preventDefault();
          event.stopPropagation();
          setField(cancelAutoSettleDaysField(field));
        }
      }}
      aria-label={gt`Days of inactivity before auto-settle`}
    />
  );
}

function AutoSettleRows() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const { connectedEnvironments } = useSettingsScope();
  const supportsAutoSettlementScope = connectedEnvironments.every(
    (target) => target.serverConfig?.environment.capabilities.threadAutoSettlementScope === true,
  );
  return (
    <>
      <SettingsRow
        serverScoped
        settingKeys={["sidebarAutoSettleOnMerge"]}
        {...setting("auto-settle-merged-threads")}
        description={gt`Settle a chat when its pull request merges. Closed pull requests still settle automatically.`}
        resetAction={
          settings.sidebarAutoSettleOnMerge !==
          DEFAULT_UNIFIED_SETTINGS.sidebarAutoSettleOnMerge ? (
            <SettingResetButton
              ariaLabel={gt`Reset auto-settle on merge to default`}
              onClick={() =>
                updateSettings({
                  sidebarAutoSettleOnMerge: DEFAULT_UNIFIED_SETTINGS.sidebarAutoSettleOnMerge,
                })
              }
            />
          ) : null
        }
        control={
          <ScopedSwitch
            settingKeys={["sidebarAutoSettleOnMerge"]}
            checked={settings.sidebarAutoSettleOnMerge}
            onCheckedChange={(checked) =>
              updateSettings({ sidebarAutoSettleOnMerge: Boolean(checked) })
            }
            aria-label={gt`Auto-settle merged chats`}
          />
        }
      />

      <SettingsRow
        serverScoped
        settingKeys={["sidebarAutoSettleAfterDays"]}
        {...setting("auto-settle-inactive-threads")}
        description={gt`Sidebar chats with no activity for this long settle automatically.`}
        resetAction={
          settings.sidebarAutoSettleAfterDays !==
          DEFAULT_UNIFIED_SETTINGS.sidebarAutoSettleAfterDays ? (
            <SettingResetButton
              ariaLabel={gt`Reset auto-settle to default`}
              onClick={() =>
                updateSettings({
                  sidebarAutoSettleAfterDays: DEFAULT_UNIFIED_SETTINGS.sidebarAutoSettleAfterDays,
                })
              }
            />
          ) : null
        }
        control={
          <ScopedSwitch
            settingKeys={["sidebarAutoSettleAfterDays"]}
            checked={settings.sidebarAutoSettleAfterDays !== null}
            onCheckedChange={(checked) =>
              updateSettings({
                sidebarAutoSettleAfterDays: checked ? AUTO_SETTLE_DEFAULT_DAYS : null,
              })
            }
            aria-label={gt`Auto-settle inactive chats`}
          />
        }
      />
      {settings.sidebarAutoSettleAfterDays !== null ? (
        <SettingsRow
          serverScoped
          settingKeys={["sidebarAutoSettleAfterDays"]}
          title={setting("days-before-auto-settle").title}
          description={gt`Any new activity un-settles a chat automatically.`}
          control={
            <AutoSettleDaysInput
              value={settings.sidebarAutoSettleAfterDays}
              onCommit={(days, options) =>
                updateSettings({ sidebarAutoSettleAfterDays: days }, options)
              }
            />
          }
        />
      ) : null}
      {settings.sidebarAutoSettleAfterDays !== null && supportsAutoSettlementScope ? (
        <SettingsRow
          serverScoped
          settingKeys={["sidebarAutoSettleKeepPullRequests"]}
          title={gt`Keep chats with a PR`}
          description={gt`Inactivity does not settle chats with a pull request. Merge and close still do.`}
          control={
            <ScopedSwitch
              settingKeys={["sidebarAutoSettleKeepPullRequests"]}
              checked={settings.sidebarAutoSettleKeepPullRequests}
              onCheckedChange={(checked) =>
                updateSettings({ sidebarAutoSettleKeepPullRequests: checked })
              }
              aria-label={gt`Keep chats with a PR`}
            />
          }
        />
      ) : null}
    </>
  );
}

const TOOL_CALL_VISIBILITY_LABELS: Record<ToolCallVisibility, string | Msg> = {
  showAll: msg("Show all"),
  hideSuccessful: msg("Hide successful"),
  hideAll: msg("Hide all"),
  zen: msg({ context: "tool call visibility" })`Zen`,
};

const isToolCallVisibility = Schema.is(ToolCallVisibility);

function ToolCallVisibilityRow() {
  const messages = useMessages();
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      devicePreference
      {...setting("tool-call-visibility")}
      description={gt`Hide the commands, edits, and searches agents run. Hide successful keeps failures. Zen shows only final answers. Approvals, questions, and errors always show.`}
      resetAction={
        settings.toolCallVisibility !== DEFAULT_UNIFIED_SETTINGS.toolCallVisibility ? (
          <SettingResetButton
            ariaLabel={gt`Reset tool calls in chat to default`}
            onClick={() =>
              updateSettings({ toolCallVisibility: DEFAULT_UNIFIED_SETTINGS.toolCallVisibility })
            }
          />
        ) : null
      }
      control={
        <Select
          value={settings.toolCallVisibility}
          onValueChange={(value) => {
            if (isToolCallVisibility(value)) updateSettings({ toolCallVisibility: value });
          }}
        >
          <SelectTrigger size="sm" className="w-full sm:w-40" aria-label={gt`Tool calls in chat`}>
            <SelectValue>
              {messages(TOOL_CALL_VISIBILITY_LABELS[settings.toolCallVisibility])}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            {ToolCallVisibility.literals.map((value) => (
              <SelectItem key={value} value={value}>
                {messages(TOOL_CALL_VISIBILITY_LABELS[value])}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
    />
  );
}

const RESPONSE_STREAMING_MODE_LABELS: Record<ResponseStreamingMode, string> = {
  turn: msg("Wait for the full response"),
  paragraph: msg("Show finished paragraphs"),
};

const RESPONSE_STREAMING_MODE_DESCRIPTIONS: Record<ResponseStreamingMode, string> = {
  turn: msg("Text appears once the agent finishes its turn."),
  paragraph: msg("Each paragraph or code block appears as soon as it is complete."),
};

function ResponseStreamingRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const messages = useMessages();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const mixedResponseStreamingMode = useScopedSettingsMixed(["responseStreamingMode"]);
  return (
    <SettingsRow
      serverScoped
      settingKeys={["responseStreamingMode"]}
      {...setting("response-streaming")}
      description={
        mixedResponseStreamingMode
          ? gt`The selected targets use different streaming modes.`
          : messages(RESPONSE_STREAMING_MODE_DESCRIPTIONS[settings.responseStreamingMode])
      }
      resetAction={
        settings.responseStreamingMode !== DEFAULT_UNIFIED_SETTINGS.responseStreamingMode ? (
          <SettingResetButton
            ariaLabel={gt`Reset response streaming to default`}
            onClick={() =>
              updateSettings({
                responseStreamingMode: DEFAULT_UNIFIED_SETTINGS.responseStreamingMode,
              })
            }
          />
        ) : null
      }
      control={
        <Select
          value={mixedResponseStreamingMode ? null : settings.responseStreamingMode}
          onValueChange={(value) => {
            if (value === "turn" || value === "paragraph") {
              updateSettings({ responseStreamingMode: value });
            }
          }}
        >
          <SelectTrigger size="sm" className="w-full sm:w-56" aria-label={gt`Response streaming`}>
            <SelectValue>
              {(value: ResponseStreamingMode | null) =>
                value === null ? gt`Mixed` : messages(RESPONSE_STREAMING_MODE_LABELS[value])
              }
            </SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            <SelectItem hideIndicator value="turn">
              {messages(RESPONSE_STREAMING_MODE_LABELS.turn)}
            </SelectItem>
            <SelectItem hideIndicator value="paragraph">
              {messages(RESPONSE_STREAMING_MODE_LABELS.paragraph)}
            </SelectItem>
          </SelectPopup>
        </Select>
      }
    />
  );
}

function OpenAtLastMessageRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      devicePreference
      {...setting("open-threads-at-last-user-message")}
      description={gt`Show your last message at the top with the reply below it, instead of jumping to the end.`}
      resetAction={
        settings.openThreadsAtLastUserMessage !==
        DEFAULT_UNIFIED_SETTINGS.openThreadsAtLastUserMessage ? (
          <SettingResetButton
            ariaLabel={gt`Reset open chats at your last message to default`}
            onClick={() =>
              updateSettings({
                openThreadsAtLastUserMessage: DEFAULT_UNIFIED_SETTINGS.openThreadsAtLastUserMessage,
              })
            }
          />
        ) : null
      }
      control={
        <Switch
          checked={settings.openThreadsAtLastUserMessage}
          onCheckedChange={(checked) =>
            updateSettings({ openThreadsAtLastUserMessage: Boolean(checked) })
          }
          aria-label={gt`Open chats at your last message`}
        />
      }
    />
  );
}

function TellAgentsTimeRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      serverScoped
      settingKeys={["tellAgentsTime"]}
      {...setting("tell-agents-time")}
      description={gt`Each message carries the time it was sent and how long the chat was quiet, so an agent knows when you were away.`}
      control={
        <ScopedSwitch
          settingKeys={["tellAgentsTime"]}
          checked={settings.tellAgentsTime}
          onCheckedChange={(checked) => updateSettings({ tellAgentsTime: Boolean(checked) })}
          aria-label={gt`Tell agents the time`}
        />
      }
    />
  );
}

function SideThreadTargetRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      devicePreference
      {...setting("side-thread-open-target")}
      description={
        settings.sideThreadOpenTarget === "panel"
          ? gt`Where a click opens a subagent, a side chat, or a chat on a linked environment. ${{ modifier: MODIFIER_LABEL }}-click or middle-click opens it in the main view instead.`
          : gt`Where a click opens a subagent, a side chat, or a chat on a linked environment. ${{ modifier: MODIFIER_LABEL }}-click or middle-click opens it in the side panel instead.`
      }
      resetAction={
        settings.sideThreadOpenTarget !== DEFAULT_UNIFIED_SETTINGS.sideThreadOpenTarget ? (
          <SettingResetButton
            ariaLabel={gt`Reset where subagents and side chats open to default`}
            onClick={() =>
              updateSettings({
                sideThreadOpenTarget: DEFAULT_UNIFIED_SETTINGS.sideThreadOpenTarget,
              })
            }
          />
        ) : null
      }
      control={
        <Select
          value={settings.sideThreadOpenTarget}
          onValueChange={(value) => {
            if (value === "panel" || value === "main") {
              updateSettings({ sideThreadOpenTarget: value });
            }
          }}
        >
          <SelectTrigger
            size="sm"
            className="w-auto min-w-0"
            aria-label={gt`Open subagents and side chats in`}
          >
            <SelectValue>
              {settings.sideThreadOpenTarget === "panel" ? gt`Side panel` : gt`Main view`}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            <SelectItem value="panel">
              <T>Side panel</T>
            </SelectItem>
            <SelectItem value="main">
              <T>Main view</T>
            </SelectItem>
          </SelectPopup>
        </Select>
      }
    />
  );
}

function RichTextComposerRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      devicePreference
      {...setting("composer-rich-text")}
      description={gt`Show formatted Markdown as you type.`}
      resetAction={
        settings.composerRichTextEnabled !== DEFAULT_UNIFIED_SETTINGS.composerRichTextEnabled ? (
          <SettingResetButton
            ariaLabel={gt`Reset rich text composer to default`}
            onClick={() =>
              updateSettings({
                composerRichTextEnabled: DEFAULT_UNIFIED_SETTINGS.composerRichTextEnabled,
              })
            }
          />
        ) : null
      }
      control={
        <Switch
          checked={settings.composerRichTextEnabled}
          onCheckedChange={(checked) =>
            updateSettings({ composerRichTextEnabled: Boolean(checked) })
          }
          aria-label={gt`Rich text composer`}
        />
      }
    />
  );
}

function SkillsInSlashMenuRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      devicePreference
      {...setting("skills-in-slash-menu")}
      description={gt`Also include skills in the / command menu. Skills always appear when you type $.`}
      resetAction={
        settings.showSkillsInSlashMenu !== DEFAULT_UNIFIED_SETTINGS.showSkillsInSlashMenu ? (
          <SettingResetButton
            ariaLabel={gt`Reset skills in slash menu to default`}
            onClick={() =>
              updateSettings({
                showSkillsInSlashMenu: DEFAULT_UNIFIED_SETTINGS.showSkillsInSlashMenu,
              })
            }
          />
        ) : null
      }
      control={
        <Switch
          checked={settings.showSkillsInSlashMenu}
          onCheckedChange={(checked) => updateSettings({ showSkillsInSlashMenu: Boolean(checked) })}
          aria-label={gt`Show skills in slash menu`}
        />
      }
    />
  );
}

function PromptSuggestionsRow() {
  const setting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const mixed = useScopedSettingsMixed(["promptSuggestionsEnabled"]);
  const gt = useGT();
  return (
    <SettingsRow
      serverScoped
      {...setting("prompt-suggestions")}
      settingKeys={["promptSuggestionsEnabled"]}
      description={gt`Show a predicted next message in the empty composer after a turn, for providers that support it. Tab uses it on web and desktop, Space on mobile. Each is an extra cached request on your plan. Open chats may need a restart to pick up a change.`}
      resetAction={
        mixed ||
        settings.promptSuggestionsEnabled !== DEFAULT_UNIFIED_SETTINGS.promptSuggestionsEnabled ? (
          <SettingResetButton
            ariaLabel={gt`Reset suggest next prompt to default`}
            onClick={() =>
              updateSettings({
                promptSuggestionsEnabled: DEFAULT_UNIFIED_SETTINGS.promptSuggestionsEnabled,
              })
            }
          />
        ) : null
      }
      control={
        <ScopedSwitch
          settingKeys={["promptSuggestionsEnabled"]}
          checked={settings.promptSuggestionsEnabled}
          onCheckedChange={(checked) =>
            updateSettings({ promptSuggestionsEnabled: Boolean(checked) })
          }
          aria-label={gt`Suggest next prompt`}
        />
      }
    />
  );
}

function ResizeImageAttachmentsRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const [resizeImageAttachments, setResizeImageAttachments] = useResizeImageAttachments();
  return (
    <SettingsRow
      {...setting("resize-image-attachments")}
      devicePreference
      description={gt`Scale attached images to at most 2000px on the longest edge. Turn off to keep original dimensions up to 10 MB; some providers reject oversized images in long chats. Saved on this device.`}
      resetAction={
        resizeImageAttachments !== DEFAULT_RESIZE_IMAGE_ATTACHMENTS ? (
          <SettingResetButton
            ariaLabel={gt`Reset image attachment resizing to default`}
            onClick={() => setResizeImageAttachments(DEFAULT_RESIZE_IMAGE_ATTACHMENTS)}
          />
        ) : null
      }
      control={
        <Switch
          checked={resizeImageAttachments}
          onCheckedChange={(checked) => setResizeImageAttachments(Boolean(checked))}
          aria-label={gt`Resize image attachments`}
        />
      }
    />
  );
}

const DEFAULT_DRIVER_KIND = ProviderDriverKind.make("codex");

function TextGenerationModelRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const navigate = useNavigate();
  const { environment, connectedEnvironments, target } = useSettingsScope();
  const environmentId = environment?.environmentId ?? null;
  const hasServerTargets = connectedEnvironments.length > 0;
  const providersByEnvironment = useEnvironmentProvidersIgnoringCheckedAt();
  const serverProviders =
    (environment?.serverConfig
      ? providersByEnvironment.get(environment.environmentId)
      : undefined) ?? EMPTY_SERVER_PROVIDERS;

  const textGenerationTargets = useTextGenerationTargets({
    environmentId,
    settings,
    providers: serverProviders.filter((provider) => provider.supportsTextGeneration !== false),
    projectId: target?.projectId ?? null,
    selections: [settings.textGenerationModelSelection],
  });
  const textGenerationProviders = textGenerationTargets.providers;
  const textGenerationModelSelection = resolveAppModelSelectionState(
    settings,
    textGenerationProviders,
    textGenerationTargets.entries,
  );
  const textGenInstanceId = textGenerationModelSelection.instanceId;
  const textGenModel = textGenerationModelSelection.model;
  const textGenModelOptions = textGenerationModelSelection.options;
  const textGenerationModelInstanceEntries = textGenerationTargets.entries;
  const hasTextGenerationProvider = textGenerationModelInstanceEntries.some(
    (entry) => entry.enabled && entry.isAvailable,
  );
  const textGenInstanceEntry = textGenerationModelInstanceEntries.find(
    (entry) => entry.instanceId === textGenInstanceId,
  );
  const textGenProvider: ProviderDriverKind =
    textGenInstanceEntry?.driverKind ?? DEFAULT_DRIVER_KIND;
  const textGenerationModelOptionsByInstance = getTextGenerationModelOptionsByInstance(
    settings,
    textGenerationProviders,
    textGenInstanceId,
    textGenModel,
  );
  const isTextGenerationModelDirty = !Equal.equals(
    settings.textGenerationModelSelection ?? null,
    DEFAULT_UNIFIED_SETTINGS.textGenerationModelSelection ?? null,
  );
  const textGenerationModelDisabledReason = useScopedModelDisabledReason(
    settings,
    textGenerationModelInstanceEntries,
    true,
  );
  const mixedTextGenerationModel = useScopedSettingsMixed(["textGenerationModelSelection"]);
  const usesChatAccount = settings.textGenerationModelSelection === null;

  return (
    <SettingsRow
      serverScoped
      settingKeys={["textGenerationModelSelection"]}
      {...setting("text-generation-model")}
      description={
        mixedTextGenerationModel
          ? gt`For chat titles and other short texts. Text generators from Accounts & limits also appear here.`
          : usesChatAccount || textGenInstanceEntry === undefined
            ? gt`For chat titles and other short texts. Each one goes to the account its chat runs on, never to another provider. Text generators from Accounts & limits also appear here.`
            : gt`For chat titles and other short texts. They all go to ${{ account: textGenInstanceEntry.displayName }}, whichever account a chat runs on. Text generators from Accounts & limits also appear here.`
      }
      resetAction={
        hasServerTargets && isTextGenerationModelDirty ? (
          <SettingResetButton
            ariaLabel={gt`Reset text generation model to default`}
            onClick={() =>
              updateSettings({
                textGenerationModelSelection: DEFAULT_UNIFIED_SETTINGS.textGenerationModelSelection,
              })
            }
          />
        ) : null
      }
      control={
        !hasServerTargets ? (
          <span className="text-sm text-muted-foreground">
            <T>Connect an environment to choose its text generation model.</T>
          </span>
        ) : !hasTextGenerationProvider ? (
          <span className="text-sm text-muted-foreground">
            <T>No text generation providers available.</T>
          </span>
        ) : (
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            <ProviderModelPicker
              environmentId={environmentId}
              activeInstanceId={textGenInstanceId}
              // No model is ticked while nobody chose one.
              model={usesChatAccount ? "" : textGenModel}
              lockedProvider={null}
              instanceEntries={textGenerationModelInstanceEntries}
              modelOptionsByInstance={textGenerationModelOptionsByInstance}
              triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
              {...(mixedTextGenerationModel
                ? { triggerLabel: gt`Mixed` }
                : usesChatAccount
                  ? { triggerLabel: gt`The chat's own account` }
                  : {})}
              getModelDisabledReason={textGenerationModelDisabledReason}
              {...(environmentId
                ? {
                    onOpenProviderSetup: (instanceId: ProviderInstanceId) => {
                      void navigate({
                        to: "/settings/accounts",
                        search: { environmentId, instanceId },
                      });
                    },
                  }
                : {})}
              onInstanceModelChange={(instanceId, model) => {
                const reason = textGenerationModelDisabledReason(instanceId, model);
                if (reason) {
                  toastManager.add({
                    type: "error",
                    title: gt`Text generation model not saved`,
                    description: reason,
                  });
                  return;
                }
                updateSettings({
                  textGenerationModelSelection: resolveAppModelSelectionState(
                    {
                      ...settings,
                      textGenerationModelSelection: pickModelSelection(
                        textGenerationModelSelection,
                        instanceId,
                        model,
                      ),
                    },
                    textGenerationProviders,
                    textGenerationTargets.entries,
                  ),
                });
              }}
            />
            {textGenInstanceEntry && !usesChatAccount ? (
              <TraitsPicker
                provider={textGenProvider}
                models={textGenInstanceEntry?.models ?? []}
                model={textGenModel}
                modelOptions={textGenModelOptions}
                allowPromptInjectedEffort={false}
                includePlanAgent={selectsPlanAgent(textGenModelOptions)}
                triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
                onModelOptionsChange={(nextOptions) => {
                  updateSettings({
                    textGenerationModelSelection: resolveAppModelSelectionState(
                      {
                        ...settings,
                        textGenerationModelSelection: createModelSelection(
                          textGenInstanceId,
                          textGenModel,
                          nextOptions,
                        ),
                      },
                      textGenerationProviders,
                      textGenerationTargets.entries,
                    ),
                  });
                }}
              />
            ) : null}
          </div>
        )
      }
    />
  );
}

function AddProjectStartsInRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const mixedAddProjectBaseDirectory = useScopedSettingsMixed(["addProjectBaseDirectory"]);
  return (
    <SettingsRow
      serverScoped
      settingKeys={["addProjectBaseDirectory"]}
      {...setting("add-project-starts-in")}
      description={gt`Leave empty to use "~/" when the Add Project browser opens.`}
      resetAction={
        settings.addProjectBaseDirectory !== DEFAULT_UNIFIED_SETTINGS.addProjectBaseDirectory ? (
          <SettingResetButton
            ariaLabel={gt`Reset add project base directory to default`}
            onClick={() =>
              updateSettings({
                addProjectBaseDirectory: DEFAULT_UNIFIED_SETTINGS.addProjectBaseDirectory,
              })
            }
          />
        ) : null
      }
      control={
        <DraftInput
          size="sm"
          className="w-full sm:w-72"
          value={mixedAddProjectBaseDirectory ? "" : settings.addProjectBaseDirectory}
          onCommit={(next) => updateSettings({ addProjectBaseDirectory: next })}
          normalizeDraft={resolvePastedPath}
          placeholder={mixedAddProjectBaseDirectory ? gt`Mixed` : "~/"}
          spellCheck={false}
          aria-label={gt`Add project base directory`}
        />
      }
    />
  );
}

function GhqCloneLayoutRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      serverScoped
      settingKeys={["ghqCloneLayout"]}
      {...setting("ghq-clone-layout")}
      description={gt`Clones go to github.com/owner/repo under the folder above, like ghq.`}
      resetAction={
        settings.ghqCloneLayout !== DEFAULT_UNIFIED_SETTINGS.ghqCloneLayout ? (
          <SettingResetButton
            ariaLabel={gt`Reset clone into host folders to default`}
            onClick={() =>
              updateSettings({ ghqCloneLayout: DEFAULT_UNIFIED_SETTINGS.ghqCloneLayout })
            }
          />
        ) : null
      }
      control={
        <ScopedSwitch
          settingKeys={["ghqCloneLayout"]}
          checked={settings.ghqCloneLayout}
          onCheckedChange={(checked) => updateSettings({ ghqCloneLayout: Boolean(checked) })}
          aria-label={gt`Clone into host folders`}
        />
      }
    />
  );
}
