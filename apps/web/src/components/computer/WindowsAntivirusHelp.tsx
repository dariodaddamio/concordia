import { AuthSettingsWriteScope, type EnvironmentId } from "@concordia/contracts";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { msg, T, useMessages } from "gt-react";
import { ChevronRightIcon, ExternalLinkIcon } from "lucide-react";
import { useState } from "react";

import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { WindowsDefenderFolders } from "./WindowsDefenderFolders";

const DEV_DRIVE_URL = "https://learn.microsoft.com/windows/dev-drive";

export function WindowsAntivirusHelp({
  environmentId,
  canLeaveFoldersOut,
  id,
}: {
  readonly environmentId: EnvironmentId | null;
  /** False for a server from before `windowsDefenderFolders`. */
  readonly canLeaveFoldersOut: boolean;
  readonly id?: string;
}) {
  const m = useMessages();
  const [open, setOpen] = useState(false);
  const canReadStatus = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  return (
    <Collapsible id={id} open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger className="group/antivirus inline-flex items-center gap-1 rounded-sm text-start text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
        <ChevronRightIcon
          aria-hidden
          className="size-3.5 shrink-0 group-data-panel-open/antivirus:rotate-90"
        />
        {m(msg("Windows antivirus and computer load"))}
      </CollapsibleTrigger>
      <CollapsiblePanel animate={false}>
        <div className="flex flex-col items-start gap-2 ps-4.5 pt-1.5 text-sm text-muted-foreground">
          {open && canReadStatus && environmentId !== null ? (
            <DefenderStatusReadout environmentId={environmentId} />
          ) : null}
          <p className="max-w-prose text-pretty">
            <T>
              Microsoft Defender scans files for threats. Installing packages and building code can
              give it many files to scan.
            </T>
          </p>
          <p className="max-w-prose text-pretty">
            <T>
              On Windows 11, Defender performance mode can scan files on a trusted Dev Drive after
              they open. This can reduce delays and gives threats more time to run.
            </T>
          </p>
          <a
            href={DEV_DRIVE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-sm underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <T>Set up a Dev Drive</T>
            <ExternalLinkIcon aria-hidden className="size-3.5 shrink-0" />
          </a>
          {open && canLeaveFoldersOut && canReadStatus && environmentId !== null ? (
            <WindowsDefenderFolders key={environmentId} environmentId={environmentId} />
          ) : null}
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

function DefenderStatusReadout({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const result = useAtomValue(
    serverEnvironment.defenderStatus({ environmentId, input: { includeDetails: true } }),
  );
  const status = AsyncResult.getOrElse(result, () => "unknown");
  return (
    <p role="status" className="min-h-lh">
      {result.waiting || AsyncResult.isInitial(result) ? (
        <T>Checking Microsoft Defender…</T>
      ) : status === "active" ? (
        <T>Microsoft Defender real-time protection is on.</T>
      ) : status === "inactive" ? (
        <T>Microsoft Defender real-time protection is inactive.</T>
      ) : status === "other-antivirus" ? (
        <T>Another antivirus is the primary provider on this computer.</T>
      ) : status === "managed" ? (
        <T>Windows policy or your organization manages Defender settings on this computer.</T>
      ) : (
        <T>Concordia could not check Microsoft Defender.</T>
      )}
    </p>
  );
}
