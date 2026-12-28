import type { FileSearchStatus } from "@concordia/contracts";
import { useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { T, useGT, Var } from "gt-react";

import { environmentAtomList, environmentIdsKey } from "../../state/environmentAtomList";
import { serverEnvironment } from "../../state/server";
import { ScopedSwitch } from "./ScopedSwitch";
import { pendingScopedWritesAtom, pendingWriteApplies } from "./scopedSettings";
import { SettingsGroup } from "./SettingsGroup";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

const statusesAtom = environmentAtomList("settings:file-search", (environmentId) =>
  serverEnvironment.fileSearch({ environmentId, input: {} }),
);

export function FileSearchSetting() {
  const { connectedEnvironments } = useSettingsScope();
  const able =
    connectedEnvironments.length > 0 &&
    connectedEnvironments.every(
      ({ serverConfig }) => serverConfig?.environment.capabilities.fileSearchRules === true,
    );
  return able ? <FileSearchRow /> : null;
}

function FileSearchRow() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const { scope, connectedEnvironments } = useSettingsScope();
  const { keepOutOfFileSearch } = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const pendingWrites = useAtomValue(pendingScopedWritesAtom);
  const saving = connectedEnvironments.some(({ environmentId, serverConfig }) =>
    pendingWrites.some(
      (write) =>
        write.environmentId === environmentId && pendingWriteApplies(write, serverConfig?.settings),
    ),
  );
  const environmentIds = connectedEnvironments.map(({ environmentId }) => environmentId);
  const results = useAtomValue(statusesAtom(environmentIdsKey(environmentIds)));
  const statuses = results.flatMap((result) => Option.toArray(AsyncResult.value(result)));
  if (statuses.some(({ supported }) => !supported)) return null;

  const members = scope.kind === "project" || scope.kind === "checkout" ? scope.members : null;
  const projects = statuses.flatMap((status, index) =>
    status.projects.filter(
      ({ projectId }) =>
        members === null ||
        members.some(
          (member) => member.id === projectId && member.environmentId === environmentIds[index],
        ),
    ),
  );
  const asking =
    saving || statuses.length < results.length || results.some(({ waiting }) => waiting);
  return (
    <SettingsGroup>
      <SettingsRow
        serverScoped
        settingKeys={["keepOutOfFileSearch"]}
        {...searchableSetting("keep-out-of-file-search")}
        description={
          members === null
            ? gt`Less work for your computer while agents write files. The search box in the Start menu no longer finds files in your projects.`
            : gt`Less work for your computer while agents write files. The search box in the Start menu no longer finds files in this project.`
        }
        status={
          results.some(AsyncResult.isFailure) ? (
            <T>Concordia could not ask Windows.</T>
          ) : asking ? (
            <T>Asking Windows...</T>
          ) : (
            <WhatWindowsDoes
              problem={statuses.find(({ problem }) => problem !== null)?.problem ?? null}
              projects={projects}
              oneProject={members !== null}
              keepOut={keepOutOfFileSearch}
            />
          )
        }
        control={
          <ScopedSwitch
            settingKeys={["keepOutOfFileSearch"]}
            checked={keepOutOfFileSearch}
            onCheckedChange={(checked) => updateSettings({ keepOutOfFileSearch: Boolean(checked) })}
            aria-label={gt`Keep out of Windows file search`}
          />
        }
      />
    </SettingsGroup>
  );
}

function WhatWindowsDoes(props: {
  readonly problem: FileSearchStatus["problem"];
  readonly projects: FileSearchStatus["projects"];
  readonly oneProject: boolean;
  readonly keepOut: boolean;
}) {
  const { problem, projects, keepOut } = props;
  if (problem === "off") {
    return (
      <span className="text-warning-foreground">
        <T>
          The Windows Search service is off. Concordia can change this only while the service runs.
        </T>
      </span>
    );
  }
  if (problem === "refused") {
    return (
      <span className="text-warning-foreground">
        <T>Windows refused the change.</T>
      </span>
    );
  }
  const total = projects.length;
  if (total === 0) return null;
  const left = projects.filter(({ searched }) => !searched).length;
  if (!props.oneProject) {
    return (
      <T>
        Projects that Windows leaves out now: <Var>{left}</Var> of <Var>{total}</Var>
      </T>
    );
  }
  if (left === total) {
    return keepOut || projects.some(({ ownRule }) => ownRule) ? (
      <T>Windows leaves this project out.</T>
    ) : (
      <T>
        Windows already leaves this project out, without this setting. Turning it on or off does not
        change that.
      </T>
    );
  }
  return keepOut ? (
    <span className="text-warning-foreground">
      <T>Windows still searches this project. To try again, turn this off and on.</T>
    </span>
  ) : (
    <T>Windows searches this project.</T>
  );
}
