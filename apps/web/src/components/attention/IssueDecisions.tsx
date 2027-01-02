import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  beginIssueCommentPost,
  editIssueCommentDraft,
  finishIssueCommentPost,
  issueCommentDraftAtom,
} from "@concordia/client-runtime/state/issues";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@concordia/client-runtime/state/runtime";
import { AuthSourceControlWriteScope } from "@concordia/contracts";
import { T, useGT, Var } from "gt-react";
import { CircleDotIcon, ExternalLinkIcon } from "lucide-react";
import { useContext, useId, useState } from "react";

import { useRelativeTimeState } from "../../hooks/useRelativeTimeState";
import { CAP_CENTERED } from "../../lib/capCentered";
import { cn } from "../../lib/utils";
import { useEnvironment } from "../../state/environments";
import {
  refreshIssueDecisions,
  type WaitingIssue,
  type WaitingIssues,
} from "../../state/issueDecisions";
import { issueEnvironment, refreshIssueLists } from "../../state/issues";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { readableFailure } from "../pullRequest/pullRequestDetail.logic";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";

/** Issues that wait for a decision. Strangers write them, so their words show as plain text. */
export function IssueDecisions({
  decisions,
  problems,
  showMachine,
}: WaitingIssues & { readonly showMachine: boolean }) {
  const gt = useGT();
  const headingId = useId();
  if (decisions.length === 0 && problems.length === 0) return null;
  return (
    <section aria-labelledby={headingId} className="border-t border-border/60 p-1 first:border-t-0">
      <h3 id={headingId} className="flex min-h-8 items-center px-2.5 text-muted-foreground text-xs">
        <T>Issues that need a decision</T>
      </h3>
      <ul className="flex flex-col gap-0.5">
        {decisions.map((issue) => (
          <IssueRow key={`${issue.url} ${issue.since}`} issue={issue} showMachine={showMachine} />
        ))}
      </ul>
      {problems.map((problem) => (
        <p
          key={`${problem.environmentId} ${problem.projectId} ${problem.message}`}
          className="px-2.5 py-1.5 text-muted-foreground text-xs wrap-anywhere"
        >
          {problem.unsupported
            ? gt`${{ project: problem.projectTitle }}: this works with GitHub only for now, not with ${{ host: problem.message }}.`
            : gt`${{ project: problem.projectTitle }} could not be read: ${{ reason: problem.message }}`}
        </p>
      ))}
    </section>
  );
}

function IssueRow({
  issue,
  showMachine,
}: {
  readonly issue: WaitingIssue;
  readonly showMachine: boolean;
}) {
  const gt = useGT();
  const bodyId = useId();
  const [open, setOpen] = useState(false);
  const machine = useEnvironment(issue.environmentId);
  const waited = useRelativeTimeState(issue.since);
  const expanded = open || issue.answered;
  return (
    <li
      data-issue-decision={issue.key}
      className="rounded-md transition-[opacity,background-color] duration-150 ease-out starting:opacity-0 hover:bg-accent motion-reduce:transition-none"
    >
      <button
        type="button"
        data-attention-open
        aria-expanded={expanded}
        aria-controls={bodyId}
        onClick={() => setOpen(!open)}
        className="flex w-full cursor-pointer items-start gap-2.5 rounded-md px-2.5 py-2 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <CircleDotIcon
          role="img"
          aria-label={gt({ context: "an issue on GitHub" })`Issue`}
          className="mt-0.5 size-4 shrink-0 text-info"
        />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span dir="auto" className={cn("text-foreground text-sm wrap-anywhere", CAP_CENTERED)}>
            {issue.title}
          </span>
          <span className="flex min-w-0 gap-1 text-muted-foreground text-xs">
            <span className="shrink-0">{issue.displayKey}</span>
            <span dir="auto" className="truncate">
              {`· ${issue.projectTitle}`}
              {issue.author === null ? null : ` · @${issue.author}`}
            </span>
            {showMachine && machine ? (
              <span className="max-w-1/3 shrink-0 truncate">{`· ${machine.label}`}</span>
            ) : null}
            {waited.status !== "relative" ? null : (
              <span className="shrink-0 tabular-nums">
                {"· "}
                <span className="sr-only">{gt`waiting for`} </span>
                {waited.value}
              </span>
            )}
          </span>
          {issue.opening === "" ? null : (
            <span
              dir="auto"
              className={cn(
                "text-muted-foreground text-xs wrap-anywhere",
                expanded ? "whitespace-pre-line" : "line-clamp-2",
              )}
            >
              {issue.opening}
            </span>
          )}
        </span>
      </button>
      <div id={bodyId} hidden={!expanded}>
        {expanded ? <IssueAnswer issue={issue} /> : null}
      </div>
    </li>
  );
}

function IssueAnswer({ issue }: { readonly issue: WaitingIssue }) {
  const gt = useGT();
  const registry = useContext(RegistryContext);
  const { environmentId, projectId, tracker, host, scope, key, label } = issue;
  const target = { projectId, tracker, host, scope, key, label };
  const draftAtom = issueCommentDraftAtom(environmentId, issue.url);
  const { body, posting } = useAtomValue(draftAtom);
  const machine = useEnvironment(environmentId);
  const allowed = useEnvironmentScope(environmentId, AuthSourceControlWriteScope);
  const answer = useAtomCommand(issueEnvironment.answerDecision, { reportFailure: false });
  const finish = useAtomCommand(issueEnvironment.finishDecision, { reportFailure: false });
  const close = useAtomCommand(issueEnvironment.closeDecision, { reportFailure: false });
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = writing || posting;
  const blocked = !allowed || machine?.connection.phase !== "connected";

  const settle = async <A,>(run: () => Promise<AtomCommandResult<A, unknown>>) => {
    setWriting(true);
    setError(null);
    const result = await run();
    setWriting(false);
    refreshIssueDecisions();
    refreshIssueLists(environmentId);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      setError(readableFailure(squashAtomCommandFailure(result), gt`GitHub refused it.`));
    }
    return result;
  };

  const send = async () => {
    const pending = beginIssueCommentPost(registry, draftAtom);
    if (pending === null) return;
    const result = await settle(() =>
      answer({ environmentId, input: { ...target, body: pending.body } }),
    );
    finishIssueCommentPost(registry, draftAtom, pending, result._tag === "Success");
  };

  const closeButton = (
    <Button
      size="xs"
      variant="outline"
      disabled={blocked || busy}
      onClick={() => void settle(() => close({ environmentId, input: target }))}
    >
      <T>Close issue</T>
    </Button>
  );

  return (
    <div className="flex flex-col gap-2 ps-9 pe-2.5 pb-2.5 text-xs">
      <a
        href={issue.url}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1 self-start text-foreground underline underline-offset-2"
      >
        <T>Read it all on GitHub</T>
        <ExternalLinkIcon aria-hidden className="size-3" />
      </a>
      {issue.answered ? (
        <>
          <p role="status" className="text-foreground">
            <T>
              Your answer is on GitHub, but the label{" "}
              <strong className="font-medium">
                <Var>{label}</Var>
              </strong>{" "}
              could not be taken off. Trying again writes no second comment.
            </T>
          </p>
          <div className="flex flex-wrap gap-1.5">
            <Button
              size="xs"
              disabled={blocked || busy}
              onClick={() => void settle(() => finish({ environmentId, input: target }))}
            >
              <T>Try to remove the label again</T>
            </Button>
            {closeButton}
          </div>
        </>
      ) : (
        <>
          <Textarea
            size="sm"
            rows={2}
            dir="auto"
            aria-label={gt`Your answer to ${{ issue: issue.displayKey }}`}
            placeholder={gt`Your answer`}
            value={body}
            disabled={blocked || busy}
            onChange={(event) =>
              editIssueCommentDraft(registry, draftAtom, { body: event.target.value })
            }
          />
          <p className="text-muted-foreground">
            <T>
              Writes your answer as a comment on the issue and removes the label{" "}
              <strong className="font-medium">
                <Var>{label}</Var>
              </strong>
              . Closing the issue writes no comment.
            </T>
          </p>
          <div className="flex flex-wrap gap-1.5">
            <Button
              size="xs"
              disabled={blocked || busy || body.trim() === ""}
              onClick={() => void send()}
            >
              <T>Comment and remove label</T>
            </Button>
            {closeButton}
          </div>
        </>
      )}
      {blocked ? (
        <p className="text-muted-foreground">
          <T>You cannot write to GitHub through this connection right now.</T>
        </p>
      ) : null}
      {error === null ? null : (
        <p role="alert" className="text-destructive-foreground wrap-anywhere">
          {error}
        </p>
      )}
    </div>
  );
}
