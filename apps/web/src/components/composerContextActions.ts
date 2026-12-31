import type { EnvironmentId, ProjectId, ScopedThreadRef } from "@concordia/contracts";
import { createContext, type MouseEvent } from "react";

export interface ComposerContextActions {
  environmentId: EnvironmentId | null;
  /** The chat being written in. */
  threadRef?: ScopedThreadRef | undefined;
  cwd?: string | undefined;
  projectId?: ProjectId | undefined;
  /** The options of the question being answered, which `@Option 1` names. */
  questionOptions?: ReadonlyArray<{ readonly label: string }> | undefined;
  expandImage: (imageId: string) => void;
  expandVideo: (fileId: string) => void;
  openFile: (fileId: string) => void;
  retryFileUpload?: (fileId: string) => void;
  openMention: (path: string) => void;
  openPullRequest: (event: MouseEvent<HTMLElement>, url: string) => void;
}

export const ComposerContextActionsContext = createContext<ComposerContextActions>({
  environmentId: null,
  expandImage: () => {},
  expandVideo: () => {},
  openFile: () => {},
  openMention: () => {},
  openPullRequest: () => {},
});
