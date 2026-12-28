import { useAtomValue } from "@effect/atom-react";
import { AuthDiagnosticsReadScope, type EnvironmentId } from "@concordia/contracts";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentServerConfigsAtom } from "./server";
import { environmentPresentations } from "./presentation";
import { primaryEnvironmentIdAtom } from "./primaryEnvironment";
import { environmentSession, sessionHasScope } from "./session";

/** Connected computers this client may ask what they are busy with, the primary one first. */
export const activityComputersAtom = Atom.make((get) => {
  const primary = get(primaryEnvironmentIdAtom);
  const configs = get(environmentServerConfigsAtom);
  return [...get(environmentPresentations.presentationsAtom)]
    .flatMap(([environmentId, { connection }]) => {
      const config = configs.get(environmentId);
      return connection.phase === "connected" &&
        config?.environment.capabilities.computerActivity === true &&
        sessionHasScope(
          get(environmentSession.sessionStateAtom(environmentId)),
          AuthDiagnosticsReadScope,
        )
        ? [{ environmentId, label: config.environment.label }]
        : [];
    })
    .toSorted(
      (left, right) =>
        Number(right.environmentId === primary) - Number(left.environmentId === primary),
    );
}).pipe(Atom.withLabel("computer-activity:computers"));

/** The dialog the command palette, the warning and a phone open. */
const dialogAtom = Atom.make<{ readonly environmentId: EnvironmentId | null } | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("computer-activity:dialog"),
);

export const useComputerActivityDialog = () => useAtomValue(dialogAtom);
export const openComputerActivityDialog = (environmentId: EnvironmentId | null = null) =>
  appAtomRegistry.set(dialogAtom, { environmentId });
export const closeComputerActivityDialog = () => appAtomRegistry.set(dialogAtom, null);
