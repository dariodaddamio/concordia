import { useAtomValue } from "@effect/atom-react";
import {
  type EnvironmentId,
  T3CodeImportError,
  type T3CodeImportFailureReason,
  type T3CodeImportSummary,
} from "@concordia/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@concordia/client-runtime/state/runtime";
import type { T3CodeImportProgress } from "@concordia/client-runtime/state/t3-code-import";
import * as Schema from "effect/Schema";
import { msg, part, plural, T, useGT, useMessages } from "gt-react";
import { ArrowRightLeftIcon } from "lucide-react";
import { type ComponentType, type ReactNode, useEffect, useEffectEvent, useState } from "react";

import { getClientSettings, updateClientSettings } from "../../hooks/useSettings";
import { clientSettingsPatch } from "../../onboarding/t3CodeImport.logic";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { t3CodeImport } from "../../state/t3CodeImport";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsRow } from "../settings/settingsLayout";
import { Button } from "../ui/button";

type ImportState =
  | { readonly step: "idle" | "looking" | "none" }
  | { readonly step: "found" | "finished"; readonly summary: T3CodeImportSummary }
  | { readonly step: "running"; readonly progress: T3CodeImportProgress | null }
  | { readonly step: "failed"; readonly reason: T3CodeImportFailureReason };

const FAILURES: Record<T3CodeImportFailureReason, string> = {
  "not-found": msg("No T3 Code data was found on this computer."),
  "newer-version": msg(
    "This T3 Code is newer than Concordia can read. Update Concordia, then try again. Nothing was changed.",
  ),
  "older-version": msg(
    "This T3 Code data is from an older version. Open an up-to-date T3 Code once, then try again. Nothing was changed.",
  ),
  busy: msg(
    "T3 Code is writing too much right now. Wait a moment or close T3 Code, then try again. Nothing was changed.",
  ),
  unreadable: msg("The T3 Code data could not be read. Nothing was changed."),
  "disk-full": msg("There is not enough free disk space. Nothing was changed."),
  "already-running": msg("An import from T3 Code is already running."),
  failed: msg("The import from T3 Code did not work. Nothing was changed."),
};

const isT3CodeImportError = Schema.is(T3CodeImportError);

function useT3CodeImport(environmentId: EnvironmentId) {
  const [state, setState] = useState<ImportState>({ step: "idle" });
  const allowed = useAtomValue(t3CodeImport.run.permissionAtom(environmentId));
  // The desktop app's own settings belong to the app on this computer.
  const clientSettings = usePrimaryEnvironmentId() === environmentId;
  const preview = useAtomCommand(t3CodeImport.preview, { reportFailure: false });
  const run = useAtomCommand(t3CodeImport.run, { reportFailure: false });
  const fail = (error: unknown) =>
    setState({ step: "failed", reason: isT3CodeImportError(error) ? error.reason : "failed" });

  const look = async () => {
    setState({ step: "looking" });
    const result = await preview({ environmentId, input: { clientSettings } });
    if (result._tag === "Success") {
      setState(
        result.value.status === "none"
          ? { step: "none" }
          : { step: "found", summary: result.value.summary },
      );
    } else if (isAtomCommandInterrupted(result)) setState({ step: "idle" });
    else fail(squashAtomCommandFailure(result));
  };
  const bringOver = async () => {
    setState({ step: "running", progress: null });
    const result = await run({
      environmentId,
      input: {
        clientSettings,
        onProgress: (progress) => setState({ step: "running", progress }),
      },
    });
    if (result._tag === "Success" && result.value !== null) {
      const patch = clientSettingsPatch(result.value.clientSettings, getClientSettings());
      if (Object.keys(patch).length > 0) await updateClientSettings(patch);
      setState({ step: "finished", summary: result.value.summary });
    } else fail(result._tag === "Success" ? null : squashAtomCommandFailure(result));
  };
  return { state, allowed, look, bringOver };
}

const addsSomething = ({ added }: T3CodeImportSummary) =>
  Object.values(added).some((count) => count > 0);

function ProgressText({ progress }: { readonly progress: T3CodeImportProgress | null }) {
  const gt = useGT();
  if (progress === null || (progress.phase === "reading" && progress.total === 0)) {
    return gt`Reading T3 Code's data`;
  }
  const { phase, done, total } = progress;
  if (phase === "reading") {
    return gt`Reading T3 Code's data: ${{ percent: Math.round((done / total) * 100) }}%`;
  }
  if (phase === "preparing") return gt`Preparing the copy`;
  if (phase === "files") return gt`Copying file ${{ done }} of ${{ total }}`;
  return gt`Adding chats and their subagents: ${{ done }} of ${{ total }}`;
}

/** What needs a decision or a second run; empty for a plain import. */
function SummaryNotes({
  summary,
  finished,
}: {
  readonly summary: T3CodeImportSummary;
  readonly finished: boolean;
}) {
  const gt = useGT();
  const { workingChats, unavailableChats, missingFolders, signInAgain, alreadyHere } = summary;
  const notes = [
    !finished
      ? gt`Settings and shortcuts come too, where you have not set your own. T3 Code stays as it is.`
      : summary.added.chats > 0
        ? gt`Settled chats are at the bottom of the sidebar, archived ones in Settings.`
        : null,
    alreadyHere.chats > 0
      ? gt`${plural(
          { count: alreadyHere.chats },
          {
            one: part`${{ count: alreadyHere.chats }} chat is here already and stays as it is.`,
            other: part`${{ count: alreadyHere.chats }} chats are here already and stay as they are.`,
          },
        )}`
      : null,
    workingChats > 0
      ? gt`${plural(
          { count: workingChats },
          {
            one: part`${{ count: workingChats }} chat is still working in T3 Code or waits for your answer. Bring it over later from Settings, Projects.`,
            other: part`${{ count: workingChats }} chats are still working in T3 Code or wait for your answer. Bring them over later from Settings, Projects.`,
          },
        )}`
      : null,
    unavailableChats > 0
      ? gt`${plural(
          { count: unavailableChats },
          {
            one: part`${{ count: unavailableChats }} chat stays in T3 Code, because it was split off from a newer part of a chat that is here already.`,
            other: part`${{ count: unavailableChats }} chats stay in T3 Code, because they were split off from a newer part of a chat that is here already.`,
          },
        )}`
      : null,
    missingFolders > 0
      ? gt`${plural(
          { count: missingFolders },
          {
            one: part`The folder of ${{ count: missingFolders }} project is gone. You can read its chats, but not continue them.`,
            other: part`The folders of ${{ count: missingFolders }} projects are gone. You can read their chats, but not continue them.`,
          },
        )}`
      : null,
    signInAgain.length > 0
      ? gt`Keys and sign-ins stay in T3 Code. Add them again in Settings, Providers, and turn the account on if it is off: ${{
          accounts: signInAgain.join(", "),
        }}.`
      : null,
  ].filter((note) => note !== null);
  return notes.map((note) => (
    <span key={note} className="block">
      {note}
    </span>
  ));
}

function useImportText(state: ImportState): { title: string; body: ReactNode } {
  const gt = useGT();
  const m = useMessages();
  switch (state.step) {
    case "idle":
    case "looking":
      return {
        title: gt`Bring over your work from T3 Code`,
        body:
          state.step === "looking"
            ? gt`Looking for T3 Code on this computer`
            : gt`Copies projects, chats and settings that are missing here. T3 Code stays as it is.`,
      };
    case "none":
      return {
        title: gt`Bring over your work from T3 Code`,
        body: m(FAILURES["not-found"]),
      };
    case "running":
      return {
        title: gt`Bringing over your work from T3 Code`,
        body: <ProgressText progress={state.progress} />,
      };
    case "failed":
      return {
        title: gt`Bring over your work from T3 Code`,
        body: m(FAILURES[state.reason]),
      };
    case "found":
    case "finished": {
      const { summary } = state;
      const finished = state.step === "finished";
      const projects = gt`${plural(
        { count: summary.added.projects },
        {
          one: part`${{ count: summary.added.projects }} project`,
          other: part`${{ count: summary.added.projects }} projects`,
        },
      )}`;
      const chats = gt`${plural(
        { count: summary.added.chats },
        {
          one: part`${{ count: summary.added.chats }} chat`,
          other: part`${{ count: summary.added.chats }} chats`,
        },
      )}`;
      return {
        title: !addsSomething(summary)
          ? gt`Nothing new to bring over from T3 Code`
          : summary.added.projects + summary.added.chats === 0
            ? finished
              ? gt`Brought over from T3 Code: settings`
              : gt`Found in T3 Code: settings`
            : finished
              ? gt`Brought over from T3 Code: ${{ projects }}, ${{ chats }}`
              : gt`Found in T3 Code: ${{ projects }}, ${{ chats }}`,
        body: <SummaryNotes summary={summary} finished={finished || !addsSomething(summary)} />,
      };
    }
  }
}

/** First-run step. Stays away unless this computer has T3 Code data. */
export function WelcomeT3CodeImport({
  environmentId,
  Section,
  disabled,
  onRunningChange,
}: {
  readonly environmentId: EnvironmentId;
  /** Draws the page's band around the step, so an absent step leaves no empty band. */
  readonly Section: ComponentType<{ readonly children: ReactNode }>;
  readonly disabled: boolean;
  readonly onRunningChange: (running: boolean) => void;
}) {
  const { state, allowed, look, bringOver } = useT3CodeImport(environmentId);
  const [skipped, setSkipped] = useState(false);
  const text = useImportText(state);
  const lookOnce = useEffectEvent(() => void look());
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- asks the server once whether T3 Code data exists, which decides if the step shows
  useEffect(() => {
    if (allowed) lookOnce();
  }, [allowed]);
  if (!allowed || state.step === "idle" || state.step === "looking" || state.step === "none") {
    return null;
  }
  if (state.step === "found" && !addsSomething(state.summary)) return null;
  if (skipped) {
    return (
      <Section>
        <p className="text-sm leading-10 text-muted-foreground">
          <T>Skipped. You can still do this in Settings, Projects.</T>
        </p>
      </Section>
    );
  }
  const start = async () => {
    onRunningChange(true);
    await bringOver();
    onRunningChange(false);
  };
  return (
    <Section>
      <div className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-2 py-1">
        <span className="flex size-5 shrink-0 items-center justify-center text-muted-foreground">
          <ArrowRightLeftIcon className="size-4" aria-hidden />
        </span>
        <span className="min-w-0 flex-1 basis-64" role="status">
          <span className="block text-sm font-medium text-foreground">{text.title}</span>
          <span className="block text-xs text-muted-foreground">{text.body}</span>
        </span>
        {state.step === "finished" ? null : (
          <span className="flex items-center gap-3 max-sm:ps-8">
            <Button
              size="sm"
              variant="ghost-muted"
              disabled={state.step === "running"}
              onClick={() => setSkipped(true)}
            >
              <T>Skip</T>
            </Button>
            {state.step === "failed" ? (
              <Button size="sm" variant="outline" disabled={disabled} onClick={() => void look()}>
                <T>Try again</T>
              </Button>
            ) : (
              <Button
                size="sm"
                disabled={disabled || state.step === "running"}
                onClick={() => void start()}
              >
                <T>Bring over</T>
              </Button>
            )}
          </span>
        )}
      </div>
    </Section>
  );
}

/** The same import later on. It looks only when asked, because that copies T3 Code's database. */
export function T3CodeImportSettingsRow({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const { state, allowed, look, bringOver } = useT3CodeImport(environmentId);
  const text = useImportText(state);
  if (!allowed) return null;
  const canBringOver = state.step === "found" && addsSomething(state.summary);
  const busy = state.step === "looking" || state.step === "running";
  return (
    <SettingsRow
      id="t3-code-import"
      title={text.title}
      description={<span role="status">{text.body}</span>}
      control={
        <Button
          size="sm"
          variant={canBringOver ? "default" : "outline"}
          disabled={busy}
          onClick={() => void (canBringOver ? bringOver() : look())}
        >
          {canBringOver || state.step === "running" ? (
            <T>Bring over</T>
          ) : (
            <T context="verb, checks whether T3 Code data exists">Look for T3 Code</T>
          )}
        </Button>
      }
    />
  );
}
