import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@concordia/client-runtime/errors";
import { squashAtomCommandFailure } from "@concordia/client-runtime/state/runtime";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { cloudAgentEnvironment, type CloudAgentEntry } from "../../state/cloudAgents";
import { useProjects, useServerConfigs } from "../../state/entities";
import { useAtomCommand } from "../../state/use-atom-command";
import { stackedThreadToast, toastManager } from "../ui/toast";

/** Goes on with a cloud agent's conversation in a chat here, on its branch. */
export function useBringCloudAgentHere(agent: CloudAgentEntry) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const { environmentId, repository } = agent;
  const bringHere = useAtomCommand(cloudAgentEnvironment.bringHere, { reportFailure: false });
  const permitted = useAtomValue(cloudAgentEnvironment.bringHere.permissionAtom(environmentId));
  const supported =
    useServerConfigs().get(environmentId)?.environment.capabilities.cloudAgentStart === true;
  const repositoryKey = `github.com/${repository}`.toLowerCase();
  const project = useProjects().find(
    (one) =>
      one.environmentId === environmentId &&
      one.repositoryIdentity?.canonicalKey.toLowerCase() === repositoryKey,
  );
  const [busy, setBusy] = useState(false);

  const bring = async () => {
    if (busy) return;
    const fail = (description: string) =>
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not bring the cloud agent here`,
          description,
        }),
      );
    if (project === undefined) {
      fail(gt`Add ${{ repository }} as a project first.`);
      return;
    }
    setBusy(true);
    const result = await bringHere({
      environmentId,
      input: { instanceId: agent.instanceId, agentId: agent.id, projectId: project.id },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      const detail = error instanceof Error && "detail" in error ? error.detail : undefined;
      fail(
        typeof detail === "string"
          ? detail
          : (thrownErrorMessage(error, m) ?? gt`The server refused it.`),
      );
      return;
    }
    const { threadId, notice } = result.value;
    await navigate({ to: "/$environmentId/$threadId", params: { environmentId, threadId } });
    toastManager.add(
      stackedThreadToast({
        type: notice === undefined ? "success" : "warning",
        title: gt`This chat goes on from the cloud agent`,
        description:
          notice ?? gt`The agent in the cloud stays as it is and does not see what happens here.`,
      }),
    );
  };
  return {
    bring,
    busy,
    offered: supported && permitted && repository !== undefined && !agent.archived,
  };
}
