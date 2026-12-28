import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@concordia/client-runtime/errors";
import { squashAtomCommandFailure } from "@concordia/client-runtime/state/runtime";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import {
  cloudAgentEnvironment,
  forgetStartedCloudAgent,
  refreshCloudAgents,
  type CloudAgentEntry,
} from "../../state/cloudAgents";
import { useAtomCommand } from "../../state/use-atom-command";
import { toastManager } from "../ui/toast";

/** Puts a cloud agent away or brings it back, and says how that went. */
export function useArchiveCloudAgent(agent: CloudAgentEntry) {
  const gt = useGT();
  const m = useMessages();
  const setArchived = useAtomCommand(cloudAgentEnvironment.setArchived, { reportFailure: false });
  const mayAct = useAtomValue(
    cloudAgentEnvironment.setArchived.permissionAtom(agent.environmentId),
  );
  const [busy, setBusy] = useState(false);
  const archive = async (archived: boolean): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    const result = await setArchived({
      environmentId: agent.environmentId,
      input: { instanceId: agent.instanceId, agentId: agent.id, archived },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: archived
          ? gt`Could not archive the cloud agent`
          : gt`Could not bring the cloud agent back`,
        description:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`The server refused it.`,
      });
      return false;
    }
    toastManager.add({
      type: "success",
      title: archived ? gt`Archived` : gt`Back under Current`,
      description: agent.title || gt`Untitled`,
    });
    // The list has it no longer, so it would come back as one that was just started.
    forgetStartedCloudAgent(agent.id);
    refreshCloudAgents();
    return true;
  };
  return { archive, busy, mayAct };
}
