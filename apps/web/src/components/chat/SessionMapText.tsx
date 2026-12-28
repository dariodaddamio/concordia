import { useGT, useMessages } from "gt-react";
import { CheckIcon, CopyIcon } from "lucide-react";
import { useRef } from "react";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import {
  ANCHORED_COPY_TOAST_TIMEOUT_MS,
  showAnchoredCopyErrorToast,
} from "../ui/anchoredCopyToast";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

/** The exact text a fresh session received. */
export function SessionMapText({ text }: { readonly text: string }) {
  const gt = useGT();
  return (
    <div className="relative">
      <pre
        dir="ltr"
        tabIndex={0}
        aria-label={gt`Text sent to the agent`}
        data-handoff-map
        className="max-h-96 select-text overflow-auto rounded-lg border border-border/60 p-3 pe-11 font-mono text-xs whitespace-pre-wrap wrap-anywhere"
      >
        {text}
      </pre>
      <MapCopyButton text={text} />
    </div>
  );
}

function MapCopyButton({ text }: { readonly text: string }) {
  const gt = useGT();
  const m = useMessages();
  const ref = useRef<HTMLButtonElement>(null);
  const { copyToClipboard, isCopied } = useCopyToClipboard<void>({
    onError: (error) => showAnchoredCopyErrorToast(ref, error, m),
    timeout: ANCHORED_COPY_TOAST_TIMEOUT_MS,
  });
  const label = isCopied ? gt`Copied` : gt`Copy`;
  return (
    // Clear of the scrollbar that a long map has.
    <span className="absolute end-4 top-2 rounded-md bg-background">
      <SharedTooltipTrigger
        render={
          <Button
            ref={ref}
            size="icon-xs"
            variant="ghost-muted"
            aria-label={label}
            onClick={() => copyToClipboard(text, undefined)}
          />
        }
        label={label}
      >
        {isCopied ? <CheckIcon className="text-success" /> : <CopyIcon />}
      </SharedTooltipTrigger>
    </span>
  );
}
