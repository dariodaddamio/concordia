import {
  type EnvironmentId,
  type ProjectReadFileResult,
  type ConcordiaProjectFile,
} from "@concordia/contracts";
import { parseConcordiaProjectFile } from "@concordia/shared/concordiaProjectFile";
import { executeAtomQuery } from "@concordia/client-runtime/state/runtime";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";

import { getProjectConfigFileQueryAtom } from "~/components/files/projectFilesQueryState";
import { appAtomRegistry } from "~/rpc/atomRegistry";

function toConcordiaProjectFile(data: ProjectReadFileResult | null): ConcordiaProjectFile | null {
  if (data === null || data.exists === false || data.truncated) return null;
  return parseConcordiaProjectFile(data.contents);
}

// Matches the destination read bound used when a draft changes project or machine.
const REFRESH_WAIT_MS = 5_000;

export async function readConcordiaProjectFile(
  environmentId: EnvironmentId,
  workspaceRoot: string,
  signal?: AbortSignal,
): Promise<ConcordiaProjectFile | null> {
  const query = getProjectConfigFileQueryAtom(environmentId, workspaceRoot);
  // A refresh that fails, or stalls on a reconnecting host, keeps the last file read.
  const lastRead = Option.getOrNull(AsyncResult.value(appAtomRegistry.get(query)));
  const refreshWait = AbortSignal.timeout(REFRESH_WAIT_MS);
  const result = await executeAtomQuery(appAtomRegistry, query, {
    reportDefect: false,
    reportFailure: false,
    signal:
      lastRead === null ? signal : AbortSignal.any(signal ? [signal, refreshWait] : [refreshWait]),
  });
  return toConcordiaProjectFile(result._tag === "Success" ? result.value : lastRead);
}

/** The project's settled concordia.json, or `undefined` while none has loaded or a refresh is in flight. */
export function peekConcordiaProjectFile(
  environmentId: EnvironmentId,
  workspaceRoot: string,
): ConcordiaProjectFile | null | undefined {
  const result = appAtomRegistry.get(getProjectConfigFileQueryAtom(environmentId, workspaceRoot));
  return AsyncResult.isSuccess(result) && !result.waiting
    ? toConcordiaProjectFile(result.value)
    : undefined;
}
