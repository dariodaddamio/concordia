import { thrownErrorMessage } from "@concordia/client-runtime/errors";
import { squashAtomCommandFailure } from "@concordia/client-runtime/state/runtime";
import type { ModelSelection, ThreadId } from "@concordia/contracts";
import { useNavigate } from "@tanstack/react-router";
import { msg, useMessages } from "gt-react";

import { type ComposerThreadTarget, useComposerDraftStore } from "../../composerDraftStore";
import {
  cloudAgentEnvironment,
  refreshCloudAgents,
  rememberStartedCloudAgent,
} from "../../state/cloudAgents";
import { useAtomCommand } from "../../state/use-atom-command";
import { stackedThreadToast, toastManager } from "../ui/toast";
import type { makeThreadErrorSetter } from "../ChatView.logic";
import type { CloudStartOffer, CloudStartTarget } from "./cloudStart";

/** What a new chat in the cloud starts from; the offer is null until its account was read. */
export interface CloudSend extends CloudStartTarget {
  readonly offer: CloudStartOffer | null;
}

const TITLE_CHARS = 120;

/** Starts a cloud agent instead of a chat and leads to it. The draft stays when it fails. */
export function useCloudAgentSend(input: {
  readonly cloud: CloudSend | null;
  readonly composerDraftTarget: ComposerThreadTarget;
  readonly setThreadError: ReturnType<typeof makeThreadErrorSetter>;
}) {
  const { cloud, composerDraftTarget, setThreadError } = input;
  const m = useMessages();
  const navigate = useNavigate();
  const start = useAtomCommand(cloudAgentEnvironment.start, { reportFailure: false });

  return async (message: {
    readonly threadId: ThreadId;
    readonly text: string;
    /** The message has pictures, files or quotes, which only this computer has. */
    readonly holdsMore: boolean;
    readonly modelSelection: ModelSelection;
    readonly showsAgent: () => boolean;
  }): Promise<void> => {
    const refuse = (reason: string) => setThreadError(message.threadId, reason);
    if (cloud === null || cloud.instanceId === null) {
      return refuse(m(msg("This server cannot start cloud agents. Update it first.")));
    }
    if (cloud.offer?.refusal) return refuse(m(cloud.offer.refusal));
    if (message.holdsMore) {
      return refuse(
        m(msg("A cloud agent gets only text. Remove the attachments and quotes first.")),
      );
    }
    const { environmentId, instanceId, accountName, cwd } = cloud;
    setThreadError(message.threadId, null);
    const result = await start({
      environmentId,
      input: {
        instanceId,
        cwd,
        text: message.text,
        ...(message.modelSelection.model ? { model: message.modelSelection.model } : {}),
      },
    });
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      const detail =
        error instanceof Error && "detail" in error && typeof error.detail === "string"
          ? error.detail
          : null;
      refuse(
        [thrownErrorMessage(error, m) ?? m(msg("The cloud agent did not start.")), detail]
          .filter(Boolean)
          .join(" "),
      );
      return;
    }
    const { agentId, notice } = result.value;
    const now = new Date().toISOString();
    rememberStartedCloudAgent({
      id: agentId,
      title: message.text.split("\n", 1)[0]!.slice(0, TITLE_CHARS),
      status: "starting",
      createdAt: now,
      lastActiveAt: now,
      archived: false,
      url: `https://claude.ai/code/${agentId}`,
      environmentId,
      instanceId,
      account: accountName,
    });
    refreshCloudAgents();
    const open = () => navigate({ to: "/cloud-agents", search: { agent: agentId } });
    const shows = message.showsAgent();
    if (shows) await open();
    useComposerDraftStore.getState().clearDraftThread(composerDraftTarget);
    if (shows && notice === undefined) return;
    toastManager.add(
      stackedThreadToast({
        type: notice === undefined ? "success" : "warning",
        title: m(msg("Cloud agent started")),
        ...(notice === undefined ? {} : { description: notice }),
        ...(shows ? {} : { actionProps: { children: m(msg("Open")), onClick: () => void open() } }),
      }),
    );
  };
}
