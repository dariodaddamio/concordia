import type { EnvironmentId, ModelSelection, RuntimeMode, ThreadId } from "@concordia/contracts";
import { useAtomValue } from "@effect/atom-react";
import { type KeyboardEvent, useRef } from "react";

import { useServerConfigs } from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { DEFAULT_INTERACTION_MODE } from "../../types";
import { useAtomCommand } from "../../state/use-atom-command";
import { type AgentAsk, isTypingKey, shouldAskForAgent } from "./earlyAgentStart.logic";

/** Asks the chat's server to start the agent once the user types, so it is up when they send. */
export function useEarlyAgentStart(input: {
  readonly environmentId: EnvironmentId;
  /** Null when a send would not simply go on with this chat's agent. */
  readonly threadId: ThreadId | null;
  readonly modelSelection: ModelSelection;
  readonly runtimeMode: RuntimeMode;
}) {
  const { environmentId, threadId, modelSelection, runtimeMode } = input;
  const prepareAgent = useAtomCommand(orchestrationEnvironment.prepareAgent, {
    reportFailure: false,
    reportDefect: false,
  });
  const permitted = useAtomValue(
    orchestrationEnvironment.prepareAgent.permissionAtom(environmentId),
  );
  const supported =
    useServerConfigs().get(environmentId)?.environment.capabilities.agentEarlyStart === true;
  const lastAskRef = useRef<AgentAsk | null>(null);

  return (event: KeyboardEvent) => {
    if (threadId === null || !permitted || !supported || !isTypingKey(event.nativeEvent)) return;
    if (
      !(event.target instanceof Element) ||
      event.target.closest('[data-testid="composer-editor"]') === null
    )
      return;
    const ask = { threadKey: `${environmentId}:${threadId}`, at: Date.now() };
    if (!shouldAskForAgent(lastAskRef.current, ask)) return;
    lastAskRef.current = ask;
    void prepareAgent({
      environmentId,
      input: { threadId, modelSelection, runtimeMode, interactionMode: DEFAULT_INTERACTION_MODE },
    });
  };
}
