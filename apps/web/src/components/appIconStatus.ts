import { resolveProjectFolderDot } from "@concordia/client-runtime/state/thread-list";
import { getMessages, msg, part, plural } from "gt-react";
import { Atom, type AtomRegistry } from "effect/reactivity";

import { getClientSettings, subscribeClientSettings } from "../hooks/useSettings";
import { attentionCountAtom } from "../state/attention";
import { finishedWorkCountAtom } from "../state/finishedWork";
import { environmentThreadShells } from "../state/threads";
import { type AppIconStatus, setAppIconStatus } from "../threadNotifications";

const anyWorkingAtom = Atom.make((get) =>
  get(environmentThreadShells.quietThreadShellsAtom).some(
    (thread) => resolveProjectFolderDot([thread]) === "working",
  ),
).pipe(Atom.withLabel("web-any-chat-working"));

/** The bell's two counts, so the icon and the bell never disagree, then what still runs. */
export const appIconStatusAtom = Atom.make((get): AppIconStatus => {
  const count = get(attentionCountAtom);
  if (count > 0) return { kind: "waiting", count };
  if (get(finishedWorkCountAtom) > 0) return { kind: "finished" };
  return { kind: get(anyWorkingAtom) ? "working" : "quiet" };
}).pipe(
  Atom.withEquality(
    (left: AppIconStatus, right: AppIconStatus) =>
      left.kind === right.kind &&
      (left.kind !== "waiting" || right.kind !== "waiting" || left.count === right.count),
  ),
  Atom.withLabel("web-app-icon-status"),
);

async function show(status: AppIconStatus, isCurrent: () => boolean) {
  const m = await getMessages();
  if (!isCurrent()) return;
  setAppIconStatus(
    status,
    status.kind === "waiting"
      ? m(
          msg`${plural(
            { count: status.count },
            {
              one: part`${{ count: status.count }} item waits for you`,
              other: part`${{ count: status.count }} items wait for you`,
            },
          )}`,
        )
      : status.kind === "finished"
        ? m(msg("Finished work to look at"))
        : status.kind === "working"
          ? m(msg("Agents are working"))
          : "",
  );
}

/** Keeps the dot on the desktop app's icon in step with the chats. */
export function startAppIconStatus(registry: AtomRegistry.AtomRegistry): () => void {
  if (!window.desktopBridge) return () => undefined;
  let latest: AppIconStatus = { kind: "quiet" };
  const update = (status: AppIconStatus) => {
    latest = status;
    void show(status, () => latest === status);
  };
  let stop: (() => void) | null = null;
  const sync = () => {
    const { appIconStatusEnabled } = getClientSettings();
    if (appIconStatusEnabled === (stop !== null)) return;
    if (stop === null) {
      stop = registry.subscribe(appIconStatusAtom, update, { immediate: true });
    } else {
      stop();
      stop = null;
      update({ kind: "quiet" });
    }
  };
  const unsubscribeSettings = subscribeClientSettings(sync);
  sync();
  return () => {
    unsubscribeSettings();
    stop?.();
  };
}
