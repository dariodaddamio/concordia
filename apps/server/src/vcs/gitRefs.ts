import { trimAsciiWhitespace } from "@concordia/contracts";

export const CHECKPOINT_REFS_PREFIX = "refs/concordia/orchestration-v2/checkpoints";

/**
 * Where T3 Code keeps its checkpoints. A chat brought over from it has the same scope ids there, so
 * these refs are read and never written or deleted.
 */
export const T3_CODE_CHECKPOINT_REFS_PREFIX = "refs/t3/orchestration-v2/checkpoints";

// `--short` and `--abbrev-ref` print `heads/<name>` when a tag shares the branch's name, so
// branch reads take the full ref and strip the prefix themselves.
export function branchNameFromHeadRef(value: string): string | null {
  const ref = trimAsciiWhitespace(value);
  return ref.startsWith("refs/heads/") && ref.length > "refs/heads/".length
    ? ref.slice("refs/heads/".length)
    : null;
}
