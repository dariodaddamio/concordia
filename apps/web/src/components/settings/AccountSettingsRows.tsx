import { backgroundCompactionDescription } from "@concordia/client-runtime/contract-labels";
import {
  FRESH_SESSION_PERCENT,
  FRESH_SESSION_TOKEN_LIMIT,
  globalIdleCompaction,
  IDLE_COMPACTION_MODES,
  type IdleCompactionMode,
} from "@concordia/contracts";
import { DEFAULT_UNIFIED_SETTINGS } from "@concordia/contracts/settings";
import { msg, type Msg, T, useGT, useMessages } from "gt-react";

import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from "../ui/number-field";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { commitNumberFieldOnEnter } from "./commitNumberFieldOnEnter";
import { ScopedSwitch } from "./ScopedSwitch";
import { scopedIdleCompaction } from "./scopedSettings";
import { SettingsGroup } from "./SettingsGroup";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "./useScopedSettings";

/** Fresh sessions replace every compaction that nobody asked for. */
function useFreshSessionsReplaceCompaction() {
  const mixed = useScopedSettingsMixed(["freshSessionWhenFull"]);
  const freshSessionWhenFull = useScopedSettings((settings) => settings.freshSessionWhenFull);
  return freshSessionWhenFull && !mixed;
}

export function FreshSessionWhenFullRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();

  return (
    <SettingsRow
      serverScoped
      settingKeys={["freshSessionWhenFull"]}
      {...setting("fresh-session-when-full")}
      description={gt`When a chat's context is nearly full, your next message starts a fresh session with a short map of the chat. It never happens during a turn or while a question is open. New Claude, OpenCode and Pi sessions then no longer compact on their own, so a single turn that fills the whole context stops with an error. Codex compacts as late as it allows. All other providers, such as Grok Build and Kiro, have no switch for one session, so they may still compact during a long turn.`}
      control={
        <ScopedSwitch
          settingKeys={["freshSessionWhenFull"]}
          checked={settings.freshSessionWhenFull}
          onCheckedChange={(checked) => updateSettings({ freshSessionWhenFull: Boolean(checked) })}
          aria-label={gt`Fresh session when the context is full`}
        />
      }
    />
  );
}

const PERCENT_FORMAT: Intl.NumberFormatOptions = { style: "unit", unit: "percent" };

export function FreshSessionPercentRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const { connectedEnvironments } = useSettingsScope();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const mixed = useScopedSettingsMixed(["freshSessionPercent"]);
  const switchMixed = useScopedSettingsMixed(["freshSessionWhenFull"]);
  if (
    connectedEnvironments.some(
      (environment) =>
        environment.serverConfig?.environment.capabilities.freshSessionPercent !== true,
    )
  )
    return null;
  const { min, max, step } = FRESH_SESSION_PERCENT;
  const percent = settings.freshSessionPercent;
  const label = gt`Context counts as full at`;
  return (
    <SettingsRow
      serverScoped
      settingKeys={["freshSessionPercent"]}
      {...setting("fresh-session-percent")}
      description={gt`The next message starts a fresh session once this much of the context is used. A lower number makes each message cheaper, but the agent relies on the map more often. Codex starts at 81% at the latest, because it compacts by itself at 90%.`}
      resetAction={
        mixed || percent !== FRESH_SESSION_PERCENT.default ? (
          <SettingResetButton
            ariaLabel={gt`Reset when the context counts as full to default`}
            onClick={() => updateSettings({ freshSessionPercent: FRESH_SESSION_PERCENT.default })}
          />
        ) : null
      }
      control={
        <NumberField
          value={mixed ? null : percent}
          min={min}
          max={max}
          step={step}
          format={PERCENT_FORMAT}
          size="sm"
          className="w-32"
          disabled={!settings.freshSessionWhenFull && !switchMixed}
          onValueCommitted={(value) => {
            if (value === null) return;
            const next = Math.min(max, Math.max(min, Math.round(value / step) * step));
            if (mixed || next !== percent) updateSettings({ freshSessionPercent: next });
          }}
        >
          <NumberFieldGroup>
            <NumberFieldDecrement aria-label={gt`Decrease ${{ label }}`} />
            <NumberFieldInput
              aria-label={label}
              placeholder={mixed ? gt`Mixed` : undefined}
              onKeyDown={commitNumberFieldOnEnter}
            />
            <NumberFieldIncrement aria-label={gt`Increase ${{ label }}`} />
          </NumberFieldGroup>
        </NumberField>
      }
    />
  );
}

export function FreshSessionTokenLimitRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const { connectedEnvironments } = useSettingsScope();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const mixed = useScopedSettingsMixed(["freshSessionTokenLimit"]);
  const switchMixed = useScopedSettingsMixed(["freshSessionWhenFull"]);
  if (
    connectedEnvironments.some(
      (environment) =>
        environment.serverConfig?.environment.capabilities.freshSessionTokenLimit !== true,
    )
  )
    return null;
  const { min, max, step } = FRESH_SESSION_TOKEN_LIMIT;
  const limit = settings.freshSessionTokenLimit;
  const label = gt`Context limit in tokens`;
  const disabled = !settings.freshSessionWhenFull && !switchMixed;
  return (
    <SettingsRow
      serverScoped
      settingKeys={["freshSessionTokenLimit"]}
      {...setting("fresh-session-tokens")}
      description={gt`Also starts a fresh session at this many tokens, if that comes before the percentage above. With a large context, each step reads the whole chat again, which uses up your limits. A small context reaches the percentage first.`}
      resetAction={
        mixed || limit !== FRESH_SESSION_TOKEN_LIMIT.default ? (
          <SettingResetButton
            ariaLabel={gt`Reset the context limit in tokens to default`}
            onClick={() =>
              updateSettings({ freshSessionTokenLimit: FRESH_SESSION_TOKEN_LIMIT.default })
            }
          />
        ) : null
      }
      control={
        <div className="flex items-center gap-3">
          {limit === null && !mixed ? null : (
            <NumberField
              value={mixed ? null : limit}
              min={min}
              max={max}
              step={step}
              size="sm"
              className="w-40"
              disabled={disabled}
              onValueCommitted={(value) => {
                if (value === null) return;
                const next = Math.min(max, Math.max(min, Math.round(value / step) * step));
                if (mixed || next !== limit) updateSettings({ freshSessionTokenLimit: next });
              }}
            >
              <NumberFieldGroup>
                <NumberFieldDecrement aria-label={gt`Decrease ${{ label }}`} />
                <NumberFieldInput
                  aria-label={label}
                  placeholder={mixed ? gt`Mixed` : undefined}
                  onKeyDown={commitNumberFieldOnEnter}
                />
                <NumberFieldIncrement aria-label={gt`Increase ${{ label }}`} />
              </NumberFieldGroup>
            </NumberField>
          )}
          <ScopedSwitch
            settingKeys={["freshSessionTokenLimit"]}
            checked={limit !== null}
            disabled={disabled}
            onCheckedChange={(checked) =>
              updateSettings({
                freshSessionTokenLimit: checked ? FRESH_SESSION_TOKEN_LIMIT.default : null,
              })
            }
            aria-label={gt`Use a context limit in tokens`}
          />
        </div>
      }
    />
  );
}

export function ShowUsageConsumedRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      devicePreference
      {...setting("usage-limits-show-used")}
      description={
        <T>
          Fill usage limit bars from 0% to 100% used instead of draining the remaining allowance.
        </T>
      }
      resetAction={
        settings.usageLimitsShowUsed !== DEFAULT_UNIFIED_SETTINGS.usageLimitsShowUsed ? (
          <SettingResetButton
            ariaLabel={gt`Reset usage limit bar direction to default`}
            onClick={() =>
              updateSettings({
                usageLimitsShowUsed: DEFAULT_UNIFIED_SETTINGS.usageLimitsShowUsed,
              })
            }
          />
        ) : null
      }
      control={
        <Switch
          checked={settings.usageLimitsShowUsed}
          onCheckedChange={(checked) => updateSettings({ usageLimitsShowUsed: Boolean(checked) })}
          aria-label={gt`Show usage consumed`}
        />
      }
    />
  );
}

export function SnoozeLimitedThreadsRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      serverScoped
      {...setting("snooze-limited-threads")}
      description={gt`Snooze chats until their usage limits reset. Enable auto-resume to continue the agent after the reset.`}
      settingKeys={["snoozeLimitedThreads"]}
      control={
        <ScopedSwitch
          settingKeys={["snoozeLimitedThreads"]}
          checked={settings.snoozeLimitedThreads}
          onCheckedChange={(checked) => updateSettings({ snoozeLimitedThreads: Boolean(checked) })}
          aria-label={gt`Snooze until limits reset`}
        />
      }
    />
  );
}

export function CloudAgentMonitorSetting() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const { connectedEnvironments } = useSettingsScope();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  if (
    connectedEnvironments.some(
      (environment) =>
        environment.serverConfig?.environment.capabilities.cloudAgentMonitor !== true,
    )
  )
    return null;
  return (
    <SettingsGroup>
      <SettingsRow
        serverScoped
        {...setting("cloud-agent-monitor")}
        description={gt`When a cloud agent ends its turn, fails, needs input or stops moving, the chat that started it is told and goes on.`}
        settingKeys={["cloudAgentMonitor"]}
        control={
          <ScopedSwitch
            settingKeys={["cloudAgentMonitor"]}
            checked={settings.cloudAgentMonitor}
            onCheckedChange={(checked) => updateSettings({ cloudAgentMonitor: Boolean(checked) })}
            aria-label={gt`Tell chats about their cloud agents`}
          />
        }
      />
    </SettingsGroup>
  );
}

export function AutoResumeLimitedThreadsRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      serverScoped
      {...setting("auto-resume-limited-threads")}
      description={gt`Chats go on by themselves when their usage limits reset. Each chat says when, and you can stop it there.`}
      settingKeys={["autoResumeLimitedThreads"]}
      control={
        <ScopedSwitch
          settingKeys={["autoResumeLimitedThreads"]}
          checked={settings.autoResumeLimitedThreads}
          onCheckedChange={(checked) =>
            updateSettings({ autoResumeLimitedThreads: Boolean(checked) })
          }
          aria-label={gt`Resume after usage limits`}
        />
      }
    />
  );
}

const IDLE_COMPACTION_MODE_LABELS: Record<IdleCompactionMode, string | Msg> = {
  onReturn: msg("When you return"),
  beforeCacheExpires: msg("Before the cache expires (beta)"),
  off: msg({ context: "idle thread compaction mode" })`Never`,
};

// Both kinds of compaction become the same fresh session, which needs no warm cache.
const FRESH_SESSION_MODES = [
  { value: "onReturn", label: msg("Start a fresh session") },
  { value: "off", label: msg("Keep the session") },
] as const;

export function CompactIdleThreadsRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const messages = useMessages();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const { targets } = useSettingsScope();
  const idleCompaction = scopedIdleCompaction(targets.length > 0 ? targets : [{ settings }]);
  const replaced = useFreshSessionsReplaceCompaction();
  const modes = replaced
    ? FRESH_SESSION_MODES
    : IDLE_COMPACTION_MODES.map(({ value }) => ({
        value,
        label: IDLE_COMPACTION_MODE_LABELS[value],
      }));
  const mode = globalIdleCompaction(settings);
  const shownMode = replaced && mode !== "off" ? "onReturn" : mode;

  return (
    <SettingsRow
      serverScoped
      settingKeys={["idleCompaction", "compactIdleThreads"]}
      mixed={idleCompaction.mixed}
      {...setting("compact-idle-threads")}
      description={
        replaced
          ? gt`What your next message does in a Claude chat over 200,000 tokens once its prompt cache has expired, usually after an hour: start a fresh session with a map, or read the whole chat again. Scheduled tasks do the same. Each Claude provider can override this.`
          : gt`When to compact an idle Claude chat over 200,000 tokens: after you return, just before its prompt cache expires, or never. Each Claude provider can override this.`
      }
      resetAction={
        shownMode !== globalIdleCompaction(DEFAULT_UNIFIED_SETTINGS) ? (
          <SettingResetButton
            ariaLabel={gt`Reset idle chats to default`}
            onClick={() =>
              updateSettings({ idleCompaction: globalIdleCompaction(DEFAULT_UNIFIED_SETTINGS) })
            }
          />
        ) : null
      }
      control={
        <Select
          value={idleCompaction.mixed ? null : shownMode}
          onValueChange={(value) => {
            const chosen = modes.find((candidate) => candidate.value === value);
            if (chosen) updateSettings({ idleCompaction: chosen.value });
          }}
        >
          <SelectTrigger size="sm" className="w-full sm:w-56" aria-label={gt`Idle chats`}>
            <SelectValue>
              {(value: string | null) =>
                value === null
                  ? gt`Mixed`
                  : messages(modes.find((candidate) => candidate.value === value)?.label)
              }
            </SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            {modes.map(({ value, label }) => (
              <SelectItem
                hideIndicator
                key={value}
                value={value}
                // A server from before modes has only the on/off switch, so it cannot store "Never".
                disabled={value === "off" && !idleCompaction.neverAvailable}
              >
                {messages(label)}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
    />
  );
}

export function BackgroundCompactionRow() {
  const searchableSetting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const gt = useGT();
  const m = useMessages();
  const replaced = useFreshSessionsReplaceCompaction();
  return (
    <SettingsRow
      serverScoped
      {...searchableSetting("background-compaction-beta")}
      status={<T>Beta. It can change in any update.</T>}
      settingKeys={["backgroundCompactionEnabled"]}
      description={m(backgroundCompactionDescription)}
      control={
        <ScopedSwitch
          settingKeys={["backgroundCompactionEnabled"]}
          disabled={replaced}
          checked={settings.backgroundCompactionEnabled && !replaced}
          onCheckedChange={(checked) =>
            updateSettings({ backgroundCompactionEnabled: Boolean(checked) })
          }
          aria-label={gt`Background compaction`}
        />
      }
    />
  );
}

export function McpGatewayRow() {
  const searchableSetting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const gt = useGT();
  return (
    <SettingsRow
      serverScoped
      {...searchableSetting("mcp-gateway-beta")}
      status={<T>Beta. It can change in any update.</T>}
      settingKeys={["mcpGatewayEnabled"]}
      description={gt`Agents reach HTTP MCP servers through Concordia, which signs them in and keeps the sign-in out of the agent's config. Servers signed in elsewhere sign in again here. Open chats switch over when their agent restarts.`}
      control={
        <ScopedSwitch
          settingKeys={["mcpGatewayEnabled"]}
          checked={settings.mcpGatewayEnabled}
          onCheckedChange={(checked) => updateSettings({ mcpGatewayEnabled: Boolean(checked) })}
          aria-label={gt`MCP gateway`}
        />
      }
    />
  );
}

export function ProviderUpdateChecksRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      serverScoped
      settingKeys={["enableProviderUpdateChecks"]}
      {...setting("provider-update-checks")}
      description={gt`Check installed provider CLIs for newer available versions and fetch model catalog updates. When off, new models may not appear.`}
      resetAction={
        settings.enableProviderUpdateChecks !==
        DEFAULT_UNIFIED_SETTINGS.enableProviderUpdateChecks ? (
          <SettingResetButton
            ariaLabel={gt`Reset provider update checks to default`}
            onClick={() =>
              updateSettings({
                enableProviderUpdateChecks: DEFAULT_UNIFIED_SETTINGS.enableProviderUpdateChecks,
              })
            }
          />
        ) : null
      }
      control={
        <ScopedSwitch
          settingKeys={["enableProviderUpdateChecks"]}
          checked={settings.enableProviderUpdateChecks}
          onCheckedChange={(checked) =>
            updateSettings({ enableProviderUpdateChecks: Boolean(checked) })
          }
          aria-label={gt`Check provider versions`}
        />
      }
    />
  );
}
