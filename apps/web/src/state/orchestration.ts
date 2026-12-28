import { ORCHESTRATION_V2_WS_METHODS } from "@concordia/contracts";
import { createOrchestrationEnvironmentAtoms } from "@concordia/client-runtime/state/orchestration";
import { createEnvironmentRpcCommand } from "@concordia/client-runtime/state/runtime";
import { Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { environmentShell } from "./shell";
import { environmentThreadDetails } from "./threads";

export const orchestrationEnvironment = createOrchestrationEnvironmentAtoms(connectionAtomRuntime, {
  shellState: environmentShell.stateValueAtom,
  threadSubagentStates: (ref) =>
    Atom.make((get) =>
      JSON.stringify(
        get(environmentThreadDetails.quietThreadAtom(ref))?.projection.subagents.map(
          ({ id, status }) => [id, status],
        ),
      ),
    ),
});

export const threadTitlesRead = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:orchestration:thread-titles-read",
  tag: ORCHESTRATION_V2_WS_METHODS.getThreadTitles,
});

export const turnItemRead = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:orchestration:turn-item-read",
  tag: ORCHESTRATION_V2_WS_METHODS.getTurnItem,
});
