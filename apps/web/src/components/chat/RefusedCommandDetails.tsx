import type { ProviderApprovalRefusedCommand } from "@concordia/contracts";
import { T, useGT } from "gt-react";

import { ApprovalText } from "./ApprovalText";

/** The exact command an agent asks to run once, its folder, and why. */
export function RefusedCommandDetails({
  refusedCommand: { command, folder, reason },
}: {
  refusedCommand: ProviderApprovalRefusedCommand;
}) {
  const gt = useGT();
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <ApprovalText
        text={command}
        label={gt({ context: "noun, shell command awaiting approval" })`Command`}
      />
      <dl className="grid min-w-0 grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs leading-5 text-muted-foreground">
        <dt>
          <T>Folder</T>
        </dt>
        <dd className="min-w-0">
          <ApprovalText text={folder} label={gt`Folder`} />
        </dd>
        <dt>
          <T>Reason</T>
        </dt>
        <dd dir="auto" className="min-w-0 text-foreground select-text wrap-anywhere">
          {reason}
        </dd>
      </dl>
    </div>
  );
}
