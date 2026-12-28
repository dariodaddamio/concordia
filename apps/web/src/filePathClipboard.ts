import { expandHomePath } from "@concordia/shared/fileLinks";
import {
  isNetworkPath,
  isWindowsAbsolutePath,
  resolveWorkspaceFilePath,
} from "@concordia/shared/path";
import { msg } from "gt-react";

import type { ClipboardTarget } from "./hooks/useCopyToClipboard";

export const FILE_PATH_CLIPBOARD_TARGET: ClipboardTarget = {
  target: "file path",
  unavailableMessage: msg("Clipboard API is unavailable while copying file path."),
  failureMessage: msg("Failed to copy file path to the clipboard."),
};

export type HostPathStyle = "windows" | "posix";

/**
 * `path` with the separators of the machine that holds the file. A drive path is a Windows path on
 * any host, as WSL opens those too. While the host is unknown, `//server/share` is only taken for a
 * Windows path when `cwd` is one.
 */
export function formatHostFilePath(
  path: string,
  style: HostPathStyle | undefined,
  { complete = path, cwd }: { complete?: string; cwd?: string | undefined } = {},
): string {
  const windows =
    isWindowsAbsolutePath(complete) ||
    (style === undefined
      ? isNetworkPath(complete) && cwd !== undefined && isWindowsAbsolutePath(cwd)
      : style === "windows");
  return windows ? path.replaceAll("/", "\\") : path;
}

/**
 * The whole path as the machine that holds the file writes it. `path` carries no line numbers: a
 * trailing `:12` is part of a POSIX file name here.
 */
export function completeFilePath(
  path: string,
  cwd: string | undefined,
  style: HostPathStyle | undefined,
): string {
  if (!cwd) return formatHostFilePath(path, style);
  const complete = /^~[\\/]/.test(path)
    ? (expandHomePath(path, cwd) ?? path)
    : resolveWorkspaceFilePath(path.replace(/^(?:\.\/)+/, ""), cwd);
  return formatHostFilePath(complete, style, { cwd });
}
