import type { ReactNode } from "react";

import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export function RowAction({
  label,
  icon,
  onClick,
  disabled,
}: {
  readonly label: string;
  readonly icon: ReactNode;
  readonly onClick: () => void;
  readonly disabled: boolean;
}) {
  return (
    <SharedTooltipTrigger render={<span className="flex shrink-0 pe-1.5 pt-1.5" />} label={label}>
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label={label}
        disabled={disabled}
        onClick={onClick}
      >
        {icon}
      </Button>
    </SharedTooltipTrigger>
  );
}
