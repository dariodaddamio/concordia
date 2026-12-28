import { X } from "lucide-react";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";

interface PanelTabCloseButtonProps {
  label: string;
  onClick: () => void;
  tooltip?: string;
}

/** Sits at the end of a `group/tab`. The active tab always shows it, the others on hover. */
export function PanelTabCloseButton({ label, onClick, tooltip }: PanelTabCloseButtonProps) {
  const button = (
    <button
      type="button"
      className="ms-auto flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-sm opacity-0 hover:bg-muted focus-visible:opacity-100 group-hover/tab:opacity-100 group-data-[active-tab=true]/tab:opacity-100 pointer-coarse:opacity-100"
      aria-label={label}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={onClick}
    >
      <X className="size-3" />
    </button>
  );

  if (!tooltip) return button;

  return <SharedTooltipTrigger render={button} label={tooltip} />;
}
