import type { EnvironmentId } from "@concordia/contracts";
import { useGT } from "gt-react";
import type { ReactNode } from "react";

import { completeFilePath } from "../filePathClipboard";
import { readHostPathStyle } from "../hostPathStyle";
import { useCopyPath, useCopyPathMenu } from "../hooks/useCopyPath";
import { cn } from "../lib/utils";
import { TooltipCopyButton } from "./CopyTooltip";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";
import { TooltipPath, type TooltipVariant } from "./ui/tooltip";

interface PathTooltipProps {
  path: string;
  /** The machine that holds the file; its system decides the separators. */
  environmentId: EnvironmentId | null | undefined;
  /** The folder a relative `path` is in. Without one, the path is copied as shown. */
  cwd?: string | undefined;
  /** Shown after the path, such as the file's size. */
  detail?: ReactNode;
  /** For a path that is only known after a lookup, or that is copied in another form. */
  resolveCopyPath?: (() => string | Promise<string>) | undefined;
  /** Other ways to open the file, on a line below the path. */
  actions?: ReactNode;
}

const pathResolver = ({ path, environmentId, cwd, resolveCopyPath }: PathTooltipProps) =>
  resolveCopyPath ?? (() => completeFilePath(path, cwd, readHostPathStyle(environmentId)));

/** What a tooltip shows for a file path: the path, and a button that copies all of it. */
export function PathTooltip({
  path,
  environmentId,
  cwd,
  detail,
  resolveCopyPath,
  actions,
}: PathTooltipProps) {
  const resolvePath = pathResolver({ path, environmentId, cwd, resolveCopyPath });
  const pathLine = (
    <span className="flex items-start gap-1.5">
      <span className="min-w-0">
        <TooltipPath>{path}</TooltipPath>
        {detail ? (
          <>
            {" "}
            <span className="whitespace-nowrap">· {detail}</span>
          </>
        ) : null}
      </span>
      {/* Keyed so that a tooltip that moves on to another file does not still say "Copied". */}
      <CopyPathButton key={`${cwd ?? ""}\u0000${path}`} resolvePath={resolvePath} />
    </span>
  );
  if (!actions) return pathLine;
  return (
    <span className="flex flex-col gap-1">
      {pathLine}
      <span className="-ms-1 flex select-none gap-0.5">{actions}</span>
    </span>
  );
}

/** Text that names a file and is no control of its own. The keyboard and touch can copy its path. */
export function PathText({
  className,
  variant,
  children,
  ...tooltip
}: PathTooltipProps & {
  className?: string;
  variant?: TooltipVariant;
  children: ReactNode;
}) {
  const pathMenu = useCopyPathMenu(pathResolver(tooltip));
  return (
    <SharedTooltipTrigger
      render={
        <span
          tabIndex={0}
          className={cn(
            "rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            className,
          )}
          {...pathMenu}
        />
      }
      label={<PathTooltip {...tooltip} />}
      {...(variant ? { variant } : {})}
    >
      {children}
    </SharedTooltipTrigger>
  );
}

export function CopyPathButton({
  resolvePath,
  tabIndex,
}: {
  resolvePath: () => string | Promise<string>;
  tabIndex?: number;
}) {
  const gt = useGT();
  const { copyPath, isCopied } = useCopyPath();
  return (
    <TooltipCopyButton
      label={gt`Copy path`}
      isCopied={isCopied}
      onCopy={() => copyPath(resolvePath())}
      {...(tabIndex === undefined ? {} : { tabIndex })}
    />
  );
}
