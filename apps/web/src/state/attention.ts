import {
  type AnsweredEntry,
  answerFailed,
  type AttentionItem,
  deriveAnsweredEntries,
  deriveAttentionList,
  deriveLaterEntries,
  type LaterEntry,
  withoutFailedAnswers,
} from "@concordia/client-runtime/state/attention";
import { arrayElementsEqual, threadKey } from "@concordia/client-runtime/state/entities";
import { Atom } from "effect/reactivity";

import { atLimitQuestionsAtom } from "./atLimitQuestions";
import { failedScheduledRunsAtom } from "./failedScheduledRuns";
import { issueDecisionsAtom } from "./issueDecisions";
import { environmentThreadShells } from "./threads";

const MAX_TIMEOUT_MS = 2_147_483_647;

/** Everything that waits for the user, across projects and machines. */
const attentionItemsAtom = Atom.make((get): ReadonlyArray<AttentionItem> => {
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

/** What the user has to do although no agent waits for it, dismissed ones too. */
export const laterEntriesAtom = Atom.make((get) =>
  deriveLaterEntries(get(environmentThreadShells.quietThreadShellsAtom)),
).pipe(Atom.withEquality(arrayElementsEqual<LaterEntry>), Atom.withLabel("web-later-entries"));

/** What the user answered, until they have seen its turn end. */
export const answeredEntriesAtom = Atom.make((get) =>
  deriveAnsweredEntries(get(environmentThreadShells.quietThreadShellsAtom)),
).pipe(
  Atom.withEquality(arrayElementsEqual<AnsweredEntry>),
  Atom.withLabel("web-answered-entries"),
);

/** The list's own rows; a failed answer stands for the failed chat it is in. */
export const attentionRowsAtom = Atom.make((get) =>
  withoutFailedAnswers(get(attentionItemsAtom), get(answeredEntriesAtom)),
).pipe(Atom.withEquality(arrayElementsEqual<AttentionItem>), Atom.withLabel("web-attention-rows"));

/** Every open item of the list. The app icon shows the same number. */
export const attentionCountAtom = Atom.make(
  (get) =>
    get(attentionRowsAtom).length +
    get(laterEntriesAtom).filter(({ item }) => item.dismissedAt === undefined).length +
    get(answeredEntriesAtom).filter(answerFailed).length +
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
