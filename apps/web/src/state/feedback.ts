import { useAtomValue } from "@effect/atom-react";
import { createEnvironmentRpcCommand } from "@concordia/client-runtime/state/runtime";
import { WS_METHODS, type EnvironmentId } from "@concordia/contracts";
import { Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { primaryEnvironmentIdAtom } from "./primaryEnvironment";
import { environmentPresentations } from "./presentation";
import { environmentServerConfigsAtom } from "./server";

export const feedbackEnvironment = {
  target: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:feedback:target",
    tag: WS_METHODS.feedbackTarget,
  }),
  report: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:feedback:report",
    tag: WS_METHODS.feedbackReport,
  }),
  send: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:feedback:send",
    tag: WS_METHODS.feedbackSend,
  }),
};

/** Connected servers that take feedback, this computer's own first, as one line per id. */
const feedbackServersAtom = Atom.make((get) => {
  const primary = get(primaryEnvironmentIdAtom);
  const configs = get(environmentServerConfigsAtom);
  return [...get(environmentPresentations.presentationsAtom)]
    .filter(
      ([environmentId, { connection }]) =>
        connection.phase === "connected" &&
        configs.get(environmentId)?.environment.capabilities.feedback === true,
    )
    .map(([environmentId]) => environmentId)
    .toSorted((left, right) => Number(right === primary) - Number(left === primary))
    .join("\n");
}).pipe(Atom.withLabel("feedback:servers"));

export const useFeedbackServersKey = () => useAtomValue(feedbackServersAtom);

export const readFeedbackServersKey = () => appAtomRegistry.get(feedbackServersAtom);

export const feedbackServersOf = (key: string): ReadonlyArray<EnvironmentId> =>
  key === "" ? [] : (key.split("\n") as EnvironmentId[]);
