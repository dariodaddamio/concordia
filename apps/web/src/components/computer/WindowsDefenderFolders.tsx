import type {
  DefenderFolders,
  DefenderFoldersChange,
  DefenderFoldersChangeResult,
  EnvironmentId,
} from "@concordia/contracts";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { T, Var } from "gt-react";
import { TriangleAlertIcon } from "lucide-react";
import { useState } from "react";

import { useIsClientHostEnvironment } from "../../state/clientHostEnvironment";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";

type Change = DefenderFoldersChange["change"];

export function WindowsDefenderFolders({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const status = useAtomValue(
    serverEnvironment.defenderStatus({ environmentId, input: { includeDetails: true } }),
  );
  const query = useAtomValue(serverEnvironment.defenderFolders({ environmentId, input: {} }));
  const requestChange = useAtomCommand(serverEnvironment.changeDefenderFolders, {
    reportFailure: false,
  });
  // Windows shows its prompt on the screen of the computer that runs the server.
  const onThisComputer = useIsClientHostEnvironment(environmentId);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [working, setWorking] = useState<Change | null>(null);
  const [changed, setChanged] = useState<DefenderFolders | null>(null);
  const [result, setResult] = useState<Omit<DefenderFoldersChangeResult, "folders"> | null>(null);
  const folders = changed ?? AsyncResult.getOrElse(query, () => null);

  if (folders === null) {
    return query.waiting || AsyncResult.isInitial(query) ? null : (
      <p>
        <T>Concordia could not read which folders are left out of the scans.</T>
      </p>
    );
  }
  const offered = AsyncResult.getOrElse(status, () => "unknown") === "active";
  if (!offered && folders.leftOut.length === 0) return null;

  const change = async (kind: Change, paths: ReadonlyArray<string>) => {
    setWorking(kind);
    setResult(null);
    const answer = await requestChange({ environmentId, input: { change: kind, paths } });
    setWorking(null);
    if (answer._tag !== "Success") {
      setResult({ outcome: "failed", alreadyLeftOut: [] });
      return;
    }
    setResult(answer.value);
    if (answer.value.folders !== null) setChanged(answer.value.folders);
    if (kind === "leaveOut" && answer.value.outcome === "done") setPicked(new Set());
  };
  const paths = folders.choices.flatMap(({ path, problem }) =>
    problem === null && picked.has(path) ? [path] : [],
  );

  return (
    <section className="flex w-full flex-col items-start gap-2 pt-2">
      <h4 className="font-medium text-foreground">
        <T>Leave folders out of the scans</T>
      </h4>
      <p className="flex max-w-prose gap-2 text-pretty text-warning-foreground">
        <span className="flex h-lh shrink-0 items-center">
          <TriangleAlertIcon aria-hidden className="size-3.5" />
        </span>
        <T>
          Defender does not check what is in these folders. A harmful package that an agent installs
          there goes unnoticed. This includes subfolders, except those behind links.
        </T>
      </p>
      {onThisComputer ? null : (
        <p className="max-w-prose text-pretty">
          <T>
            Windows asks for permission on the computer that runs Concordia. Open Concordia on that
            computer to change this.
          </T>
        </p>
      )}
      {folders.leftOut.length > 0 ? (
        <>
          <p className="text-foreground">
            <T>Left out through Concordia now</T>
          </p>
          <ul className="flex w-full flex-col gap-1">
            {folders.leftOut.map(({ path, confirmed }) => (
              <li key={path}>
                <FolderPath path={path} />
                {confirmed ? null : (
                  <span className="text-xs text-warning-foreground">
                    <T>Windows has not confirmed this one.</T>
                  </span>
                )}
              </li>
            ))}
          </ul>
          {onThisComputer ? (
            <Button
              size="sm"
              variant="outline"
              disabled={working !== null}
              onClick={() =>
                void change(
                  "scanAgain",
                  folders.leftOut.map(({ path }) => path),
                )
              }
            >
              <T>Scan these folders again</T>
            </Button>
          ) : null}
        </>
      ) : null}
      {offered && onThisComputer && folders.choices.length > 0 ? (
        <>
          <ul className="flex w-full flex-col gap-2">
            {folders.choices.map((choice) => (
              <li key={choice.path}>
                <label className="flex items-start gap-2">
                  <span className="flex h-lh shrink-0 items-center">
                    <Checkbox
                      checked={choice.problem === null && picked.has(choice.path)}
                      disabled={choice.problem !== null || working !== null}
                      onCheckedChange={(checked) => {
                        const next = new Set(picked);
                        if (checked) next.add(choice.path);
                        else next.delete(choice.path);
                        setPicked(next);
                      }}
                    />
                  </span>
                  <span className="flex min-w-0 flex-col">
                    <span className="text-foreground">
                      {choice.kind === "project" ? (
                        choice.title
                      ) : choice.kind === "worktrees" ? (
                        <T>The agents' copies of your projects</T>
                      ) : (
                        <T>Concordia's logs</T>
                      )}
                    </span>
                    <FolderPath path={choice.path} />
                    {choice.problem === "protected" ? (
                      <span className="text-xs">
                        <T>Cannot be left out: it holds Windows, programs or personal files.</T>
                      </span>
                    ) : choice.problem === "path" ? (
                      <span className="text-xs">
                        <T>Cannot be left out: Defender would not read this path as one folder.</T>
                      </span>
                    ) : null}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <Button
            size="sm"
            variant="outline"
            disabled={paths.length === 0 || working !== null}
            onClick={() => void change("leaveOut", paths)}
          >
            <T>Leave the ticked folders out</T>
          </Button>
        </>
      ) : null}
      <div role="status" className="min-h-lh max-w-prose text-pretty">
        {working !== null ? (
          <T>
            Windows asks for your permission. The question can be behind this window or in the
            taskbar.
          </T>
        ) : (
          <Outcome result={result} />
        )}
      </div>
    </section>
  );
}

function Outcome({
  result,
}: {
  readonly result: Omit<DefenderFoldersChangeResult, "folders"> | null;
}) {
  switch (result?.outcome) {
    case "done":
      return result.alreadyLeftOut.length === 0 ? (
        <T>Windows confirmed the change.</T>
      ) : (
        <T>
          Windows confirmed the change. These folders were left out before, so Concordia does not
          count them as its own and will not take them back:{" "}
          <Var>{result.alreadyLeftOut.join(", ")}</Var>
        </T>
      );
    case "incomplete":
      return <T>Defender did not take every change. The lists show what Windows confirmed.</T>;
    case "refused":
      return <T>Nothing changed: a folder did not pass the check, or Defender's state changed.</T>;
    case "tooMany":
      return <T>Nothing changed: these are too many folders. Choose fewer.</T>;
    case "failed":
      return (
        <T>Windows did not confirm the change. Open this page again to see what is left out.</T>
      );
    // After a no in the prompt, the person is simply back at the choice.
    case "declined":
    case undefined:
      return null;
  }
}

function FolderPath({ path }: { readonly path: string }) {
  return <span className="font-mono text-xs break-all">{path}</span>;
}
