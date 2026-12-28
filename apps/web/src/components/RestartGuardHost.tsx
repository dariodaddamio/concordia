import { useAtomMount, useAtomValue } from "@effect/atom-react";
import { T, useGT, useLocale } from "gt-react";

import {
  answerRestartGuard,
  ASK_AGAIN_MINUTES,
  quitGuardAtom,
  runningThreadsAtom,
  useRestartGuard,
} from "../restartGuard";
import {
  AlertDialog,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "./ui/alert-dialog";
import { Button } from "./ui/button";

const MAX_NAMED_IN_BAR = 2;

/** Asks before a restart or a quit cuts work off, and shows that the app waits for it. */
export function RestartGuardHost() {
  useAtomMount(quitGuardAtom);
  const gt = useGT();
  const locale = useLocale();
  const guard = useRestartGuard();
  const running = useAtomValue(runningThreadsAtom).filter(
    (thread) => guard.status !== "idle" && guard.environmentIds.has(thread.environmentId),
  );
  const quits = guard.status !== "idle" && guard.action === "quit";
  const version = guard.status === "idle" ? undefined : guard.updateVersion;
  const waited = guard.status !== "idle" && guard.waited;
  const overdue = guard.status !== "idle" && guard.overdue;
  const count = running.length;
  const names = new Intl.ListFormat(locale, { type: "conjunction" }).format([
    ...running.slice(0, MAX_NAMED_IN_BAR).map((thread) => thread.title),
    ...(count > MAX_NAMED_IN_BAR ? [gt`${{ more: count - MAX_NAMED_IN_BAR }} more`] : []),
  ]);
  return (
    <>
      <AlertDialog
        open={guard.status === "asking"}
        onOpenChange={(open) => {
          if (!open) answerRestartGuard("cancel");
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {version !== undefined
                ? gt`Chats are still running. Install update ${{ version }} anyway?`
                : quits
                  ? gt`Chats are still running. Quit anyway?`
                  : gt`Chats are still running. Restart anyway?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {overdue ? gt`It has waited for ${{ minutes: ASK_AGAIN_MINUTES }} minutes.` : null}{" "}
              <T>This would cut them off. Afterwards each chat goes on or says what was lost.</T>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <ul className="flex max-h-[40dvh] flex-col gap-1 overflow-y-auto px-6 pb-4 text-sm">
            {running.map((thread) => (
              <li key={`${thread.environmentId}:${thread.id}`} className="flex min-w-0 gap-2">
                <span dir="auto" className="min-w-0 flex-1 truncate">
                  {thread.title}
                </span>
                <span className="shrink-0 text-muted-foreground">
                  {thread.source.activeRunId === null ? gt`background work` : gt`working`}
                </span>
              </li>
            ))}
          </ul>
          <AlertDialogFooter>
            <Button variant="outline" onClick={() => answerRestartGuard("cancel")}>
              <T>Cancel</T>
            </Button>
            <Button variant="destructive-outline" onClick={() => answerRestartGuard("now")}>
              {version !== undefined ? gt`Install now` : quits ? gt`Quit now` : gt`Restart now`}
            </Button>
            <Button onClick={() => answerRestartGuard("wait")}>
              {waited ? gt`Keep waiting` : <T>Wait until finished</T>}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
      {guard.status === "waiting" ? (
        <div
          role="status"
          className="fixed inset-x-0 top-14 z-50 mx-auto flex w-fit max-w-[min(36rem,calc(100vw-2rem))] items-center gap-3 rounded-lg border bg-popover px-3 py-2 text-popover-foreground text-sm shadow-lg max-sm:flex-col max-sm:items-stretch"
        >
          <span className="min-w-0">
            <span className="block font-medium">
              {version !== undefined
                ? gt`Update ${{ version }} is ready`
                : quits
                  ? gt`Concordia closes when the running chats are finished`
                  : gt`The restart waits until the running chats are finished`}
            </span>
            <span dir="auto" className="line-clamp-2 text-muted-foreground wrap-anywhere">
              {count === 0
                ? gt`Nothing is running anymore. It goes on in a moment.`
                : gt`Waits until these chats are finished: ${{ names }}`}
            </span>
          </span>
          <span className="flex shrink-0 justify-end gap-2">
            <Button size="xs" variant="outline" onClick={() => answerRestartGuard("cancel")}>
              <T>Cancel</T>
            </Button>
            <Button size="xs" onClick={() => answerRestartGuard("review")}>
              {version !== undefined ? gt`Install now…` : quits ? gt`Quit now…` : gt`Restart now…`}
            </Button>
          </span>
        </div>
      ) : null}
    </>
  );
}
