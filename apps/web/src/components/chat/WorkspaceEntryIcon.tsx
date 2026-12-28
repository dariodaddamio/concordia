import type { EnvironmentId } from "@concordia/contracts";
import { formatAttachmentSize } from "@concordia/client-runtime/state/attachments";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { useMessages } from "gt-react";
import type { ReactNode } from "react";

import { useFileMetadata } from "../../hooks/useFileMetadata";
import { PathTooltip } from "../PathTooltip";
import { PierreEntryIcon } from "./PierreEntryIcon";

export function WorkspaceEntryIcon(props: {
  path: string;
  environmentId?: EnvironmentId | null | undefined;
  cwd?: string | undefined;
  theme: "light" | "dark";
}) {
  const metadata = useFileMetadata(props.environmentId, props.path, props.cwd);
  return (
    <PierreEntryIcon
      pathValue={props.path}
      kind={metadata?.kind === "directory" ? "directory" : "file"}
      mimeType={metadata?.mimeType}
      theme={props.theme}
    />
  );
}

export function WorkspaceEntryTooltip(props: {
  path: string;
  label?: string;
  environmentId?: EnvironmentId | null | undefined;
  cwd?: string | undefined;
  resolveCopyPath?: () => Promise<string>;
  actions?: ReactNode;
}) {
  const metadata = useFileMetadata(props.environmentId, props.path, props.cwd);
  const messages = useMessages();
  const locale = useFormattingLocale();
  return (
    <PathTooltip
      path={props.label ?? props.path}
      environmentId={props.environmentId}
      cwd={props.cwd}
      detail={
        metadata?.byteLength === undefined
          ? null
          : formatAttachmentSize(metadata.byteLength, messages, locale)
      }
      resolveCopyPath={props.resolveCopyPath}
      actions={props.actions}
    />
  );
}
