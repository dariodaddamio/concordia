import type { ProviderHook } from "@concordia/contracts";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { createElement } from "react";

import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { hookMoment, needsTrust, readableCommand } from "./rules.logic";

function HookBadge({ hook }: { readonly hook: ProviderHook }) {
  const gt = useGT();
  if (hook.trust === "new")
    return <Badge variant="warning">{gt({ context: "a hook nobody accepted yet" })`New`}</Badge>;
  if (hook.trust === "changed")
    return (
      <Badge variant="warning">{gt({
        context: "a hook edited since it was accepted",
      })`Changed`}</Badge>
    );
  if (!hook.enabled)
    return <Badge variant="secondary">{gt({ context: "a hook that does not run" })`Off`}</Badge>;
  if (hook.trust === "trusted")
    return <Badge variant="success">{gt({ context: "a hook a person accepted" })`Trusted`}</Badge>;
  return null;
}

/** Lets a long list of tools break between names, not inside one, and copies as it is. */
function ToolFilter({ matcher }: { readonly matcher: string }) {
  const parts = matcher.split(/(?<=\|)/).flatMap((name) => [name, createElement("wbr")]);
  return createElement("dd", { dir: "ltr", className: "font-mono select-text" }, ...parts);
}

function TimeLimit({ count }: { readonly count: number }) {
  const gt = useGT();
  return gt`Time limit: ${plural({ count }, { one: part`${{ count }} second`, other: part`${{ count }} seconds` })}`;
}

function ContextLimit({ count }: { readonly count: number }) {
  const gt = useGT();
  return count === 0
    ? gt`All of its output can go into the chat.`
    : gt`Output for the chat is shortened above ${plural({ count }, { one: part`${{ count }} token`, other: part`${{ count }} tokens` })}.`;
}

/** Every hook in full: when it runs, the exact command, its limits and its file. */
export function HookList({
  hooks,
  showFile,
  trustOne,
}: {
  readonly hooks: ReadonlyArray<ProviderHook>;
  readonly showFile: boolean;
  /** Offers each hook that waits for trust a button of its own. */
  readonly trustOne?: {
    readonly label: string;
    readonly disabled: boolean;
    readonly onTrust: (hook: ProviderHook) => void;
  };
}) {
  const gt = useGT();
  const m = useMessages();
  return (
    <ul className="divide-y divide-border/60 overflow-hidden rounded-lg border border-border/60 bg-card">
      {hooks.map((hook) => (
        <li key={hook.id} className="space-y-2 px-3 py-3">
          <div className="flex items-start justify-between gap-3">
            <p className="text-sm font-medium text-foreground">{hookMoment(hook.event, m)}</p>
            <HookBadge hook={hook} />
          </div>
          <code
            dir="ltr"
            className="block rounded-md bg-muted/60 px-2 py-1.5 font-mono text-xs whitespace-pre-wrap text-foreground select-text [overflow-wrap:anywhere]"
          >
            {readableCommand(hook.command)}
          </code>
          {hook.async ? (
            <p className="text-xs font-medium text-warning-foreground">
              <T>Runs in the background, so it cannot block anything.</T>
            </p>
          ) : null}
          {hook.undisclosed === null ? null : (
            <div className="space-y-1 text-xs font-medium text-warning-foreground">
              <p>
                {hook.undisclosed === "input"
                  ? gt`The provider does not show the input that this hook gives the tool.`
                  : gt`The provider does not show the prompt that this hook runs.`}
              </p>
              {needsTrust(hook) ? (
                <p>
                  <T>
                    So it cannot be trusted here. Read it in the file, then use /hooks in a
                    terminal.
                  </T>
                </p>
              ) : null}
            </div>
          )}
          <dl className="space-y-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere] [&_dd]:inline [&_dt]:inline">
            {hook.matcher !== null && !["", "*", ".*"].includes(hook.matcher) ? (
              <div>
                <dt>{gt({ context: "a hook runs only for these tools" })`Only for:`}</dt>{" "}
                <ToolFilter matcher={readableCommand(hook.matcher)} />
              </div>
            ) : null}
            {showFile ? (
              <div>
                <dt>{gt({ context: "the file a hook is written in" })`File:`}</dt>{" "}
                <dd dir="ltr" className="font-mono select-text">
                  {readableCommand(hook.file)}
                </dd>
              </div>
            ) : null}
            {hook.timeoutSeconds === null ? null : (
              <div>
                <TimeLimit count={hook.timeoutSeconds} />
              </div>
            )}
            {hook.statusMessage === null ? null : (
              <div>
                <dt>{gt({ context: "text shown while a hook runs" })`Shows while it runs:`}</dt>{" "}
                <dd dir="ltr" className="select-text">
                  {readableCommand(hook.statusMessage)}
                </dd>
              </div>
            )}
            {hook.contextLimitTokens === null ? null : (
              <div>
                <ContextLimit count={hook.contextLimitTokens} />
              </div>
            )}
          </dl>
          {trustOne && needsTrust(hook) && hook.undisclosed === null ? (
            <Button
              variant="outline"
              size="xs"
              disabled={trustOne.disabled}
              onClick={() => trustOne.onTrust(hook)}
            >
              {trustOne.label}
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
