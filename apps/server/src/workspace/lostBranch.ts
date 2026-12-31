import { groupBranchNotices, OrchestrationV2BranchNotice, RunId } from "@concordia/contracts";
import * as Schema from "effect/Schema";

/** What a repository's reflogs say about a branch it no longer has. */
export type LostBranch =
  | { readonly kind: "renamed"; readonly to: string; readonly exists: boolean }
  | { readonly kind: "deleted" }
  | { readonly kind: "unreadable" };

/** A notice kept for a thread until one of its turns has delivered it. */
export const PendingBranchNotice = Schema.Struct({
  ...OrchestrationV2BranchNotice.fields,
  /** The turn that told it last, and the one its row is named after: a retry moves that row. */
  told: Schema.optionalKey(Schema.Struct({ runId: RunId, rowRunId: RunId })),
});
export type PendingBranchNotice = typeof PendingBranchNotice.Type;

const REFLOG_LINE = /^[0-9a-f]{40,64} [0-9a-f]{40,64} .*> (\d+) [+-]\d{4}(?:\t(.*))?$/u;
const RENAMED = /^Branch: renamed refs\/heads\/(\S+) to refs\/heads\/(\S+)$/u;

/**
 * Where `branch` went, from the reflogs a rename leaves its message in: Git moves a branch's log
 * along with it, so the log of the branch that exists now tells every earlier name. `logs` holds
 * one entry for each local branch and one for HEAD (`owner` null); a null `text` could not be read.
 * A rename before `sinceSeconds` was of an older branch with the same name.
 */
export const findLostBranch = (
  branch: string,
  logs: ReadonlyArray<{ readonly owner: string | null; readonly text: string | null }>,
  sinceSeconds: number,
): LostBranch => {
  let found: { readonly to: string; readonly exists: boolean; readonly at: number } | undefined;
  for (const { owner, text } of logs) {
    if (text === null) return { kind: "unreadable" };
    let name = branch;
    let renamedAt: number | undefined;
    for (const line of text.split(/\r?\n/u)) {
      if (line === "") continue;
      const entry = REFLOG_LINE.exec(line);
      if (entry === null) return { kind: "unreadable" };
      const rename = RENAMED.exec(entry[2] ?? "");
      if (rename === null || rename[1] !== name) continue;
      const at = Number(entry[1]);
      if (renamedAt === undefined && at < sinceSeconds) continue;
      renamedAt ??= at;
      name = rename[2]!;
    }
    if (renamedAt === undefined || name === branch) continue;
    // A copy of the branch, and HEAD, tell the name without being the branch.
    const exists = owner === name;
    if (
      found === undefined ||
      (exists && !found.exists) ||
      (exists === found.exists && renamedAt > found.at)
    )
      found = { to: name, exists, at: renamedAt };
  }
  return found === undefined
    ? { kind: "deleted" }
    : { kind: "renamed", to: found.to, exists: found.exists };
};

/**
 * The notices as one text, for the agent and for clients that cannot show them as a list. The
 * repositories of a chat share one branch, so each group names it once.
 */
export const branchNoticesText = (notices: ReadonlyArray<OrchestrationV2BranchNotice>): string =>
  groupBranchNotices(notices)
    .map((group) => {
      const { state, branch } = group[0]!;
      const [these, are, were, folders] =
        group.length === 1
          ? ["This repository", "is", "was", "folder"]
          : ["These repositories", "are", "were", "folders"];
      const list = (entry: (notice: OrchestrationV2BranchNotice) => string) =>
        group.map((notice) => `\n- ${entry(notice)}`).join("");
      switch (state) {
        case "renamed":
          return `${these} ${are} back, but on a new branch with the old name ${branch}. The earlier work is on the renamed branch:${list(({ name, renamedTo }) => `${name}: ${renamedTo}`)}`;
        case "recreated":
          return `${these} ${are} back, but on a new branch with the old name ${branch}. The earlier branch was not found:${list(({ name, renamedTo }) => (renamedTo === undefined ? name : `${name}, last known as ${renamedTo}`))}`;
        case "left_out":
          return `${these} ${were} not put back, because the branch ${branch} no longer exists. The original project ${folders}:${list(({ name, repositoryPath }) => `${name}: ${repositoryPath}`)}`;
      }
    })
    .join("\n");

/** What the agent reads before the first message after its folders were restored. */
export const branchNoticesNote = (notices: ReadonlyArray<OrchestrationV2BranchNotice>): string =>
  `Note: Concordia restored this chat's folders, and not everything is as you left it.\n${branchNoticesText(notices)}`;
