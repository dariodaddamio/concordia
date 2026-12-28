import {
  deriveFinishedWork,
  type FinishedWorkMark,
  unseenShown,
} from "@concordia/client-runtime/state/finished-work";
import { AsyncResult, Atom } from "effect/reactivity";
import { runAtomCommand } from "@concordia/client-runtime/state/runtime";
import {
  type EnvironmentId,
  IsoDateTime,
  type OrchestrationV2ShownWork,
  type ScopedThreadRef,
} from "@concordia/contracts";
import { create } from "zustand";

import { getDocumentActivity } from "../lib/documentActivity";
import { rightPanelHostRef } from "../rightPanelStore";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readThreadShell } from "./entities";
import { environmentThreadShells, threadEnvironment } from "./threads";
import { threadTriagePermitted } from "./use-orchestration-command";

const MAX_TIMEOUT_MS = 2_147_483_647;

/** Finished work the user has not looked at, across projects and machines, newest first. */
export const finishedWorkAtom = Atom.make((get) => {
  const now = Date.now();
  const { chats, nextWakeAt } = deriveFinishedWork(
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
  return chats;
}).pipe(Atom.withLabel("web-finished-work"));

export const finishedWorkCountAtom = Atom.make((get) => get(finishedWorkAtom).length).pipe(
  Atom.withLabel("web-finished-work-count"),
);

interface SentMark extends FinishedWorkMark {
  /** The visit that marking the result moved, to go back to. */
  readonly visitedBefore: string | null;
}

/** The last mark the user made in the list, until another one replaces it. */
export const useLastFinishedWorkMark = create<{
  last: { readonly at: number; readonly marks: ReadonlyArray<SentMark> } | null;
}>(() => ({ last: null }));

const send = async (mark: SentMark, seen: boolean): Promise<boolean> => {
  const visitedAt = seen ? mark.resultAt : mark.visitedBefore;
  const result = await runAtomCommand(appAtomRegistry, threadEnvironment.markFinishedWork, {
    environmentId: mark.ref.environmentId,
    input: {
      threadId: mark.ref.threadId,
      seen,
      keys: mark.keys,
      ...(visitedAt === null ? {} : { visitedAt: IsoDateTime.make(visitedAt) }),
    },
  });
  return !AsyncResult.isFailure(result);
};

/** Marks work as seen from the list, and keeps what `undoFinishedWorkMark` needs. */
export async function markFinishedWorkSeen(marks: ReadonlyArray<FinishedWorkMark>) {
  const sent = marks
    .filter(({ ref }) => threadTriagePermitted(ref.environmentId))
    .map((mark): SentMark => {
      const visitedBefore =
        mark.resultAt === null ? null : (readThreadShell(mark.ref)?.lastVisitedAt ?? null);
      return { ...mark, visitedBefore };
    });
  const accepted = await Promise.all(sent.map((mark) => send(mark, true)));
  const marked = sent.filter((_, index) => accepted[index]);
  if (marked.length > 0) {
    useLastFinishedWorkMark.setState({ last: { at: Date.now(), marks: marked } });
  }
}

export async function undoFinishedWorkMark() {
  const { last } = useLastFinishedWorkMark.getState();
  if (last === null) return;
  useLastFinishedWorkMark.setState({ last: null });
  const accepted = await Promise.all(last.marks.map((mark) => send(mark, false)));
  const kept = last.marks.filter((_, index) => !accepted[index]);
  if (kept.length > 0) useLastFinishedWorkMark.setState({ last: { ...last, marks: kept } });
}

/** Marks files as seen because the user opened them, which is not a mark to take back. */
export const markFilesOpened = (ref: ScopedThreadRef, keys: ReadonlyArray<string>) =>
  threadTriagePermitted(ref.environmentId)
    ? void send({ ref, keys, resultAt: null, visitedBefore: null }, true)
    : undefined;

// The shell takes a moment to say that a mark arrived; until then the same one is not sent again.
const sentOnScreen = new Set<string>();

/** Marks what an agent showed as seen, while the user looks at `view` with it on screen. */
export function markShownOnScreen(
  environmentId: EnvironmentId,
  view: Window,
  onScreen: (item: OrchestrationV2ShownWork, owner: ScopedThreadRef) => boolean,
) {
  const { visible, focused } = getDocumentActivity(view);
  if (!visible || !focused || !threadTriagePermitted(environmentId)) return;
  const shells = appAtomRegistry.get(environmentThreadShells.threadShellsAtom);
  for (const { owner, item } of unseenShown(shells, environmentId)) {
    const id = `${item.turnItemId}:${item.key}`;
    if (sentOnScreen.has(id) || !onScreen(item, owner)) continue;
    sentOnScreen.add(id);
    void send({ ref: owner, keys: [item.key], resultAt: null, visitedBefore: null }, true).then(
      () => sentOnScreen.delete(id),
    );
  }
}

/** Whether a web page an agent showed is the one in `threadRef`'s panel; it has no stored file. */
export const isShownPage =
  (threadRef: ScopedThreadRef, showId: string, itemId: string) =>
  (item: OrchestrationV2ShownWork, owner: ScopedThreadRef) => {
    if (item.kind !== "web" || item.showId !== showId || item.itemId !== itemId) return false;
    const host = rightPanelHostRef(threadRef).threadId;
    return (
      host === owner.threadId ||
      host === item.threadId ||
      rightPanelHostRef(owner).threadId === host
    );
  };
