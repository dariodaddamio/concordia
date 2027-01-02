import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@concordia/client-runtime/state/runtime";
import { thrownErrorMessage } from "@concordia/client-runtime/errors";
import type {
  DecisionCommandRef,
  DecisionCommandRefusal,
  DecisionCommandRunResult,
  EnvironmentId,
} from "@concordia/contracts";
import { decisionCommandVersion, parseDecisionCommand } from "@concordia/shared/decisionCommand";
import { msg, T, useGT, useMessages } from "gt-react";
import { PlayIcon, SquareIcon } from "lucide-react";
import { useState } from "react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import type { MessageResolver } from "~/i18n/messages";
import { randomUUID } from "~/lib/utils";
import { filesystemEnvironment } from "~/state/filesystem";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";

const ANSWER_OUTPUT_LIMIT = 4_000;

const escapeCharacter = (character: string) =>
  `\\u{${character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}}`;

function showInvisibleCharacters(text: string) {
  return text.replace(/[\p{Cc}\p{Cf}\p{Z}\p{Default_Ignorable_Code_Point}]/gu, (character) =>
    character === " " || character === "\n" ? character : escapeCharacter(character),
  );
}

/** Program output is full of tabs, and Windows ends its lines with a carriage return. */
function showProgramOutput(text: string) {
  return text
    .replaceAll("\r\n", "\n")
    .replace(/[\p{Cc}\p{Cf}\p{Z}\p{Default_Ignorable_Code_Point}]/gu, (character) =>
      character === " " || character === "\n" || character === "\t"
        ? character
        : escapeCharacter(character),
    );
}

function refusalText({ reason, detail = "" }: DecisionCommandRefusal, m: MessageResolver): string {
  const part = showInvisibleCharacters(detail);
  switch (reason) {
    case "shellSyntax":
      return m(
        msg`It uses “${{ part }}”, which only a shell understands. Pipes, redirects, chained commands, variables and unquoted wildcards do not run here.`,
      );
    case "quote":
      return m(msg("A quotation mark is not closed."));
    case "hiddenCharacter":
      return m(msg("It contains a hidden character or a line break."));
    case "program":
      return m(msg("Only rg, git log, git show and git diff run here."));
    case "flag":
      return m(msg`The option “${{ part }}” is not on the list of safe options.`);
    case "flagValue":
      return m(msg`The option “${{ part }}” has a missing or wrong value.`);
    case "pattern":
      return m(msg("It does not say what to search for."));
    case "twoCommits":
      return m(msg("git diff runs here only between two commits."));
    case "revision":
      return m(msg`${{ part }} is not a commit in this repository. Paths go after --.`);
    case "notInCommit":
      return m(msg`${{ part }} is not in that commit.`);
    case "path":
      return m(msg`${{ part }} is not a file or folder inside this chat's folder.`);
    case "secret":
      return m(msg`${{ part }} can hold passwords or keys.`);
    case "closed":
      return m(msg("This question is no longer open."));
    case "folder":
      return m(msg("This chat's folder was not found."));
    case "repository":
      return m(
        msg(
          "This chat's folder has no Git repository of its own, or the repository uses files from elsewhere.",
        ),
      );
    case "programMissing":
      return m(
        msg`${{ part }} was not found on this machine. A copy inside the project does not count.`,
      );
    case "programUnsafe":
      return m(
        msg`An agent may be able to change ${{ part }} on this machine. Install it for all users and do not start Concordia as administrator, or copy the command and run it in a terminal.`,
      );
    case "changed":
      return m(msg("The agent changed this command. Read it again before you run it."));
    case "tooLarge":
      return m(
        msg(
          "There is too much to read here. Name a smaller folder, or copy the command and run it in a terminal.",
        ),
      );
    case "busy":
      return m(msg("Another command is still running. Try again when it is done."));
  }
}

type RunState =
  | { readonly status: "ready" }
  | { readonly status: "running"; readonly runId: string; readonly stopping: boolean }
  | { readonly status: "error"; readonly message: string }
  | { readonly status: "settled"; readonly result: DecisionCommandRunResult };

function resultText(
  result: Extract<DecisionCommandRunResult, { _tag: "ran" }>,
  m: MessageResolver,
): string {
  switch (result.outcome) {
    case "done":
      return m(msg("Done. This is the output now."));
    case "noOutput":
      return m(msg("Done. It printed nothing."));
    case "partial":
      return result.limit === "time"
        ? m(msg("Cut off after 10 seconds. This is what it printed until then."))
        : m(msg("Cut off at 200 KB. The rest is not shown."));
    case "failed":
      return result.exitCode === null
        ? m(msg("Failed"))
        : result.output === ""
          ? m(
              msg`Failed with exit code ${{ code: String(result.exitCode) }}. Copy the command and run it in a terminal to see why.`,
            )
          : m(msg`Failed with exit code ${{ code: String(result.exitCode) }}`);
    case "stopped":
      return result.output === ""
        ? m(msg("Stopped before it printed anything."))
        : m(msg("Stopped. This is what it printed until then."));
  }
}

function answerText(command: string, output: string, m: MessageResolver) {
  const cut = output.length > ANSWER_OUTPUT_LIMIT;
  const kept = cut ? output.slice(0, ANSWER_OUTPUT_LIMIT) : output;
  // A longer fence than any in the output, so the output cannot end it.
  const longest = Math.max(2, ...Array.from(kept.matchAll(/`+/g), ([run]) => run.length));
  const fence = "`".repeat(longest + 1);
  const note = cut ? `\n${m(msg("(shortened)"))}` : "";
  return `${fence}\n$ ${command}\n${kept.trimEnd()}\n${fence}${note}\n`;
}

function Output({ children }: { readonly children: string }) {
  return (
    <pre
      dir="ltr"
      tabIndex={0}
      className="max-h-72 overflow-auto rounded-md bg-muted/40 p-2 text-xs whitespace-pre-wrap outline-none wrap-anywhere focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      {children}
    </pre>
  );
}

/** A command an agent recorded on a question, which the person can run again to check it. */
export function DecisionCommand({
  environmentId,
  commandRef,
  command,
  recordedOutput,
  onAddToAnswer,
}: {
  readonly environmentId: EnvironmentId;
  readonly commandRef: DecisionCommandRef | null;
  readonly command: string;
  readonly recordedOutput: string;
  readonly onAddToAnswer: ((text: string) => boolean) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const visibleCommand = showInvisibleCharacters(command);
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: {
      target: "command",
      unavailableMessage: msg("Clipboard API is unavailable while copying command."),
      failureMessage: msg("Failed to copy command to the clipboard."),
    },
  });
  const [state, setState] = useState<RunState>({ status: "ready" });
  const [added, setAdded] = useState(false);
  const runCommand = useAtomCommand(filesystemEnvironment.runDecisionCommand, {
    reportFailure: false,
  });
  const stopCommand = useAtomCommand(filesystemEnvironment.stopDecisionCommand, {
    reportFailure: false,
  });
  const canRun = useAtomValue(
    filesystemEnvironment.runDecisionCommand.permissionAtom(environmentId),
  );
  // The server checks again and decides; this only says so before a click.
  const parsed = parseDecisionCommand(command);
  const refusal = !parsed.ok
    ? parsed.refusal
    : state.status === "settled" && state.result._tag === "refused"
      ? state.result
      : null;
  const notAllowed = refusal
    ? refusalText(refusal, m)
    : canRun
      ? null
      : gt`This connection may not run commands on this machine.`;
  // The other refusals of the server pass on their own, so the button stays.
  const blocked = !parsed.ok || !canRun || refusal?.reason === "programUnsafe";
  const running = state.status === "running";

  const run = async () => {
    if (commandRef === null) return;
    setAdded(false);
    const runId = randomUUID();
    setState({ status: "running", runId, stopping: false });
    const result = await runCommand({
      environmentId,
      input: { ...commandRef, version: decisionCommandVersion(command), runId },
    });
    if (result._tag === "Success") {
      setState({ status: "settled", result: result.value });
    } else if (isAtomCommandInterrupted(result)) {
      setState({ status: "ready" });
    } else {
      setState({
        status: "error",
        message:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ??
          gt`The command could not be run.`,
      });
    }
  };
  const stop = async () => {
    if (state.status !== "running") return;
    setState({ ...state, stopping: true });
    await stopCommand({ environmentId, input: { runId: state.runId } });
  };

  const ran = state.status === "settled" && state.result._tag === "ran" ? state.result : null;
  const output = ran === null ? "" : showProgramOutput(ran.output);
  return (
    <div className="space-y-2" data-decision-command={running ? "running" : state.status}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <pre className="min-w-0 flex-1 basis-48 text-xs whitespace-pre-wrap wrap-anywhere sm:py-1.5">
          <code dir="ltr">{visibleCommand}</code>
        </pre>
        <div className="flex shrink-0 gap-2">
          {commandRef === null ? null : running ? (
            <Button
              size="sm"
              variant="outline"
              className="min-h-11 sm:min-h-0"
              disabled={state.stopping}
              onClick={() => void stop()}
            >
              <SquareIcon aria-hidden />
              <span className="[text-box:trim-both_cap_alphabetic]">
                {gt({ context: "verb, ends a running command" })`Stop`}
              </span>
            </Button>
          ) : (
            <Button
              size="sm"
              variant="outline"
              className="min-h-11 sm:min-h-0"
              disabled={blocked}
              onClick={() => void run()}
            >
              <PlayIcon aria-hidden />
              <span className="[text-box:trim-both_cap_alphabetic]">
                {ran === null ? gt({ context: "verb, runs a command" })`Run` : gt`Run again`}
              </span>
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            className="min-h-11 sm:min-h-0"
            onClick={() => copyToClipboard(visibleCommand, undefined)}
          >
            <span className="[text-box:trim-both_cap_alphabetic]">
              {isCopied ? <T>Copied</T> : <T>Copy command</T>}
            </span>
          </Button>
        </div>
      </div>
      <div role="status" className="space-y-1.5 empty:hidden">
        {commandRef !== null && notAllowed !== null && !running ? (
          <p className="text-xs text-muted-foreground">
            <span className="font-medium text-foreground">{gt`Cannot run here.`}</span> {notAllowed}
          </p>
        ) : null}
        {running ? (
          <p className="flex min-h-4 items-center gap-1.5 text-xs font-medium">
            <Spinner size="xs" aria-hidden />
            <span className="[text-box:trim-both_cap_alphabetic]">
              {state.stopping ? gt`Stopping…` : gt`Running…`}
            </span>
          </p>
        ) : null}
        {state.status === "error" ? (
          <p className="text-xs text-error-foreground">{state.message}</p>
        ) : null}
        {ran === null ? null : (
          <p
            className={
              ran.outcome === "failed"
                ? "text-xs font-medium text-error-foreground"
                : "text-xs font-medium"
            }
          >
            {resultText(ran, m)}
          </p>
        )}
      </div>
      {output === "" ? null : <Output>{output}</Output>}
      {ran === null ? null : (
        <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
          <p className="min-w-0 flex-1 basis-48 text-xs text-muted-foreground">
            {gt`Only you see this. Files that can hold passwords or keys are left out.`}
          </p>
          {onAddToAnswer && output !== "" ? (
            <Button
              size="sm"
              variant="outline"
              className="min-h-11 sm:min-h-0"
              disabled={added}
              onClick={() => {
                if (onAddToAnswer(answerText(command, output, m))) setAdded(true);
              }}
            >
              {added ? gt`Added to your answer` : gt`Add to my answer`}
            </Button>
          ) : null}
        </div>
      )}
      <p className="text-xs font-medium">
        <T>Recorded output</T>
      </p>
      {recordedOutput.trim() === "" ? (
        <p className="text-xs text-muted-foreground">{gt`The agent recorded no output.`}</p>
      ) : (
        <pre className="rounded-md bg-muted/40 p-2 text-xs whitespace-pre-wrap wrap-anywhere">
          {showInvisibleCharacters(recordedOutput)}
        </pre>
      )}
    </div>
  );
}
