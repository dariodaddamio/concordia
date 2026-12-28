import type {
  AccountRole,
  OrchestrationV2ThreadShell,
  ProviderInstanceId,
} from "@concordia/contracts";

/** A chat paused at an account's limit: which account it needs, from when, and what happens then. */
export interface ThreadLimitWait {
  readonly instanceId: ProviderInstanceId;
  /** The name the server gave the account; null when only the chat's own account is known. */
  readonly label: string | null;
  readonly until: string | null;
  readonly autoResume: boolean;
  /** Set when only accounts of this role take the chat over by themselves. */
  readonly role: AccountRole | null;
  /** `until` is only the next try: no reset is known, or the limit outlasted it. */
  readonly retry: boolean;
  /** The limit outlasted every try, so the chat waits for a person. */
  readonly gaveUp: boolean;
}

export function threadLimitWait(thread: OrchestrationV2ThreadShell): ThreadLimitWait | null {
  if (
    thread.status !== "failed" ||
    thread.lastErrorClass !== "usage_limit" ||
    thread.archivedAt !== null ||
    thread.settledOverride === "settled"
  )
    return null;
  const { stay, wait } = thread.accountRouting ?? {};
  const recovery =
    thread.limitRecovery?.runId === thread.latestRunId ? thread.limitRecovery : undefined;
  const recovers = recovery?.autoResume === true;
  const gaveUp = recovery?.gaveUp === true;
  const isRetry = (until: string | null) =>
    until !== null && Date.parse(until) !== Date.parse(thread.usageLimitResetAt ?? "");
  // Another account can take the chat over before its own limit resets.
  return stay !== true && wait?.runId === thread.latestRunId
    ? {
        instanceId: wait.instanceId,
        label: wait.label,
        until: wait.availableAt,
        autoResume: wait.resume || recovers,
        role: wait.role ?? null,
        retry: wait.instanceId === thread.modelSelection.instanceId && isRetry(wait.availableAt),
        gaveUp: gaveUp && !wait.resume,
      }
    : {
        instanceId: thread.modelSelection.instanceId,
        label: null,
        until: (recovers ? recovery.resetAt : thread.usageLimitResetAt) ?? null,
        autoResume: recovers,
        role: null,
        retry: recovers && isRetry(recovery.resetAt),
        gaveUp,
      };
}

/** What the row of a chat shows: its own wait, else the first of its tasks to go on by itself. */
export function listedLimitWait(
  thread: OrchestrationV2ThreadShell,
  tasks: ReadonlyArray<OrchestrationV2ThreadShell>,
): ThreadLimitWait | null {
  const own = threadLimitWait(thread);
  if (own !== null) return own;
  const opens = (wait: ThreadLimitWait) =>
    wait.until === null ? Infinity : Date.parse(wait.until);
  return tasks.reduce<ThreadLimitWait | null>((first, task) => {
    const wait = threadLimitWait(task);
    if (wait === null || !wait.autoResume) return first;
    return first === null || opens(wait) < opens(first) ? wait : first;
  }, null);
}

export const sameLimitWait = (left: ThreadLimitWait | null, right: ThreadLimitWait | null) =>
  left === right ||
  (left !== null &&
    right !== null &&
    left.instanceId === right.instanceId &&
    left.label === right.label &&
    left.until === right.until &&
    left.autoResume === right.autoResume &&
    left.role === right.role &&
    left.retry === right.retry &&
    left.gaveUp === right.gaveUp);
