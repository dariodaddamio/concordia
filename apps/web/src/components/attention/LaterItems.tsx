import { useAtomValue } from "@effect/atom-react";
import type { LaterEntry } from "@concordia/client-runtime/state/attention";
import { AuthOrchestrationOperateScope } from "@concordia/contracts";
import { T, useGT } from "gt-react";
import { ChevronDownIcon, XIcon } from "lucide-react";
import { useId, useState } from "react";

import { useRelativeTimeState } from "../../hooks/useRelativeTimeState";
import { CAP_CENTERED } from "../../lib/capCentered";
import { cn } from "../../lib/utils";
import { laterEntriesAtom } from "../../state/attention";
import { useEnvironment } from "../../state/environments";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { StepDetails } from "../chat/StepDetails";
import { Button } from "../ui/button";
import { STEP_ICONS } from "./attentionPresentation";
import { QuestionChoice } from "./QuestionChoice";
import { RowAction } from "./RowAction";
import { useOpenLaterItem } from "./useOpenLaterItem";

/** What the user has to do although no agent waits for it, below everything that holds up work. */
export function LaterItems({
  showMachine,
  onOpened,
}: {
  readonly showMachine: boolean;
  readonly onOpened: () => void;
}) {
  const headingId = useId();
  const dismissedId = useId();
  const entries = useAtomValue(laterEntriesAtom);
  const [showsDismissed, setShowsDismissed] = useState(false);
  const open = entries.filter(({ item }) => item.dismissedAt === undefined);
  const dismissed = entries.slice(open.length);
  if (entries.length === 0) return null;
  return (
    <section aria-labelledby={headingId} className="border-t border-border/60 p-1 first:border-t-0">
      <div className="flex min-h-8 items-center gap-2 ps-2.5 pe-1">
        <h3 id={headingId} className="min-w-0 flex-1 text-muted-foreground text-xs">
          <T>
            <span className="font-medium text-foreground">Your to-dos</span> · no agent waits for
            these
          </T>
        </h3>
        {dismissed.length === 0 ? null : (
          <Button
            size="xs"
            variant="ghost-muted"
            aria-expanded={showsDismissed}
            aria-controls={dismissedId}
            onClick={() => setShowsDismissed(!showsDismissed)}
          >
            <T>Dismissed</T>
            <ChevronDownIcon aria-hidden className={cn(showsDismissed && "rotate-180")} />
          </Button>
        )}
      </div>
      <ul className="flex flex-col gap-0.5">
        {open.map((entry) => (
          <LaterRow key={entry.key} entry={entry} showMachine={showMachine} onOpened={onOpened} />
        ))}
      </ul>
      <ul id={dismissedId} hidden={!showsDismissed}>
        {showsDismissed
          ? dismissed.map((entry) => <DismissedRow key={entry.key} entry={entry} />)
          : null}
      </ul>
    </section>
  );
}

function LaterRow({
  entry,
  showMachine,
  onOpened,
}: {
  readonly entry: LaterEntry;
  readonly showMachine: boolean;
  readonly onOpened: () => void;
}) {
  const gt = useGT();
  const { environmentId, threadId, item } = entry;
  const Icon = STEP_ICONS[item.kind];
  const openItem = useOpenLaterItem();
  const machine = useEnvironment(environmentId);
  const offline = machine !== null && machine.connection.phase !== "connected";
  const allowed = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const dismiss = useOrchestrationCommand(threadEnvironment.dismissUserInput);
  const [dismissing, setDismissing] = useState(false);
  const asked = useRelativeTimeState(entry.since);
  const open = () => {
    onOpened();
    openItem(entry);
  };
  return (
    <li
      data-later-item={item.requestId}
      className="rounded-md transition-[opacity,background-color] duration-150 ease-out starting:opacity-0 hover:bg-accent motion-reduce:transition-none"
    >
      <div className="flex items-start">
        <button
          type="button"
          data-attention-open
          onClick={open}
          className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5 rounded-md px-2.5 py-2 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span dir="auto" className={cn("text-foreground text-sm wrap-anywhere", CAP_CENTERED)}>
              {item.prompt}
            </span>
            <span className="flex min-w-0 gap-1 text-muted-foreground text-xs">
              <span dir="auto" className="truncate">
                {entry.title}
              </span>
              {showMachine && machine ? (
                <span className="max-w-1/3 shrink-0 truncate">{`· ${machine.label}`}</span>
              ) : null}
              {offline ? <span className="shrink-0">{gt`· offline`}</span> : null}
              {asked.status !== "relative" ? null : (
                <span className="shrink-0 tabular-nums">{`· ${asked.value}`}</span>
              )}
            </span>
          </span>
        </button>
        <RowAction
          label={gt`Dismiss`}
          icon={<XIcon />}
          disabled={!allowed || offline || dismissing}
          onClick={() => {
            setDismissing(true);
            void dismiss({ environmentId, input: { threadId, requestId: item.requestId } }).then(
              (result) => {
                if (result._tag === "Failure") setDismissing(false);
              },
            );
          }}
        />
      </div>
      {offline ? null : (
        <div className="flex flex-col gap-2 ps-9 pe-2.5 pb-2 empty:hidden">
          <StepDetails step={item} />
          {item.choice === undefined ? null : (
            <QuestionChoice
              threadRef={{ environmentId, threadId }}
              requestId={item.requestId}
              choice={item.choice}
              step={item.kind === "decide" ? null : { kind: item.kind }}
              question={item.prompt}
              onSayMore={open}
            />
          )}
        </div>
      )}
    </li>
  );
}

function DismissedRow({ entry }: { readonly entry: LaterEntry }) {
  const { environmentId, threadId, item } = entry;
  const allowed = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const restore = useOrchestrationCommand(threadEnvironment.restoreLaterItem);
  const [restoring, setRestoring] = useState(false);
  return (
    <li className="flex items-center gap-2 rounded-md ps-9 pe-1.5 hover:bg-accent">
      <span
        dir="auto"
        className="min-w-0 flex-1 py-1.5 text-muted-foreground text-xs wrap-anywhere"
      >
        {item.prompt}
      </span>
      <Button
        size="xs"
        variant="ghost-muted"
        disabled={!allowed || restoring}
        onClick={() => {
          setRestoring(true);
          void restore({ environmentId, input: { threadId, requestId: item.requestId } }).then(
            (result) => {
              if (result._tag === "Failure") setRestoring(false);
            },
          );
        }}
      >
        <T>Bring back</T>
      </Button>
    </li>
  );
}
