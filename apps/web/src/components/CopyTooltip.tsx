import { thrownErrorMessage } from "@concordia/client-runtime/errors";
import { useGT, useMessages } from "gt-react";
import { CheckIcon, CopyIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useCopyToClipboard } from "../hooks/useCopyToClipboard";
import { Button } from "./ui/button";
import { stackedThreadToast, toastManager } from "./ui/toast";

/** What a tooltip shows for text worth pasting elsewhere: the text, and a button that copies it. */
export function CopyTooltip({ value, children = value }: { value: string; children?: ReactNode }) {
  const gt = useGT();
  return (
    <span className="flex items-start gap-1.5">
      <span className="min-w-0">{children}</span>
      {/* Keyed so that a tooltip that moves on to another value does not still say "Copied". */}
      <CopyValueButton key={value} value={value} label={gt`Copy`} />
    </span>
  );
}

function CopyValueButton({ value, label }: { value: string; label: string }) {
  const m = useMessages();
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard<void>({
    // Not anchored to the control: its tooltip can close while the message is still up.
    onError: (error) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: thrownErrorMessage(error, m) ?? gt`Failed to copy`,
        }),
      );
    },
  });
  return (
    <TooltipCopyButton label={label} isCopied={isCopied} onCopy={() => copyToClipboard(value)} />
  );
}

export function TooltipCopyButton({
  label,
  isCopied,
  onCopy,
  tabIndex = -1,
}: {
  label: string;
  isCopied: boolean;
  onCopy: () => void;
  /** 0 where the button is not in a tooltip, and Tab reaches it by itself. */
  tabIndex?: number;
}) {
  const gt = useGT();
  return (
    <span className="-my-0.5 -me-1 flex shrink-0 select-none">
      <Button
        type="button"
        size="icon-micro"
        variant="ghost-muted"
        aria-label={isCopied ? gt`Copied` : label}
        data-tooltip-action=""
        // At the end of the document, far from the trigger: Tab on the trigger or its menu get here.
        tabIndex={tabIndex}
        // The pointer leaves focus where it was: this button goes away with its tooltip.
        onMouseDown={(event) => event.preventDefault()}
        onClick={(event) => {
          event.stopPropagation();
          onCopy();
        }}
      >
        {isCopied ? <CheckIcon className="size-3 text-success" /> : <CopyIcon className="size-3" />}
      </Button>
      <span role="status" className="sr-only">
        {isCopied ? gt`Copied` : null}
      </span>
    </span>
  );
}
