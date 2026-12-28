import { DEFAULT_UNIFIED_SETTINGS, ScreenReaderAnnouncements } from "@concordia/contracts/settings";
import * as Schema from "effect/Schema";
import { msg, T, useGT, useMessages } from "gt-react";

import { isElectron } from "../../env";
import { NOTIFICATION_MODE_LABELS } from "../../threadNotifications";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { NotificationSettings } from "./NotificationSettings";
import { ScopedSwitch } from "./ScopedSwitch";
import { SettingsFold, SettingsMergedRow, SettingsMore } from "./SettingsFold";
import { SettingsSignpost } from "./SettingsSignpost";
import { SettingsScopeSentence } from "./SettingsScopeSentence";
import {
  SettingResetButton,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

export function AlertsSettingsPanel() {
  const gt = useGT();
  const m = useMessages();
  const settings = useScopedSettings();
  const alerts = m(NOTIFICATION_MODE_LABELS[settings.notificationMode]);
  const asksBefore = [
    ...(settings.confirmThreadDelete ? [gt`deleting a chat`] : []),
    ...(settings.confirmThreadArchive ? [gt`archiving a chat`] : []),
    ...(settings.confirmThreadUnpin ? [gt`unpinning a chat`] : []),
    ...(settings.confirmTerminalClose ? [gt`closing a terminal`] : []),
  ];
  return (
    <SettingsPageContainer>
      <SettingsSection id="questions" title={gt`Questions`}>
        <div className="py-2">
          <SettingsScopeSentence />
        </div>
        <AskInQuestionBoxRow />
        <SettingsSignpost
          title={gt`What agents may do without asking`}
          description={gt`The permissions that new chats start with.`}
          to="/settings/chats"
          hash="default-permissions"
        />
      </SettingsSection>
      <SettingsSection id="alerts" title={gt`Alerts`}>
        <SettingsMergedRow
          fold="notifications"
          summary={
            settings.inAppNotificationsEnabled
              ? gt`System alerts: ${{ alerts }}. In the app: on.`
              : gt`System alerts: ${{ alerts }}. In the app: off.`
          }
        >
          <NotificationSettings />
          <InAppNotificationsRow />
          {isElectron ? <AppIconStatusRow /> : null}
        </SettingsMergedRow>
        <SettingsMergedRow
          fold="confirmations"
          summary={
            asksBefore.length === 0
              ? gt`Never asks.`
              : gt`Asks before ${{ actions: asksBefore.join(", ") }}.`
          }
        >
          <DeleteConfirmationRow />
          <ArchiveConfirmationRow />
          <UnpinConfirmationRow />
          <TerminalCloseConfirmationRow />
        </SettingsMergedRow>
      </SettingsSection>
      <SettingsMore>
        <SettingsFold fold="screen-reader" summary={gt`What it reads out, and the window title`}>
          <ScreenReaderAnnouncementsRow />
          <ScreenReaderWindowTitleRow />
        </SettingsFold>
      </SettingsMore>
    </SettingsPageContainer>
  );
}

function AskInQuestionBoxRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();

  return (
    <SettingsRow
      serverScoped
      settingKeys={["askInQuestionBox"]}
      {...setting("ask-in-question-box")}
      description={gt`Agents ask you for decisions in the question box, one at a time, and show what a decision is about beside the chat. When off, they may also ask in their reply. Applies when a chat's agent next starts.`}
      control={
        <ScopedSwitch
          settingKeys={["askInQuestionBox"]}
          checked={settings.askInQuestionBox}
          onCheckedChange={(checked) => updateSettings({ askInQuestionBox: Boolean(checked) })}
          aria-label={gt`Ask for decisions in the question box`}
        />
      }
    />
  );
}

function InAppNotificationsRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      {...setting("in-app-notifications")}
      description={
        <T>
          Show a toast when another chat finishes, fails, or needs input or approval while this app
          has focus.
        </T>
      }
      control={
        <Switch
          checked={settings.inAppNotificationsEnabled}
          onCheckedChange={(checked) => updateSettings({ inAppNotificationsEnabled: checked })}
          aria-label={gt`In-app notifications`}
        />
      }
    />
  );
}

function AppIconStatusRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      {...setting("app-icon-status")}
      description={
        <T>
          A dot on the Windows taskbar icon: orange with a number when something waits for you,
          green for finished work, blue while agents work. Other systems show only the number.
        </T>
      }
      control={
        <Switch
          checked={settings.appIconStatusEnabled}
          onCheckedChange={(checked) => updateSettings({ appIconStatusEnabled: checked })}
          aria-label={gt`Status on the app icon`}
        />
      }
    />
  );
}

function DeleteConfirmationRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      {...setting("delete-confirmation")}
      description={<T>Ask before deleting a chat and its chat history.</T>}
      resetAction={
        settings.confirmThreadDelete !== DEFAULT_UNIFIED_SETTINGS.confirmThreadDelete ? (
          <SettingResetButton
            ariaLabel={gt`Reset delete confirmation to default`}
            onClick={() =>
              updateSettings({
                confirmThreadDelete: DEFAULT_UNIFIED_SETTINGS.confirmThreadDelete,
              })
            }
          />
        ) : null
      }
      control={
        <Switch
          checked={settings.confirmThreadDelete}
          onCheckedChange={(checked) => updateSettings({ confirmThreadDelete: Boolean(checked) })}
          aria-label={gt`Confirm chat deletion`}
        />
      }
    />
  );
}

function ArchiveConfirmationRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      {...setting("archive-confirmation")}
      description={
        <T>Require a second click on the inline archive action before a chat is archived.</T>
      }
      resetAction={
        settings.confirmThreadArchive !== DEFAULT_UNIFIED_SETTINGS.confirmThreadArchive ? (
          <SettingResetButton
            ariaLabel={gt`Reset archive confirmation to default`}
            onClick={() =>
              updateSettings({
                confirmThreadArchive: DEFAULT_UNIFIED_SETTINGS.confirmThreadArchive,
              })
            }
          />
        ) : null
      }
      control={
        <Switch
          checked={settings.confirmThreadArchive}
          onCheckedChange={(checked) => updateSettings({ confirmThreadArchive: Boolean(checked) })}
          aria-label={gt`Confirm chat archiving`}
        />
      }
    />
  );
}

function UnpinConfirmationRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      {...setting("unpin-confirmation")}
      description={<T>Ask before unpinning a chat from the pinned section.</T>}
      resetAction={
        settings.confirmThreadUnpin !== DEFAULT_UNIFIED_SETTINGS.confirmThreadUnpin ? (
          <SettingResetButton
            ariaLabel={gt`Reset unpin confirmation to default`}
            onClick={() =>
              updateSettings({
                confirmThreadUnpin: DEFAULT_UNIFIED_SETTINGS.confirmThreadUnpin,
              })
            }
          />
        ) : null
      }
      control={
        <Switch
          checked={settings.confirmThreadUnpin}
          onCheckedChange={(checked) => updateSettings({ confirmThreadUnpin: Boolean(checked) })}
          aria-label={gt`Confirm chat unpinning`}
        />
      }
    />
  );
}

function TerminalCloseConfirmationRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      {...setting("terminal-close-confirmation")}
      description={<T>Ask before closing terminals and stopping their running processes.</T>}
      resetAction={
        settings.confirmTerminalClose !== DEFAULT_UNIFIED_SETTINGS.confirmTerminalClose ? (
          <SettingResetButton
            ariaLabel={gt`Reset terminal close confirmation to default`}
            onClick={() =>
              updateSettings({
                confirmTerminalClose: DEFAULT_UNIFIED_SETTINGS.confirmTerminalClose,
              })
            }
          />
        ) : null
      }
      control={
        <Switch
          checked={settings.confirmTerminalClose}
          onCheckedChange={(checked) => updateSettings({ confirmTerminalClose: Boolean(checked) })}
          aria-label={gt`Confirm terminal closing`}
        />
      }
    />
  );
}

const SCREEN_READER_ANNOUNCEMENTS_LABELS: Record<ScreenReaderAnnouncements, string> = {
  status: msg("Status only"),
  messages: msg("Status and messages"),
  everything: msg("Everything"),
};

const isScreenReaderAnnouncements = Schema.is(ScreenReaderAnnouncements);

function ScreenReaderAnnouncementsRow() {
  const messages = useMessages();
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      {...setting("screen-reader-announcements")}
      description={gt`What a screen reader hears from the open chat: a turn starting, needing you, and ending. Status and messages adds what the agent writes before its last message. Everything adds each step.`}
      resetAction={
        settings.screenReaderAnnouncements !==
        DEFAULT_UNIFIED_SETTINGS.screenReaderAnnouncements ? (
          <SettingResetButton
            ariaLabel={gt`Reset screen reader announcements to default`}
            onClick={() =>
              updateSettings({
                screenReaderAnnouncements: DEFAULT_UNIFIED_SETTINGS.screenReaderAnnouncements,
              })
            }
          />
        ) : null
      }
      control={
        <Select
          value={settings.screenReaderAnnouncements}
          onValueChange={(value) => {
            if (isScreenReaderAnnouncements(value)) {
              updateSettings({ screenReaderAnnouncements: value });
            }
          }}
        >
          <SelectTrigger
            size="sm"
            className="w-full sm:w-48"
            aria-label={gt`Screen reader announcements`}
          >
            <SelectValue>
              {messages(SCREEN_READER_ANNOUNCEMENTS_LABELS[settings.screenReaderAnnouncements])}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            {ScreenReaderAnnouncements.literals.map((value) => (
              <SelectItem key={value} value={value}>
                {messages(SCREEN_READER_ANNOUNCEMENTS_LABELS[value])}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
    />
  );
}

function ScreenReaderWindowTitleRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      {...setting("screen-reader-window-title")}
      description={gt`Start the window title with the chat's status, like Needs approval, and its name, so screen readers read them first when you switch apps. Taskbars, shared screens, and time trackers see it too.`}
      resetAction={
        settings.screenReaderWindowTitle !== DEFAULT_UNIFIED_SETTINGS.screenReaderWindowTitle ? (
          <SettingResetButton
            ariaLabel={gt`Reset screen reader window title to default`}
            onClick={() =>
              updateSettings({
                screenReaderWindowTitle: DEFAULT_UNIFIED_SETTINGS.screenReaderWindowTitle,
              })
            }
          />
        ) : null
      }
      control={
        <Switch
          checked={settings.screenReaderWindowTitle}
          onCheckedChange={(checked) => updateSettings({ screenReaderWindowTitle: checked })}
          aria-label={gt`Screen reader window title`}
        />
      }
    />
  );
}
