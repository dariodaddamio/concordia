import type { EnvironmentId } from "@concordia/contracts";

import type { HostPathStyle } from "./filePathClipboard";
import { appAtomRegistry } from "./rpc/atomRegistry";
import { serverEnvironment } from "./state/server";

/** How the machine an environment runs on writes paths, or undefined while that is not known. */
export function readHostPathStyle(
  environmentId: EnvironmentId | null | undefined,
): HostPathStyle | undefined {
  const os = appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId ?? null))
    ?.environment.platform.os;
  if (os === undefined || os === "unknown") return undefined;
  return os === "windows" ? "windows" : "posix";
}
