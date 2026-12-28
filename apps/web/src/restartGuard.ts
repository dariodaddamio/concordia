import { arrayElementsEqual } from "@concordia/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@concordia/client-runtime/state/shell";
import { type EnvironmentId, isProviderNativeSubagentThread } from "@concordia/contracts";
import { Atom } from "effect/reactivity";
import { createStore, useStore } from "zustand";

import { appAtomRegistry } from "./rpc/atomRegistry";
import { environmentThreadShells, localEnvironmentIdsAtom } from "./state/threads";

/** A finished turn can start the next message a moment later, so quiet has to last this long. */
const QUIET_MS = 3_000;

/** With agents at work all day the quiet moment never comes, so a wait this long asks again. */
export const ASK_AGAIN_MINUTES = 20;

interface RestartRequest {
  readonly action: "quit" | "restart";
  /** The version that the restart installs. */
  readonly updateVersion?: string | undefined;
  /** The machines that stop. */
  readonly environmentIds: ReadonlySet<EnvironmentId>;
  readonly resolve: (goAhead: boolean) => void;
}

type RestartGuardState =
  | { readonly status: "idle" }
  | (RestartRequest & {
      readonly status: "asking" | "waiting";
      /** Someone chose to wait, so the restart still happens once the work is finished. */
      readonly waited: boolean;
      /** The wait took too long and the question came back by itself. */
      readonly overdue: boolean;
    });

/** What stops with the server: a turn, or background work a chat still waits for. */
function isRunning(thread: EnvironmentThreadShell): boolean {
  return (
    thread.archivedAt === null &&
    !isProviderNativeSubagentThread(thread.source) &&
    (thread.source.activeRunId !== null || thread.pendingBackgroundTasks.length > 0)
  );
}

export const runningThreadsAtom = Atom.make((get) =>
  get(environmentThreadShells.quietThreadShellsAtom).filter(isRunning),
).pipe(
  Atom.withEquality(arrayElementsEqual<EnvironmentThreadShell>),
  Atom.withLabel("web-running-threads"),
);

/** Asks before work is cut off and waits for it, on whatever tells it what still runs. */
export function makeRestartGuard(work: {
  readonly runsOn: (environmentIds: ReadonlySet<EnvironmentId>) => boolean;
  readonly subscribe: (onChange: () => void) => () => void;
}) {
  const store = createStore<RestartGuardState>(() => ({ status: "idle" }));

  const settle = (goAhead: boolean) => {
    const state = store.getState();
    if (state.status === "idle") return;
    store.setState({ status: "idle" }, true);
    state.resolve(goAhead);
  };

  /** Goes ahead once the work is finished, also while the question is open again. */
  const waitForQuiet = ({ environmentIds, resolve }: RestartRequest) => {
    let quiet: ReturnType<typeof setTimeout> | undefined;
    let askAgain: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      clearTimeout(quiet);
      if (!work.runsOn(environmentIds)) quiet = setTimeout(() => settle(true), QUIET_MS);
    };
    const stopWatching = work.subscribe(check);
    const follow = (state: RestartGuardState) => {
      clearTimeout(askAgain);
      if (state.status === "idle" || state.resolve !== resolve) {
        clearTimeout(quiet);
        stopWatching();
        unsubscribe();
      } else if (state.status === "waiting") {
        askAgain = setTimeout(
          () => store.setState({ ...state, status: "asking", overdue: true }, true),
          ASK_AGAIN_MINUTES * 60_000,
        );
      }
    };
    const unsubscribe = store.subscribe(follow);
    follow(store.getState());
    check();
  };

  return {
    store,
    ask(request: Omit<RestartRequest, "resolve">): Promise<boolean> {
      // A newer question takes the place of the one before it.
      settle(false);
      if (!work.runsOn(request.environmentIds)) return Promise.resolve(true);
      return new Promise((resolve) => {
        store.setState(
          { ...request, status: "asking", waited: false, overdue: false, resolve },
          true,
        );
      });
    },
    answer(answer: "now" | "wait" | "review" | "cancel") {
      if (answer === "now" || answer === "cancel") return settle(answer === "now");
      const state = store.getState();
      if (answer === "review") {
        if (state.status === "waiting") store.setState({ ...state, status: "asking" }, true);
        return;
      }
      if (state.status !== "asking") return;
      store.setState({ ...state, status: "waiting", waited: true, overdue: false }, true);
      if (!state.waited) waitForQuiet(state);
    },
  };
}

const runsOn = (environmentIds: ReadonlySet<EnvironmentId>) =>
  appAtomRegistry
    .get(runningThreadsAtom)
    .some((thread) => environmentIds.has(thread.environmentId));

const guard = makeRestartGuard({
  runsOn,
  subscribe: (onChange) => appAtomRegistry.subscribe(runningThreadsAtom, onChange),
});

export const useRestartGuard = () => useStore(guard.store);

/** `review` opens the question again while a restart waits, with the chats it would cut off. */
export const answerRestartGuard = guard.answer;

/**
 * Says what still runs before a restart cuts it off. Resolves at once when nothing does, and after
 * the work is finished when the person wants to wait. False when they keep things as they are.
 */
export function askBeforeRestart(
  environmentIds: Iterable<EnvironmentId>,
  {
    action = "restart",
    updateVersion,
  }: Partial<Pick<RestartRequest, "action" | "updateVersion">> = {},
): Promise<boolean> {
  return guard.ask({ action, updateVersion, environmentIds: new Set(environmentIds) });
}

/** The same for the servers this app runs itself, which stop when it restarts. */
export const askBeforeLocalRestart = (updateVersion?: string) =>
  askBeforeRestart(appAtomRegistry.get(localEnvironmentIdsAtom), { updateVersion });

let quitQuestionOpen = false;

/** Tells the desktop app whether closing it would cut work off, and answers when it asks. */
export const quitGuardAtom = Atom.make((get) => {
  const bridge = window.desktopBridge;
  if (!bridge?.setQuitGuard || !bridge.onQuitRequested) return;
  const { setQuitGuard } = bridge;
  const local = new Set(get(localEnvironmentIdsAtom));
  const running = get(runningThreadsAtom).some((thread) => local.has(thread.environmentId));
  // While a quit waits for the person, closing the app again must go through.
  if (!quitQuestionOpen) void setQuitGuard(running ? "on" : "off");
  get.addFinalizer(
    bridge.onQuitRequested(() => {
      if (quitQuestionOpen) return answerRestartGuard("now");
      quitQuestionOpen = true;
      void setQuitGuard("open");
      void askBeforeRestart(local, { action: "quit" }).then((goAhead) => {
        quitQuestionOpen = false;
        void setQuitGuard(goAhead ? "quit" : runsOn(local) ? "on" : "off");
      });
    }),
  );
}).pipe(Atom.withLabel("web-quit-guard"));
