import type { ProviderMentionSkill } from "@concordia/client-runtime/providerSkills";
import {
  AuthFilesystemReadScope,
  type EnvironmentId,
  type ScopedThreadRef,
} from "@concordia/contracts";
import { formatProviderSkillDisplayName } from "@concordia/shared/inlineSkills";
import { isHostPath } from "@concordia/shared/path";
import { T, useGT } from "gt-react";
import type { ReactNode } from "react";

import { completeFilePath } from "~/filePathClipboard";
import { readHostPathStyle } from "~/hostPathStyle";
import { useCopyPathMenu } from "~/hooks/useCopyPath";
import { useRightPanelStore } from "~/rightPanelStore";
import { useEnvironmentScopeDenied } from "~/state/session";
import { CopyPathButton } from "../PathTooltip";
import { Button } from "../ui/button";
import { PopoverClose } from "../ui/popover";
import { TooltipPath } from "../ui/tooltip";

export interface SkillFile {
  readonly path: string;
  readonly environmentId: EnvironmentId;
  /** Shows the instructions beside the chat, in a tab with the skill's name. */
  readonly open: () => void;
}

/**
 * The file of a skill, or undefined where it cannot be shown. `loadedPath` is where the agent said
 * it took the skill from.
 */
export function useSkillFile(
  threadRef: ScopedThreadRef | null | undefined,
  skill: ProviderMentionSkill | undefined,
  loadedPath?: string | undefined,
): SkillFile | undefined {
  const environmentId = threadRef?.environmentId ?? null;
  const denied = useEnvironmentScopeDenied(environmentId, AuthFilesystemReadScope);
  // Some agents list a skill under an address of their own, which names no file.
  const path = [loadedPath, skill?.path].find(
    (candidate) => candidate !== undefined && isHostPath(candidate),
  );
  if (!threadRef || !skill || path === undefined || denied) return undefined;
  const title = formatProviderSkillDisplayName(skill);
  return {
    path,
    environmentId: threadRef.environmentId,
    open: () =>
      useRightPanelStore
        .getState()
        .openFile(threadRef, path, undefined, undefined, "rendered", title),
  };
}

const completePath = (file: SkillFile | undefined) =>
  file === undefined
    ? ""
    : completeFilePath(file.path, undefined, readHostPathStyle(file.environmentId));

const NO_MENU: Partial<ReturnType<typeof useCopyPathMenu>> = {};

/** The menu of a skill's name: how touch and the keyboard reach what its card offers. */
export function useSkillMenu(file: SkillFile | undefined, onShowInChat?: () => void) {
  const gt = useGT();
  const menu = useCopyPathMenu(
    () => completePath(file),
    onShowInChat && { label: gt`Show in chat`, onPick: onShowInChat },
  );
  return file === undefined ? NO_MENU : menu;
}

/** What a skill is and where its file is. In a tooltip, or in a popover when `inPopover`. */
export function SkillCard({
  skill,
  file,
  note,
  onOpen,
  onShowInChat,
  inPopover = false,
}: {
  readonly skill: Omit<ProviderMentionSkill, "path">;
  readonly file: SkillFile | undefined;
  readonly note?: ReactNode;
  /** For a place where a click on the name does not open the file. */
  readonly onOpen?: (() => void) | undefined;
  readonly onShowInChat?: (() => void) | undefined;
  readonly inPopover?: boolean;
}) {
  const gt = useGT();
  const description = skill.description?.trim() || skill.shortDescription?.trim();
  return (
    <div className={inPopover ? "space-y-2 p-2 text-sm" : "space-y-1.5 py-1 text-xs"}>
      <p className="font-medium">{formatProviderSkillDisplayName(skill)}</p>
      <p className="line-clamp-6 text-muted-foreground">
        {description || gt`No description is available for this skill.`}
      </p>
      {file === undefined ? (
        <p className="text-muted-foreground">
          <T>The file of this skill is not available.</T>
        </p>
      ) : (
        <div className="flex items-start gap-1.5">
          <span className="min-w-0 font-mono text-2xs leading-relaxed wrap-anywhere select-text">
            <TooltipPath>{file.path}</TooltipPath>
          </span>
          <CopyPathButton
            key={file.path}
            resolvePath={() => completePath(file)}
            {...(inPopover ? { tabIndex: 0 } : {})}
          />
        </div>
      )}
      {note ? <p className="text-muted-foreground">{note}</p> : null}
      {onOpen || onShowInChat ? (
        <div className="-ms-1 flex gap-1 select-none">
          {onOpen ? (
            <CardAction inPopover={inPopover} onPress={onOpen}>
              <T>View instructions</T>
            </CardAction>
          ) : null}
          {onShowInChat ? (
            <CardAction inPopover={inPopover} onPress={onShowInChat}>
              <T>Show in chat</T>
            </CardAction>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function CardAction(props: { inPopover: boolean; onPress: () => void; children: ReactNode }) {
  if (props.inPopover) {
    return (
      <PopoverClose render={<Button variant="outline" size="sm" />} onClick={props.onPress}>
        {props.children}
      </PopoverClose>
    );
  }
  return (
    <Button
      type="button"
      size="micro"
      variant="ghost-muted"
      data-tooltip-action=""
      data-tooltip-close=""
      // Tab on the skill's name gets here, as to the copy button.
      tabIndex={-1}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        event.stopPropagation();
        props.onPress();
      }}
    >
      {props.children}
    </Button>
  );
}
