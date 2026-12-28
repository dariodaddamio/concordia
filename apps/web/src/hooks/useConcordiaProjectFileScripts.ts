import {
  type EnvironmentId,
  type ConcordiaProjectFile,
  type ConcordiaProjectFileScript,
} from "@concordia/contracts";
import { parseConcordiaProjectFile } from "@concordia/shared/concordiaProjectFile";

import { useProjectConfigFileQuery } from "~/components/files/projectFilesQueryState";

const NO_SCRIPTS: ReadonlyArray<ConcordiaProjectFileScript> = [];

export interface ConcordiaProjectFileState {
  status: "loading" | "missing" | "invalid" | "valid";
  file: ConcordiaProjectFile | null;
  scripts: ReadonlyArray<ConcordiaProjectFileScript>;
  refresh: () => void;
}

export function useConcordiaProjectFileState(
  environmentId: EnvironmentId,
  cwd: string | null,
): ConcordiaProjectFileState {
  const query = useProjectConfigFileQuery(environmentId, cwd);
  const contents = query.data && !query.data.truncated ? query.data.contents : null;
  const isPending = query.isPending;
  const refresh = query.refresh;
  if (contents === null) {
    return {
      status: isPending ? "loading" : "missing",
      file: null,
      scripts: NO_SCRIPTS,
      refresh,
    } as const;
  }
  const file = parseConcordiaProjectFile(contents);
  if (file === null) {
    return { status: "invalid", file: null, scripts: NO_SCRIPTS, refresh } as const;
  }
  return { status: "valid", file, scripts: file.scripts ?? NO_SCRIPTS, refresh } as const;
}
