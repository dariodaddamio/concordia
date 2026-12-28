import { useAtomValue } from "@effect/atom-react";
import type { AttentionItem } from "@concordia/client-runtime/state/attention";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@concordia/client-runtime/state/runtime";
import { REFUSED_COMMAND_ANSWERS } from "@concordia/client-runtime/state/thread-requests";
import { thrownErrorMessage } from "@concordia/client-runtime/errors";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ProviderApprovalDecision,
  type ProviderApprovalRefusedCommand,
  restartLossFlagId,
} from "@concordia/contracts";
import { T, useGT, useMessages } from "gt-react";
import { CheckIcon, GaugeIcon, XIcon } from "lucide-react";
import { type KeyboardEvent, useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useRelativeTimeState } from "../../hooks/useRelativeTimeState";
import { usePrimarySettings } from "../../hooks/useSettings";
import { useThreadActions } from "../../hooks/useThreadActions";
import { cn } from "../../lib/utils";
import { attentionItemsAtom } from "../../state/attention";
import { atLimitQuestionsAtom, closeAtLimitQuestion } from "../../state/atLimitQuestions";
import { failedScheduledRunsAtom } from "../../state/failedScheduledRuns";
import { finishedWorkCountAtom } from "../../state/finishedWork";
import { useEnvironment, useEnvironments } from "../../state/environments";
import { issueDecisionsAtom } from "../../state/issueDecisions";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { AnimatedHeight } from "../AnimatedHeight";
import { LimitWaitActions } from "../chat/LimitWaitActions";
import { RefusedCommandDetails } from "../chat/RefusedCommandDetails";
import { RestartLossAction } from "../chat/RestartLossBanner";
import { openAtLimitQuestion } from "../settings/atLimitQuestionStore";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { FailedScheduledRuns } from "./FailedScheduledRuns";
import { FinishedWork } from "./FinishedWork";
import { IssueDecisions } from "./IssueDecisions";
import { RowAction } from "./RowAction";
import { ATTENTION_KINDS } from "./attentionPresentation";
import { useAttentionLine } from "./useAttentionLine";
import { useOpenAttentionItem } from "./useOpenAttentionItem";

const ROW_SELECTOR = "[data-attention-open]";

/** Up and Down move between rows; Tab also reaches the answers inside one. */
function moveBetweenRows(event: KeyboardEvent<HTMLElement>) {
  const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
  if (step === 0 || event.target instanceof HTMLTextAreaElement) return;
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>(ROW_SELECTOR)];
  const row = (event.target as HTMLElement).closest("li")?.querySelector<HTMLElement>(ROW_SELECTOR);
  const next = rows[row ? rows.indexOf(row) + step : 0];
  event.preventDefault();
  next?.focus();
}

export function AttentionList({ onOpened }: { readonly onOpened: () => void }) {
  const items = useAtomValue(attentionItemsAtom);
  const hasFinished = useAtomValue(finishedWorkCountAtom) > 0;
  const { environments } = useEnvironments();
  const issues = useAtomValue(issueDecisionsAtom("list"));
  const limitQuestions = useAtomValue(atLimitQuestionsAtom);
  const failedRuns = useAtomValue(failedScheduledRunsAtom);
  const now = Date.parse(`${useNowMinute()}:00Z`);
  return (
    <AnimatedHeight>
      <div onKeyDown={moveBetweenRows}>
        {items.length === 0 &&
        issues.decisions.length + limitQuestions.length + failedRuns.length >
          0 ? null : items.length === 0 ? (
          <p
            className={cn(
              "flex items-center justify-center gap-2 px-4 text-muted-foreground text-sm",
              hasFinished ? "py-3" : "py-6",
            )}
          >
            <CheckIcon aria-hidden className="size-4 text-success" />
            <T>Nothing waits for you</T>
          </p>
        ) : (
          <ul className="flex flex-col gap-0.5 p-1">
            {items.map((item) => (
              <AttentionRow
                key={item.key}
                item={item}
                now={now}
                showMachine={environments.length > 1}
                onOpened={onOpened}
              />
            ))}
          </ul>
        )}
        <FailedScheduledRuns
          runs={failedRuns}
          showMachine={environments.length > 1}
          onOpened={onOpened}
        />
        {limitQuestions.length === 0 ? null : (
          <ul className="flex flex-col gap-0.5 border-t border-border/60 p-1 first:border-t-0">
            {limitQuestions.map((environmentId) => (
              <AtLimitQuestionRow
                key={environmentId}
                environmentId={environmentId}
                showMachine={environments.length > 1}
                onOpened={onOpened}
              />
            ))}
          </ul>
        )}
        <IssueDecisions {...issues} showMachine={environments.length > 1} />
        <FinishedWork now={now} showMachine={environments.length > 1} onOpened={onOpened} />
      </div>
    </AnimatedHeight>
  );
}

/** Asked once of someone who had two accounts before there was a question. */
function AtLimitQuestionRow({
  environmentId,
  showMachine,
  onOpened,
}: {
  readonly environmentId: EnvironmentId;
  readonly showMachine: boolean;
  readonly onOpened: () => void;
}) {
  const gt = useGT();
  const machine = useEnvironment(environmentId);
  return (
    <li className="flex items-start rounded-md hover:bg-accent">
      <button
        type="button"
        data-attention-open
        onClick={() => {
          onOpened();
          openAtLimitQuestion(environmentId);
        }}
        className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5 rounded-md px-2.5 py-2 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <GaugeIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-info" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-foreground text-sm wrap-anywhere">
            <T>What happens when an account reaches its limit?</T>
          </span>
          <span className="text-muted-foreground text-xs">
            <T>You have not chosen yet. Chats go on with your next account.</T>
            {showMachine && machine ? ` · ${machine.label}` : null}
          </span>
        </span>
      </button>
      <RowAction
        label={gt`Dismiss`}
        icon={<XIcon />}
        disabled={false}
        onClick={() => closeAtLimitQuestion(environmentId)}
      />
    </li>
  );
}

function AttentionRow({
  item,
  now,
  showMachine,
  onOpened,
}: {
  readonly item: AttentionItem;
  readonly now: number;
  readonly showMachine: boolean;
  readonly onOpened: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const open = useOpenAttentionItem();
  const { Icon, tone, label } = ATTENTION_KINDS[item.kind];
  const machine = useEnvironment(item.environmentId);
  const offline = machine !== null && machine.connection.phase !== "connected";
  const line = useAttentionLine(item, timestampFormat, now);
  const waited = useRelativeTimeState(item.since);
  return (
    <li className="rounded-md transition-[opacity,background-color] duration-150 ease-out starting:opacity-0 hover:bg-accent motion-reduce:transition-none">
      <div className="flex items-start">
        <button
          type="button"
          data-attention-open
          onClick={() => {
            onOpened();
            open(item);
          }}
          className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5 rounded-md px-2.5 py-2 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          <Icon role="img" aria-label={m(label)} className={cn("mt-0.5 size-4 shrink-0", tone)} />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <SharedTooltipTrigger
              render={
                <span
                  dir="auto"
                  className={cn(
                    "text-foreground text-sm",
                    // The time stands at the end, so this line is never cut.
                    item.kind === "limit" ? "wrap-anywhere" : "truncate",
                  )}
                />
              }
              label={line}
              side="bottom"
            >
              {line}
            </SharedTooltipTrigger>
            <span className="flex min-w-0 gap-1 text-muted-foreground text-xs">
              <span dir="auto" className="truncate">
                {item.title}
              </span>
              {showMachine && machine ? (
                <span className="max-w-1/3 shrink-0 truncate">{`· ${machine.label}`}</span>
              ) : null}
              {offline ? <span className="shrink-0">{gt`· offline`}</span> : null}
              {waited.status !== "relative" ? null : (
                <span className="shrink-0 tabular-nums">
                  {"· "}
                  <span className="sr-only">{gt`waiting for`} </span>
                  {waited.value}
                </span>
              )}
            </span>
          </span>
        </button>
        {item.kind === "flag" ? <DismissFlag item={item} flagId={item.flagId} /> : null}
        {item.kind === "restart" ? (
          <DismissFlag item={item} flagId={restartLossFlagId(item.loss)} />
        ) : null}
        {item.kind === "failed" || (item.kind === "limit" && !item.ofTask) ? (
          <SettleChat item={item} />
        ) : null}
      </div>
      {item.kind === "question" && item.choice !== null && !offline ? (
        <QuestionChoice item={item} choice={item.choice} question={line} />
      ) : null}
      {item.kind === "approval" && item.refusedCommand !== null && !offline ? (
        <RefusedCommandChoice item={item} refusedCommand={item.refusedCommand} question={line} />
      ) : null}
      {item.kind === "limit" && !offline ? <LimitChoice item={item} now={now} /> : null}
      {item.kind === "restart" && !offline ? (
        <div className="ps-9 pe-2.5 pb-2 text-xs">
          <RestartLossAction
            threadRef={{ environmentId: item.environmentId, threadId: item.threadId }}
            loss={item.loss}
          />
        </div>
      ) : null}
    </li>
  );
}

function DismissFlag({ item, flagId }: { readonly item: AttentionItem; readonly flagId: string }) {
  const gt = useGT();
  const allowed = useEnvironmentScope(item.environmentId, AuthOrchestrationOperateScope);
  const dismiss = useOrchestrationCommand(threadEnvironment.dismissAttentionFlag);
  const [dismissing, setDismissing] = useState(false);
  return (
    <RowAction
      label={gt`Dismiss`}
      icon={<XIcon />}
      disabled={!allowed || dismissing}
      onClick={() => {
        setDismissing(true);
        void dismiss({
          environmentId: item.environmentId,
          input: { threadId: item.threadId, flagId },
        }).then((result) => {
          if (result._tag === "Failure") setDismissing(false);
        });
      }}
    />
  );
}

/** The way out for a chat the user is done with; a chat that runs again leaves the list by itself. */
function SettleChat({ item }: { readonly item: AttentionItem }) {
  const gt = useGT();
  const { settleThread } = useThreadActions();
  const allowed = useEnvironmentScope(item.environmentId, AuthOrchestrationOperateScope);
  const [settling, setSettling] = useState(false);
  return (
    <RowAction
      label={gt`Settle chat`}
      icon={<CheckIcon />}
      disabled={!allowed || settling}
      onClick={() => {
        setSettling(true);
        void settleThread({ environmentId: item.environmentId, threadId: item.threadId }).then(
          (result) => {
            if (result._tag === "Failure") setSettling(false);
          },
        );
      }}
    />
  );
}

function LimitChoice({
  item,
  now,
}: {
  readonly item: Extract<AttentionItem, { kind: "limit" }>;
  readonly now: number;
}) {
  const update = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 ps-9 pe-2.5 pb-2 text-xs">
      <LimitWaitActions
        threadRef={{ environmentId: item.environmentId, threadId: item.threadId }}
        runId={item.runId}
        resumes={item.autoResume}
        canResumeLater={!item.gaveUp && item.until !== null && Date.parse(item.until) > now}
        onResumes={async (enabled) => {
          const result = await update({
            environmentId: item.environmentId,
            input: {
              threadId: item.threadId,
              ...(item.label === null
                ? {
                    limitRecovery: {
                      runId: item.runId,
                      resetAt: item.until ?? item.since ?? new Date().toISOString(),
                      autoResume: enabled,
                    },
                  }
                : { accountRouting: { resumeWait: { runId: item.runId, enabled } } }),
            },
          });
          if (result._tag === "Failure") throw squashAtomCommandFailure(result);
        }}
      />
    </div>
  );
}

function RefusedCommandChoice({
  item,
  refusedCommand,
  question,
}: {
  readonly item: Extract<AttentionItem, { kind: "approval" }>;
  readonly refusedCommand: ProviderApprovalRefusedCommand;
  readonly question: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const allowed = useEnvironmentScope(item.environmentId, AuthOrchestrationOperateScope);
  const respond = useOrchestrationCommand(threadEnvironment.respondToApproval, {
    reportFailure: false,
  });
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async (decision: ProviderApprovalDecision) => {
    if (sent) return;
    setSent(true);
    setError(null);
    const result = await respond({
      environmentId: item.environmentId,
      input: { threadId: item.threadId, requestId: item.requestId, decision },
    });
    // The row stays as sent until the server takes the request away.
    if (result._tag === "Success") return;
    setSent(false);
    if (isAtomCommandInterrupted(result)) return;
    setError(
      thrownErrorMessage(squashAtomCommandFailure(result), m) ??
        gt`Failed to submit approval decision.`,
    );
  };
  return (
    <div className="flex min-w-0 flex-col gap-2 ps-9 pe-2.5 pb-2">
      <RefusedCommandDetails refusedCommand={refusedCommand} />
      <div role="group" aria-label={question} className="flex flex-wrap gap-1.5">
        {REFUSED_COMMAND_ANSWERS.map(({ decision, label }) => (
          <Button
            key={decision}
            size="xs"
            variant={decision === "accept" ? "default" : "outline"}
            disabled={!allowed || sent}
            onClick={() => void send(decision)}
          >
            {m(label)}
          </Button>
        ))}
      </div>
      {error === null ? null : (
        <p role="alert" className="text-destructive-foreground text-xs">
          {error}
        </p>
      )}
    </div>
  );
}

function QuestionChoice({
  item,
  choice,
  question,
}: {
  readonly item: Extract<AttentionItem, { kind: "question" }>;
  readonly choice: NonNullable<Extract<AttentionItem, { kind: "question" }>["choice"]>;
  readonly question: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const allowed = useEnvironmentScope(item.environmentId, AuthOrchestrationOperateScope);
  const respond = useOrchestrationCommand(threadEnvironment.respondToUserInput, {
    reportFailure: false,
  });
  const [answer, setAnswer] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const send = async (label: string) => {
    if (answer !== null) return;
    setAnswer(label);
    setError(null);
    const result = await respond({
      environmentId: item.environmentId,
      input: {
        threadId: item.threadId,
        requestId: item.requestId,
        answers: { [choice.questionId]: label },
      },
    });
    // The row stays as sent until the server takes the question away.
    if (result._tag === "Success") return;
    setAnswer(null);
    if (isAtomCommandInterrupted(result)) return;
    setError(
      thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`Failed to submit user input.`,
    );
  };
  return (
    <div className="flex flex-col gap-1 ps-9 pe-2.5 pb-2">
      <div role="group" aria-label={question} className="flex flex-wrap gap-1.5">
        {choice.options.map(({ label, description }) => (
          <SharedTooltipTrigger
            key={label}
            render={<span className="flex" />}
            label={description}
            side="bottom"
          >
            <Button
              size="xs"
              variant={answer === label ? "secondary" : "outline"}
              aria-description={description}
              disabled={!allowed || answer !== null}
              onClick={() => void send(label)}
            >
              {label}
            </Button>
          </SharedTooltipTrigger>
        ))}
      </div>
      {error === null ? null : (
        <p role="alert" className="text-destructive-foreground text-xs">
          {error}
        </p>
      )}
    </div>
  );
}
