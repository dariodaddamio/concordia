import {
  type EnvironmentId,
  type ProviderInstanceId,
  type VcsStatusResult,
} from "@concordia/contracts";
import { mSource, msg, type Msg, part, plural, T, useMessages } from "gt-react";
import { CloudIcon } from "lucide-react";
import type { ReactNode } from "react";

import type { MessageResolver } from "../../i18n/messages";
import { useCloudAccount } from "../../state/cloudAgents";
import { useEnvironmentQuery } from "../../state/query";
import { vcsEnvironment } from "../../state/vcs";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";

/** The account and checkout that a cloud agent would start from. */
export interface CloudStartTarget {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId | null;
  readonly accountName: string;
  readonly cwd: string;
}

type CloudStartStatus = Pick<
  VcsStatusResult,
  | "isRepo"
  | "refName"
  | "hasPrimaryRemote"
  | "sourceControlProvider"
  | "hasWorkingTreeChanges"
  | "workingTree"
  | "hasUpstream"
  | "aheadCount"
  | "refsRevision"
>;

/** Null while the account is still being read. */
export interface CloudStartOffer {
  readonly refusal: string | Msg | null;
}

/** Whether a cloud agent can start from here, or why not. Reads the account while it is mounted. */
export function useCloudStartOffer(target: CloudStartTarget | null): {
  readonly offer: CloudStartOffer | null;
  readonly status: CloudStartStatus | null;
} {
  const account = useCloudAccount(
    target && { environmentId: target.environmentId, instanceId: target.instanceId },
  );
  const status = useEnvironmentQuery(
    target &&
      vcsEnvironment.status({
        environmentId: target.environmentId,
        input: { cwd: target.cwd },
      }),
  ).data;
  if (target === null || account === "loading") return { offer: null, status };
  return { offer: { refusal: cloudStartRefusal(target, account, status) }, status };
}

function cloudStartRefusal(
  { accountName }: CloudStartTarget,
  account: Exclude<ReturnType<typeof useCloudAccount>, "loading">,
  status: CloudStartStatus | null,
): string | Msg | null {
  if (account === "none") {
    return msg`${{ provider: accountName }} cannot start agents in the cloud.`;
  }
  if (account === "notAllowed") {
    return msg`Turn on usage access for ${{ accountName }} in Settings → Accounts & limits first.`;
  }
  if (account === "unreadable") {
    return msg`Concordia could not check whether ${{ accountName }} has cloud agents.`;
  }
  const onGitHub = status?.isRepo && status.sourceControlProvider?.kind === "github";
  // An unread status is no reason to refuse: Claude Code checks the repository too.
  return status === null || onGitHub ? null : msg("This needs a project from GitHub.");
}

/** The choice in the workspace menus, with what it means or why it is not there. */
export function CloudWorkspaceItem({
  target,
  children,
}: {
  target: CloudStartTarget;
  children: (content: ReactNode, disabled: boolean) => ReactNode;
}) {
  const m = useMessages();
  const { offer } = useCloudStartOffer(target);
  const refusal = offer?.refusal ?? null;
  return children(
    <span className="flex min-w-0 items-start gap-1.5">
      <CloudIcon className="mt-1 size-3" />
      <span className="flex min-w-0 flex-col">
        <T>In the cloud</T>
        <span className="text-xs whitespace-normal text-muted-foreground">
          {offer === null ? (
            <T>Checking the account…</T>
          ) : refusal === null ? (
            <T>
              Goes on while this computer is off. Starts from GitHub, without unsaved files. Uses
              your account's cloud usage.
            </T>
          ) : (
            m(refusal)
          )}
        </span>
      </span>
    </span>,
    offer === null || refusal !== null,
  );
}

/** What this checkout has that a cloud agent will not get. */
function missingInCloud(status: CloudStartStatus | null): {
  readonly files: number;
  readonly commits: number;
  readonly branch: string | null;
} {
  if (status === null || !status.isRepo) return { files: 0, commits: 0, branch: null };
  const { fileCount, files } = status.workingTree;
  // Until the remote part of the status is there, every branch reads as not pushed.
  const remoteRead = status.hasUpstream || status.refsRevision !== undefined;
  return {
    files: status.hasWorkingTreeChanges ? Math.max(1, fileCount ?? files.length) : 0,
    commits: status.hasUpstream ? status.aheadCount : 0,
    branch: remoteRead && !status.hasUpstream ? status.refName : null,
  };
}

/** Stands above the composer while the next message would start a cloud agent. */
export function cloudStartBannerItem(
  offer: CloudStartOffer | null,
  status: CloudStartStatus | null,
  resolve: MessageResolver = mSource,
): ComposerBannerStackItem | null {
  if (offer?.refusal) {
    return {
      id: "cloud-start",
      variant: "warning",
      icon: <CloudIcon />,
      title: resolve(msg("This cannot start in the cloud")),
      description: resolve(offer.refusal),
    };
  }
  const { files, commits, branch } = missingInCloud(status);
  const missing = [
    branch === null
      ? null
      : resolve(msg`${{ branch }} is not on GitHub, so the agent starts from another branch.`),
    commits === 0
      ? null
      : resolve(
          msg`${plural(
            { commits },
            {
              one: part`${{ commits }} commit is not pushed.`,
              other: part`${{ commits }} commits are not pushed.`,
            },
          )}`,
        ),
    files === 0
      ? null
      : resolve(
          msg`${plural(
            { files },
            {
              one: part`${{ files }} changed file is not committed.`,
              other: part`${{ files }} changed files are not committed.`,
            },
          )}`,
        ),
  ].filter((line) => line !== null);
  if (missing.length === 0) return null;
  return {
    id: "cloud-start",
    variant: "warning",
    icon: <CloudIcon />,
    title: resolve(msg("The cloud agent will not see your newest work")),
    description: missing.join(" "),
  };
}
