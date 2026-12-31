import {
  type AttentionItem,
  deriveAttentionList,
  deriveLaterEntries,
  type LaterEntry,
} from "@concordia/client-runtime/state/attention";
import { arrayElementsEqual, threadKey } from "@concordia/client-runtime/state/entities";
import { Atom } from "effect/reactivity";

import { atLimitQuestionsAtom } from "./atLimitQuestions";
import { failedScheduledRunsAtom } from "./failedScheduledRuns";
import { issueDecisionsAtom } from "./issueDecisions";
import { environmentThreadShells } from "./threads";

const MAX_TIMEOUT_MS = 2_147_483_647;

/** Everything that waits for the user, across projects and machines. */
export const attentionItemsAtom = Atom.make((get): ReadonlyArray<AttentionItem> => {
  const now = Date.now();
  const { items, nextWakeAt } = deriveAttentionList(
    get(environmentThreadShells.quietThreadShellsAtom),
    now,
  );
  if (nextWakeAt !== null) {
    const timer = setTimeout(
      () => get.refreshSelf(),
      Math.min(nextWakeAt - now + 50, MAX_TIMEOUT_MS),
    );
    get.addFinalizer(() => clearTimeout(timer));
  }
  return items;
}).pipe(
  Atom.withEquality(arrayElementsEqual<AttentionItem>),
  Atom.withLabel("web-attention-items"),
);

/** What the user does when they have time. Never part of the count. */
export const laterEntriesAtom = Atom.make((get) =>
  deriveLaterEntries(get(environmentThreadShells.quietThreadShellsAtom)),
).pipe(Atom.withEquality(arrayElementsEqual<LaterEntry>), Atom.withLabel("web-later-entries"));

export const attentionCountAtom = Atom.make(
  (get) =>
    get(attentionItemsAtom).length +
    get(failedScheduledRunsAtom).length +
    get(issueDecisionsAtom("bell")).decisions.length +
    get(atLimitQuestionsAtom).length,
).pipe(Atom.withLabel("web-attention-count"));

/** What waits longest in one thread; null when nothing does. */
export const threadAttentionItemAtom = Atom.family((key: string) =>
  Atom.make((get) => get(attentionItemsAtom).find((item) => threadKey(item) === key) ?? null).pipe(
    Atom.withLabel(`web-attention-thread:${key}`),
  ),
);
