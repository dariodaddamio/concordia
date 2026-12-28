import { AuthSettingsWriteScope, EnvironmentId } from "@concordia/contracts";
import * as Schema from "effect/Schema";
import { Atom } from "effect/reactivity";
import { arrayElementsEqual } from "@concordia/client-runtime/state/entities";

import { atLimitQuestionOpen } from "../components/settings/atLimitQuestion.logic";
import { readLocalStorageValue, writeLocalStorageValue } from "../hooks/useLocalStorage";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentServerConfigsAtom } from "./server";
import { environmentSession, sessionHasScope } from "./session";

const CLOSED_KEY = "concordia:at-limit-question-closed";
const Closed = Schema.Array(EnvironmentId);

const closedAtom = Atom.make(readLocalStorageValue(CLOSED_KEY, [], Closed)).pipe(Atom.keepAlive);

/** Takes the question off the bell on this device. Nothing changes, and the settings still have it. */
export function closeAtLimitQuestion(environmentId: EnvironmentId) {
  const closed = [...new Set([...appAtomRegistry.get(closedAtom), environmentId])];
  appAtomRegistry.set(closedAtom, closed);
  writeLocalStorageValue(CLOSED_KEY, closed, [], Closed);
}

/** The computers with two accounts where nobody has said what happens at a limit. */
export const atLimitQuestionsAtom = Atom.make((get): ReadonlyArray<EnvironmentId> => {
  const closed = get(closedAtom);
  return [...get(environmentServerConfigsAtom)].flatMap(([environmentId, config]) =>
    !closed.includes(environmentId) &&
    atLimitQuestionOpen(config) &&
    sessionHasScope(get(environmentSession.sessionStateAtom(environmentId)), AuthSettingsWriteScope)
      ? [environmentId]
      : [],
  );
}).pipe(
  Atom.withEquality(arrayElementsEqual<EnvironmentId>),
  Atom.withLabel("web-at-limit-questions"),
);
