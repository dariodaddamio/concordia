import type { EnvironmentId } from "@concordia/contracts";
import { T, useGT } from "gt-react";
import { useId } from "react";

import { useFormattingLocale } from "~/i18n/I18nProvider";
import { cn } from "~/lib/utils";
import { joinDiffFilePath } from "../diffFileActions";
import { formatHostFilePath } from "../filePathClipboard";
import { readHostPathStyle } from "../hostPathStyle";
import { useCopyPathMenu } from "../hooks/useCopyPath";
import { PathTooltip } from "./PathTooltip";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";

/** A changed file in the commit dialog. It opens the file, or picks it while the list is edited. */
export function CommitFileButton({
  file,
  root,
  environmentId,
  isEditing,
  isExcluded,
  linesUncounted,
  disabled,
  onClick,
}: {
  /** `path` is relative to `root`, even when it looks like a full path. */
  file: { readonly path: string; readonly insertions: number; readonly deletions: number };
  root: string | null;
  environmentId: EnvironmentId | null;
  isEditing: boolean;
  isExcluded: boolean;
  linesUncounted: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  const gt = useGT();
  const formatDiffCount = new Intl.NumberFormat(useFormattingLocale()).format;
  // Joined first: in a repository on Linux, `C:/notes.md` is a file in a folder named `C:`.
  const resolveCopyPath = () =>
    root === null
      ? file.path
      : formatHostFilePath(joinDiffFilePath(root, file.path), readHostPathStyle(environmentId), {
          cwd: root,
        });
  const pathMenu = useCopyPathMenu(resolveCopyPath);
  const changesId = useId();
  return (
    <SharedTooltipTrigger
      render={
        <button
          type="button"
          className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-3 text-left aria-disabled:cursor-default"
          // Not `disabled`: the path can be copied where the file cannot be opened.
          aria-disabled={disabled}
          aria-label={
            isEditing
              ? gt`Include ${{ path: file.path }}`
              : gt`Open ${{ path: file.path }} in editor`
          }
          // By id, so that the open tooltip adds its path to this instead of replacing it.
          aria-describedby={isExcluded || linesUncounted ? undefined : changesId}
          onClick={disabled ? undefined : onClick}
          {...pathMenu}
        />
      }
      label={
        <PathTooltip
          path={file.path}
          environmentId={environmentId}
          resolveCopyPath={resolveCopyPath}
        />
      }
      variant="path"
    >
      <span
        className={cn(
          "min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap text-left",
          isExcluded && "text-muted-foreground",
        )}
        dir="rtl"
      >
        <bdi>{file.path}</bdi>
      </span>
      <span className="shrink-0">
        {isExcluded ? (
          <span className="text-muted-foreground">
            <T>Excluded</T>
          </span>
        ) : linesUncounted ? null : (
          <>
            <span id={changesId} hidden>
              {gt`${{ additions: file.insertions }} additions, ${{ deletions: file.deletions }} deletions`}
            </span>
            <span className="text-diff-addition">+{formatDiffCount(file.insertions)}</span>
            <span className="text-muted-foreground"> / </span>
            <span className="text-diff-deletion">-{formatDiffCount(file.deletions)}</span>
          </>
        )}
      </span>
    </SharedTooltipTrigger>
  );
}
