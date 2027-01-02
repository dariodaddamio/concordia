import {
  isPlainStepCommand,
  type OrchestrationV2UserStep,
  stepAddress,
} from "@concordia/contracts";
import { T, useGT } from "gt-react";
import { CheckIcon, CopyIcon, ExternalLinkIcon } from "lucide-react";
import { useState } from "react";

import { namedClipboardTarget, useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { ApprovalText } from "./ApprovalText";

const COMMAND_TARGET = namedClipboardTarget("command");

/** What finishes a step. Its answer to the agent stays the English option. */
export function useStepAnswer() {
  const gt = useGT();
  return (step: Pick<OrchestrationV2UserStep, "kind">) =>
    step.kind === "do"
      ? gt({ context: "button, the user did the step" })`Done`
      : gt({ context: "button, what the user looked at is fine" })`Accept`;
}

/** What the user copies or opens for a step. Concordia runs none of it. */
export function StepDetails({
  step: { command, url },
  className,
}: {
  readonly step: Pick<OrchestrationV2UserStep, "command" | "url">;
  readonly className?: string;
}) {
  if (command === undefined && url === undefined) return null;
  // The address as the browser opens it. An older server lets through one that reads as another.
  const address = url === undefined ? undefined : stepAddress(url);
  return (
    <div className={cn("flex min-w-0 flex-col items-start gap-2", className)}>
      {command === undefined ? null : <CommandToCopy command={command} />}
      {url === undefined ? null : address === undefined ? (
        <ApprovalText text={url} />
      ) : (
        <a
          href={address}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-6 max-w-full min-w-0 items-center gap-1.5 text-foreground text-sm underline underline-offset-2 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset max-sm:min-h-11"
        >
          <span
            className="min-w-0 wrap-anywhere [text-box:trim-both_cap_alphabetic] supports-[text-box:trim-both_cap_alphabetic]:py-1.25"
            dir="ltr"
          >
            {address.replace(/^https?:\/\//u, "")}
          </span>
          <ExternalLinkIcon aria-hidden className="size-3.5 shrink-0" />
        </a>
      )}
    </div>
  );
}

function CommandToCopy({ command }: { readonly command: string }) {
  const gt = useGT();
  const [failed, setFailed] = useState(false);
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: COMMAND_TARGET,
    onCopy: () => setFailed(false),
    onError: () => setFailed(true),
  });
  return (
    <div className="w-full min-w-0">
      <div className="flex min-w-0 items-start gap-2 rounded-lg border border-border bg-background py-1.5 ps-3 pe-1.5">
        <div className="min-w-0 flex-1 py-0.5" dir="ltr">
          <ApprovalText text={command} label={gt`Command to copy`} />
        </div>
        {/* Copy gives exactly what is shown, which names characters nobody would see. */}
        {!isPlainStepCommand(command) ? null : (
          <Button
            size="sm-touch"
            variant="outline"
            aria-label={isCopied ? gt`Copied` : gt`Copy command`}
            onClick={() => copyToClipboard(command)}
          >
            {isCopied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
            {/* Both words keep their room, so the button stays as wide. */}
            <span className="grid *:[text-box:trim-both_cap_alphabetic]">
              <span className={cn("col-start-1 row-start-1", isCopied && "invisible")}>
                <T>Copy</T>
              </span>
              <span className={cn("col-start-1 row-start-1", !isCopied && "invisible")}>
                <T>Copied</T>
              </span>
            </span>
          </Button>
        )}
      </div>
      {failed ? (
        <p role="alert" className="mt-1 text-destructive-foreground text-xs">
          <T>The command could not be copied. Select it and copy it yourself.</T>
        </p>
      ) : null}
    </div>
  );
}
