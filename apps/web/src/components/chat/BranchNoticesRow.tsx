import { groupBranchNotices, type OrchestrationV2BranchNotice } from "@concordia/contracts";
import type { TimestampFormat } from "@concordia/contracts/settings";
import { part, plural, useGT } from "gt-react";
import { FolderGit2Icon } from "lucide-react";

import { TimelineRowTimestamp } from "./TimelineRowParts";
import { WorkLogRow } from "./WorkLog";

/** The repositories a resumed chat got back on another branch, or not at all. */
export function BranchNoticesRow({
  notices,
  createdAt,
  timestampFormat,
}: {
  readonly notices: ReadonlyArray<OrchestrationV2BranchNotice>;
  readonly createdAt: string;
  readonly timestampFormat: TimestampFormat;
}) {
  const gt = useGT();
  return (
    <WorkLogRow
      data-v2-item-type="branch_notices"
      wrapLabel
      icon={
        <span className="flex size-4 items-center justify-center text-warning">
          <FolderGit2Icon aria-hidden className="block size-4 shrink-0 stroke-2" />
        </span>
      }
      label={gt`The folders of this chat were restored, but not everything is as before.`}
      trailing={
        <TimelineRowTimestamp
          createdAt={createdAt}
          timestampFormat={timestampFormat}
          alwaysVisible
        />
      }
    >
      <div className="ms-7.5 flex flex-col gap-2 py-1 text-sm leading-relaxed wrap-anywhere">
        {groupBranchNotices(notices).map((group) => {
          const { state, branch } = group[0]!;
          const count = group.length;
          return (
            <div key={`${state} ${branch}`}>
              <p>
                {state === "renamed"
                  ? gt`${plural({ count }, { "=1": part`This repository is back, but on a new branch with the old name ${{ branch }}. The earlier work is on the renamed branch:`, other: part`These repositories are back, but on a new branch with the old name ${{ branch }}. The earlier work is on the renamed branch:` })}`
                  : state === "recreated"
                    ? gt`${plural({ count }, { "=1": part`This repository is back, but on a new branch with the old name ${{ branch }}. The earlier branch was not found:`, other: part`These repositories are back, but on a new branch with the old name ${{ branch }}. The earlier branch was not found:` })}`
                    : gt`${plural({ count }, { "=1": part`This repository was not put back, because the branch ${{ branch }} no longer exists. The original project folder:`, other: part`These repositories were not put back, because the branch ${{ branch }} no longer exists. The original project folders:` })}`}
              </p>
              <ul className="list-disc ps-5 text-muted-foreground">
                {group.map(({ name, repositoryPath, renamedTo }) => (
                  <li key={repositoryPath}>
                    {state === "left_out"
                      ? `${name}: ${repositoryPath}`
                      : renamedTo === undefined
                        ? name
                        : state === "renamed"
                          ? `${name}: ${renamedTo}`
                          : gt`${{ name }}, last known as ${{ renamedTo }}`}
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </WorkLogRow>
  );
}
