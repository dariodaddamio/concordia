import {
  DEFAULT_ISSUE_DECISION_SETTINGS,
  ISSUE_DECISION_LABEL_MAX_LENGTH,
  type IssueDecisionSettings,
} from "@concordia/contracts";
import { useGT } from "gt-react";

import type { SidebarProjectGroupMember } from "../../sidebarProjectGrouping";
import { useEnvironments } from "../../state/environments";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "./useScopedSettings";

/** Off until a person turns it on here: a project's issues are read only after that. */
export function ProjectIssueDecisionsSettings({
  members,
}: {
  readonly members: ReadonlyArray<SidebarProjectGroupMember>;
}) {
  const { environments } = useEnvironments();
  const supported = members.some(
    (member) =>
      environments.find((environment) => environment.environmentId === member.environmentId)
        ?.serverConfig?.environment.capabilities.issueDecisions === true,
  );
  if (!supported) return null;
  return (
    <IssueDecisionRows
      onGitHub={members.some((member) => member.repositoryIdentity?.provider === "github")}
    />
  );
}

function IssueDecisionRows({ onGitHub }: { readonly onGitHub: boolean }) {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const { issueDecisions } = useScopedSettings();
  const mixed = useScopedSettingsMixed(["issueDecisions"]);
  const updateSettings = useUpdateScopedSettings();
  const { targets } = useSettingsScope();
  const save = (change: Partial<IssueDecisionSettings>) =>
    updateSettings({ issueDecisions: { ...issueDecisions, ...change } });
  const scopeKey = targets.map((target) => `${target.environmentId}:${target.projectId}`).join(",");

  return (
    <SettingsSection title={gt`Issues`}>
      <SettingsRow
        serverScoped
        settingKeys={["issueDecisions"]}
        mixed={mixed}
        {...searchableSetting("project-issue-decisions")}
        description={gt`Shows this project's open issues with a certain label in Needs attention, where you can answer them. GitHub is asked when you open the list and every ten minutes while the window is visible.`}
        status={onGitHub ? undefined : gt`This works with GitHub only for now.`}
        control={
          <Switch
            aria-label={gt`Show issues that need a decision`}
            mixed={mixed}
            checked={mixed ? false : issueDecisions.enabled}
            onCheckedChange={(enabled) => save({ enabled })}
          />
        }
      />
      {!mixed && issueDecisions.enabled ? (
        <SettingsRow
          title={gt`Label`}
          description={gt`Issues with this label wait for you. Your answer removes it.`}
          control={
            <Input
              key={`${scopeKey}:${issueDecisions.label}`}
              size="sm"
              aria-label={gt`Label of issues that need a decision`}
              autoCapitalize="none"
              spellCheck={false}
              maxLength={ISSUE_DECISION_LABEL_MAX_LENGTH}
              placeholder={DEFAULT_ISSUE_DECISION_SETTINGS.label}
              defaultValue={issueDecisions.label}
              onBlur={(event) => {
                const label = event.target.value.trim() || DEFAULT_ISSUE_DECISION_SETTINGS.label;
                event.target.value = label;
                if (label !== issueDecisions.label) save({ label });
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                if (event.key === "Enter") event.currentTarget.blur();
              }}
            />
          }
        />
      ) : null}
    </SettingsSection>
  );
}
