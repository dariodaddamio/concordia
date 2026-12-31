import {
  type OrchestrationV2AppThread,
  OrchestratorMcpFailure,
  type OrchestratorMcpDelegateTaskInput,
} from "@concordia/contracts";
import * as Effect from "effect/Effect";

import { sourceControlDefinitions } from "../sourceControl/sourceControlDefinitions.ts";
import type * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import { resolveInteractionMode, resolveRuntimeMode } from "./delegatedTaskModes.ts";

const refuse = (
  message: string,
  code: OrchestratorMcpFailure["code"] = "invalid_request",
): Effect.Effect<never, OrchestratorMcpFailure> =>
  Effect.fail(new OrchestratorMcpFailure({ code, message }));

/** Refuses what a cloud agent cannot keep to: narrower modes, and options that would do nothing. */
export const checkCloudRequest = Effect.fn("cloudDelegation.checkCloudRequest")(function* (
  thread: Pick<OrchestrationV2AppThread, "projectId" | "runtimeMode" | "interactionMode">,
  input: Omit<OrchestratorMcpDelegateTaskInput, "isolation">,
  isElsewhere: boolean,
) {
  const runtimeMode = yield* resolveRuntimeMode(thread.runtimeMode, input.runtimeMode);
  if (runtimeMode !== "full-access") {
    return yield* refuse(
      `A cloud agent works with full access and asks for no approval, so it cannot run as ${runtimeMode}. Use isolation "worktree" on this computer.`,
      "runtime_mode_escalation_denied",
    );
  }
  if ((yield* resolveInteractionMode(thread.interactionMode, input.interactionMode)) === "plan") {
    return yield* refuse(
      "A cloud agent has no plan mode and would start to edit. Leave the cloud until the plan is accepted.",
      "interaction_mode_escalation_denied",
    );
  }
  const { target } = input;
  const unusable = [
    ...(input.repositories?.length ? ["repositories"] : []),
    ...(input.mode === "wait" ? ["mode 'wait'"] : []),
    ...(input.timeoutMs === undefined ? [] : ["timeoutMs"]),
    ...(target?.options?.length ? ["target.options"] : []),
    ...(isElsewhere ? ["target.environmentId"] : []),
    ...(target?.projectId === undefined || target.projectId === thread.projectId
      ? []
      : ["target.projectId"]),
  ];
  if (unusable.length > 0) {
    return yield* refuse(
      `Nothing was started: a cloud agent takes no ${unusable.join(", ")}. Leave that out.`,
    );
  }
});

/**
 * The checkout's branch when GitHub has all of its commits, as far as this computer knows. Git's
 * own record of the last push or fetch answers, so no network call is made.
 */
export const pushedBranch = Effect.fn("cloudDelegation.pushedBranch")(
  function* (
    git: Pick<
      GitVcsDriver.GitVcsDriver["Service"],
      "statusDetailsLocal" | "resolvePrimaryRemoteName" | "readConfigValue" | "execute"
    >,
    cwd: string,
  ) {
    const notGitHub = refuse(
      `A cloud agent gets its files from GitHub, and ${cwd} is not a GitHub repository. Use isolation "shared" on this computer.`,
    );
    const status = yield* git.statusDetailsLocal(cwd, {
      includeNumstat: false,
      includeDivergence: false,
    });
    if (!status.isRepo) return yield* notGitHub;
    const remote = yield* git
      .resolvePrimaryRemoteName(cwd)
      .pipe(Effect.catchTags({ GitCommandError: () => notGitHub }));
    const url = yield* git.readConfigValue(cwd, `remote.${remote}.url`);
    if (url === null || sourceControlDefinitions.recognizeRemote(url)?.kind !== "github") {
      return yield* notGitHub;
    }
    const { branch } = status;
    if (branch === null) {
      return yield* refuse(
        "This checkout is on no branch, and a cloud agent starts from a branch on GitHub. Check out a branch and push it first.",
      );
    }
    const push = `Push it first (git push -u ${remote} ${branch}) if you may, or use isolation "worktree" on this computer.`;
    const unpushed = yield* git.execute({
      operation: "cloudDelegation.unpushed",
      cwd,
      args: ["rev-list", "--count", `refs/remotes/${remote}/${branch}..HEAD`],
      allowNonZeroExit: true,
    });
    if (unpushed.exitCode !== 0) {
      return yield* refuse(
        `Branch ${branch} is not on GitHub, so a cloud agent would work on another one. ${push}`,
      );
    }
    const commits = Number(unpushed.stdout.trim());
    if (commits !== 0) {
      return yield* refuse(
        `Branch ${branch} has ${commits} ${commits === 1 ? "commit" : "commits"} that GitHub does not have, so a cloud agent would work without them. ${push}`,
      );
    }
    return { branch, hasUncommittedFiles: status.hasWorkingTreeChanges };
  },
  Effect.catchTags({
    GitCommandError: ({ detail }) =>
      refuse(`Could not read the Git state of this checkout: ${detail}`, "orchestration_error"),
  }),
);
