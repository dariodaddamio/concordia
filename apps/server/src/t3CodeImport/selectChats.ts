import type { ProjectId } from "@concordia/contracts";
import { normalizeProjectPathForComparison } from "@concordia/shared/path";

export interface SourceProject {
  readonly id: ProjectId;
  readonly workspaceRoot: string;
  readonly deleted: boolean;
}

export interface SourceChat {
  readonly id: string;
  readonly projectId: ProjectId;
  readonly deleted: boolean;
  /** Subagents, side chats and delegated tasks exist only below their parent. */
  readonly isChild: boolean;
  readonly parentId: string | null;
  /** The chat and run this one continues from, whose history it shows as its own. */
  readonly forkedFrom: { readonly chatId: string; readonly runId: string } | null;
  readonly working: boolean;
}

export interface TargetState {
  readonly projects: ReadonlyArray<SourceProject>;
  readonly chatIds: ReadonlySet<string>;
  /** The fork points of `SourceChat.forkedFrom` that Concordia has. */
  readonly runIds: ReadonlySet<string>;
  /** Chats whose provider session belongs to another chat here. */
  readonly ownedElsewhere: ReadonlySet<string>;
}

/** Which projects and chats to add. Ids decide; a project also matches by its folder. */
export function selectChats(input: {
  readonly projects: ReadonlyArray<SourceProject>;
  /** Each app's folder for chats without a project: one project here, whichever app made it. */
  readonly scratchRoots: { readonly t3Code: string; readonly own: string };
  readonly chats: ReadonlyArray<SourceChat>;
  readonly target: TargetState;
}) {
  const { target } = input;
  const t3CodeScratch = normalizeProjectPathForComparison(input.scratchRoots.t3Code);
  const targetById = new Map(target.projects.map((project) => [project.id, project]));
  const targetByFolder = new Map(
    target.projects.flatMap((project) =>
      project.deleted
        ? []
        : [[normalizeProjectPathForComparison(project.workspaceRoot), project.id] as const],
    ),
  );
  /** Concordia's project for each of T3 Code's; none for one that was deleted on either side. */
  const projectIds = new Map<ProjectId, ProjectId>();
  const newProjects: Array<SourceProject> = [];
  let projectsHere = 0;
  for (const source of input.projects) {
    if (source.deleted) continue;
    const project =
      normalizeProjectPathForComparison(source.workspaceRoot) === t3CodeScratch
        ? { ...source, workspaceRoot: input.scratchRoots.own }
        : source;
    const folder = normalizeProjectPathForComparison(project.workspaceRoot);
    const same = targetById.get(project.id);
    const existing = same?.deleted === false ? same.id : targetByFolder.get(folder);
    if (existing !== undefined || same !== undefined) {
      projectsHere += 1;
      if (existing !== undefined) projectIds.set(project.id, existing);
      continue;
    }
    projectIds.set(project.id, project.id);
    targetByFolder.set(folder, project.id);
    newProjects.push(project);
  }

  const chats = new Map(input.chats.map((chat) => [chat.id, chat]));
  const parentOf = (chat: SourceChat) =>
    chat.isChild && chat.parentId !== null ? chats.get(chat.parentId) : undefined;
  const working = new Set<string>();
  for (const chat of input.chats) {
    // An agent below a chat keeps the whole chat busy.
    for (
      let at: SourceChat | undefined = chat.working && !chat.deleted ? chat : undefined;
      at !== undefined && !working.has(at.id);
      at = parentOf(at)
    ) {
      working.add(at.id);
    }
  }

  type Verdict = "add" | "here" | "working" | "unavailable" | "skip";
  const verdicts = new Map<string, Verdict>();
  const judge = (chat: SourceChat): Verdict => {
    const known = verdicts.get(chat.id);
    if (known !== undefined) return known;
    // Also ends a chain of parents that leads back to itself.
    verdicts.set(chat.id, "skip");
    const verdict = ((): Verdict => {
      if (target.chatIds.has(chat.id) || target.ownedElsewhere.has(chat.id)) return "here";
      if (!projectIds.has(chat.projectId)) {
        return targetById.has(chat.projectId) ? "here" : "skip";
      }
      if (working.has(chat.id)) return "working";
      if (chat.isChild) {
        // What T3 Code added below a chat after its import has no place in the copy here.
        const parent = parentOf(chat);
        const above = parent === undefined ? "skip" : judge(parent);
        if (above !== "add") return above;
      }
      if (chat.forkedFrom !== null) {
        const source = chats.get(chat.forkedFrom.chatId);
        const verdict = source === undefined ? "add" : judge(source);
        if (verdict === "here" && !target.runIds.has(chat.forkedFrom.runId)) return "unavailable";
        if (verdict === "working") return "working";
      }
      return "add";
    })();
    verdicts.set(chat.id, verdict);
    return verdict;
  };

  const add = new Set<string>();
  const counts = { here: 0, working: 0, unavailable: 0, add: 0 };
  for (const chat of input.chats) {
    if (chat.deleted) continue;
    const verdict = judge(chat);
    if (!chat.isChild && verdict !== "skip") counts[verdict] += 1;
    if (verdict !== "add") continue;
    // A fork shows its source's history, so a deleted source comes along, still deleted.
    for (
      let at: SourceChat | undefined = chat;
      at !== undefined && !add.has(at.id) && !target.chatIds.has(at.id);
      at = at.forkedFrom === null ? undefined : chats.get(at.forkedFrom.chatId)
    ) {
      add.add(at.id);
    }
  }
  return { projectIds, newProjects, projectsHere, chatIds: [...add], counts };
}
