import type { OrchestrationV2HookNotice } from "@concordia/contracts";

/** A hook can print whole files; the row needs the start of what it said. */
export const MAX_HOOK_REASON_LENGTH = 2_000;

/** The row's text for clients that do not know the structured notice. */
export function hookNoticeText({ name, outcome, reason, durationMs }: OrchestrationV2HookNotice) {
  return outcome === "timed_out"
    ? `Hook ${name} did not finish within ${Math.round(durationMs / 1_000)}s and was stopped.`
    : `Hook ${name} blocked this${reason === undefined ? "." : `: ${reason}`}`;
}
