import { EnvironmentId } from "@concordia/contracts";
import { Link } from "@tanstack/react-router";
import { FolderPlusIcon, LayersIcon } from "lucide-react";
import { part, plural, T, useGT } from "gt-react";

import { openCommandPalette } from "../../commandPaletteBus";
import { textDirection } from "../../textDirection";
import { WindowsAntivirusHelp } from "../computer/WindowsAntivirusHelp";
import { T3CodeImportSettingsRow } from "../onboarding/T3CodeImport";
import { Button } from "../ui/button";
import { FileSearchSetting } from "./FileSearchSetting";
import { IssueTrackerSettings } from "./IssueTrackerSettings";
import { ProjectActionsSettings } from "./ProjectActionsSettings";
import { ProjectDefaultsSettings } from "./ProjectDefaultsSettings";
import { ProjectSettingsPanel } from "./ProjectSettingsPanel";
import { SettingsFold, SettingsMore } from "./SettingsFold";
import { SettingsGroup } from "./SettingsGroup";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingsScopeNotice } from "./SettingsScopeNotice";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import {
  ALL_ENVIRONMENTS_VALUE,
  projectScopeMenuGroups,
  selectEnvironmentAxis,
} from "./settingsScopeAxis";
import { SourceControlHostsSections } from "./SourceControlSettings";
import { SourceControlWritingRows } from "./SourceControlWritingSettings";
import { WorktreesSections } from "./WorktreesSettings";

export function CodeSettingsPanel() {
  const gt = useGT();
  const { search: value, scope, environment, connectedEnvironments } = useSettingsScope();
  const environmentId =
    environment?.connection.phase === "connected" ? environment.environmentId : null;
  const windows = connectedEnvironments.filter(
    ({ serverConfig }) => serverConfig?.environment.platform.os === "windows",
  );
  const defenderTarget = connectedEnvironments.length === 1 ? windows[0] : undefined;
  // Keep the panel mounted so it can follow members when regrouping changes the project key.
  const projectScope =
    scope.kind === "project" ||
    scope.kind === "checkout" ||
    (scope.kind === "unavailable" &&
      (scope.reason === "project-missing" || scope.reason === "checkout-missing"));
  const unavailable =
    scope.kind === "unavailable" ? <UnavailableScope message={scope.message} /> : null;
  return (
    <SettingsPageContainer>
      {value.project && projectScope ? (
        <ProjectSettingsPanel
          projectKey={value.project}
          environmentId={value.machine ? EnvironmentId.make(value.machine) : null}
          checkoutKey={value.checkout ?? null}
          unavailable={unavailable}
        />
      ) : (
        unavailable
      )}
      {unavailable ? null : (
        <>
          <div className="flex flex-col gap-2">
            {projectScope ? null : <YourProjects />}
            <SettingsFold
              fold="hosts-and-accounts"
              content="sections"
              summary={gt`Git, and the accounts for your hosting services`}
            >
              <SourceControlHostsSections />
            </SettingsFold>
            <SettingsFold
              fold="commit-writing"
              summary={gt`Style, templates and the model that writes`}
            >
              <SourceControlWritingRows part="writing" />
            </SettingsFold>
            <FileSearchSetting />
            {windows.length > 0 ? (
              <SettingsGroup>
                <div className="px-3 py-2">
                  <WindowsAntivirusHelp
                    id="windows-antivirus"
                    environmentId={
                      defenderTarget?.serverConfig?.environment.capabilities.windowsDefenderStatus
                        ? defenderTarget.environmentId
                        : null
                    }
                    canLeaveFoldersOut={
                      defenderTarget?.serverConfig?.environment.capabilities
                        .windowsDefenderFolders === true
                    }
                  />
                </div>
              </SettingsGroup>
            ) : null}
            {projectScope ? null : <ImportProjectsGroup />}
          </div>
          <SettingsMore>
            <SettingsFold fold="merging" summary={gt`Merge method, agent credits, automatic pull`}>
              <ProjectDefaultsSettings category="merging" />
            </SettingsFold>
            <SettingsFold
              fold="worktrees"
              content="sections"
              summary={gt`Where they live, names, cleanup`}
            >
              <WorktreesSections />
            </SettingsFold>
            <SettingsFold
              fold="issues-and-reviews"
              content="sections"
              summary={gt`Issue trackers and review guides`}
            >
              {environmentId === null ? null : (
                <IssueTrackerSettings key={environmentId} environmentId={environmentId} />
              )}
              <SettingsSection id="reviews" title={gt`Reviews`}>
                <SourceControlWritingRows part="reviews" />
              </SettingsSection>
            </SettingsFold>
          </SettingsMore>
        </>
      )}
    </SettingsPageContainer>
  );
}

function UnavailableScope({ message }: { readonly message: string }) {
  const { search: value, selectScope } = useSettingsScope();
  return (
    <>
      <div className="flex flex-col items-start gap-3">
        <p className="text-sm text-muted-foreground">{message}</p>
        {value.machine || value.checkout ? (
          <Button
            variant="outline"
            size="xs"
            onClick={() => selectScope(selectEnvironmentAxis(value, ALL_ENVIRONMENTS_VALUE))}
          >
            <LayersIcon />
            <T>Show all environments</T>
          </Button>
        ) : null}
      </div>
      <ImportProjectsGroup />
    </>
  );
}

function YourProjects() {
  const gt = useGT();
  const { search, groups } = useSettingsScope();
  const count = projectScopeMenuGroups(groups, search).length;
  return (
    <SettingsFold
      fold="your-projects"
      content="sections"
      summary={
        count === 0
          ? gt`No projects yet`
          : gt`${plural(
              { count },
              {
                one: part`${{ count }} project, and actions for all`,
                other: part`${{ count }} projects, and actions for all`,
              },
            )}`
      }
      control={
        <Button
          size="sm"
          variant="outline"
          onClick={() => openCommandPalette({ open: "add-project" })}
        >
          <FolderPlusIcon />
          <T>Add project</T>
        </Button>
      }
    >
      {count > 0 ? (
        <SettingsSection
          title={gt`Choose a project`}
          description={gt`To manage its name, icon, repositories, checkouts and actions.`}
          variant="plain"
        >
          <SettingsScopeNotice inline target="project" />
        </SettingsSection>
      ) : null}
      <ProjectActionsSettings />
    </SettingsFold>
  );
}

function ImportProjectsGroup() {
  const gt = useGT();
  const { environment } = useSettingsScope();
  if (!environment) return null;
  return (
    <SettingsGroup>
      <SettingsRow
        title={gt`Import projects and their chats`}
        description={<span dir={textDirection(environment.label)}>{environment.label}</span>}
        control={
          <Button
            size="sm"
            variant="outline"
            render={<Link to="/welcome" hash={`projects:${environment.environmentId}`} />}
          >
            <T context="verb, opens a page">Open</T>
          </Button>
        }
      />
      <T3CodeImportSettingsRow
        key={environment.environmentId}
        environmentId={environment.environmentId}
      />
    </SettingsGroup>
  );
}
