import { useAtomValue } from "@effect/atom-react";
import { type AnsweredEntry, answerFailed } from "@concordia/client-runtime/state/attention";
import { AuthOrchestrationOperateScope } from "@concordia/contracts";
import { msg, T, useGT, useMessages } from "gt-react";
import { CheckIcon } from "lucide-react";
import { useId, useState } from "react";

import { useRelativeTimeState } from "../../hooks/useRelativeTimeState";
import { CAP_CENTERED } from "../../lib/capCentered";
import { cn } from "../../lib/utils";
import { answeredEntriesAtom } from "../../state/attention";
import { useEnvironment } from "../../state/environments";
import { markFinishedWorkSeen } from "../../state/finishedWork";
import { useEnvironmentScope } from "../../state/session";
import { ANSWER_STATES, RetryAnswer } from "../chat/AnswerStatus";
import { RowAction } from "./RowAction";
import { SettleChat } from "./SettleChat";
import { useOpenAttentionThread } from "./useOpenAttentionItem";

/** What became of the user's answers, until they have seen each turn end. */
export function AnsweredItems({
  showMachine,
  onOpened,
}: {
  readonly showMachine: boolean;
  readonly onOpened: () => void;
}) {
  const headingId = useId();
  const entries = useAtomValue(answeredEntriesAtom);
  if (entries.length === 0) return null;
  return (
    <section aria-labelledby={headingId} className="border-t border-border/60 p-1 first:border-t-0">
      <h3
        id={headingId}
        className="flex min-h-8 items-center truncate px-2.5 text-muted-foreground text-xs"
      >
        <T>You answered</T>
      </h3>
      <ul className="flex flex-col gap-0.5">
        {entries.map((entry) => (
          <AnsweredRow
            key={entry.key}
            entry={entry}
            showMachine={showMachine}
            onOpened={onOpened}
          />
        ))}
      </ul>
    </section>
  );
}

function AnsweredRow({
  entry,
  showMachine,
  onOpened,
}: {
  readonly entry: AnsweredEntry;
  readonly showMachine: boolean;
  readonly onOpened: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, threadId, item } = entry;
  const threadRef = { environmentId, threadId };
  const openThread = useOpenAttentionThread();
  const machine = useEnvironment(environmentId);
  const offline = machine !== null && machine.connection.phase !== "connected";
  const allowed = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const [marking, setMarking] = useState(false);
  const since = useRelativeTimeState(entry.since);
  const { Icon, tone, label } = ANSWER_STATES[item.state];
  const { endedAt } = item;
  return (
    <li
      data-answered-item={item.requestId}
      data-answer-state={item.state}
      className="rounded-md transition-[opacity,background-color] duration-150 ease-out starting:opacity-0 hover:bg-accent motion-reduce:transition-none"
    >
      <div className="flex items-start">
        <button
          type="button"
          data-attention-open
          onClick={() => {
            onOpened();
            openThread(threadRef);
          }}
          className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5 rounded-md px-2.5 py-2 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", tone)} />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span dir="auto" className={cn("text-foreground text-sm wrap-anywhere", CAP_CENTERED)}>
              {item.prompt}
            </span>
            <span className={cn("text-xs", tone)}>
              {entry.atLimit ? m(msg("Stopped at the usage limit")) : m(label)}
            </span>
            <span className="flex min-w-0 gap-1 text-muted-foreground text-xs">
              <span dir="auto" className="truncate">
                {entry.title}
              </span>
              {showMachine && machine ? (
                <span className="max-w-1/3 shrink-0 truncate">{`· ${machine.label}`}</span>
              ) : null}
              {offline ? <span className="shrink-0">{gt`· offline`}</span> : null}
              {since.status !== "relative" ? null : (
                <span className="shrink-0 tabular-nums">{`· ${since.value}`}</span>
              )}
            </span>
          </span>
        </button>
        {answerFailed(entry) ? <SettleChat threadRef={threadRef} /> : null}
        {endedAt !== undefined && item.state !== "failed" ? (
          <RowAction
            label={gt`Mark as seen`}
            icon={<CheckIcon />}
            disabled={!allowed || offline || marking}
            onClick={() => {
              setMarking(true);
              void markFinishedWorkSeen([{ ref: threadRef, keys: [], resultAt: endedAt }]).then(
                () => setMarking(false),
              );
            }}
          />
        ) : null}
      </div>
      {entry.atLimit ? null : (
        <div className="flex flex-col items-start gap-1 ps-9 pe-2.5 pb-2 empty:hidden">
          <RetryAnswer threadRef={threadRef} requestId={item.requestId} state={item.state} />
        </div>
      )}
    </li>
  );
}
