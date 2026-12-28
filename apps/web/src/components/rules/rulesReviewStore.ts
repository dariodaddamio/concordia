import type { EnvironmentId, ProviderInstanceId } from "@concordia/contracts";
import { create } from "zustand";

import { randomUUID } from "../../lib/utils";

interface RulesReviewRequest {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly instanceIds: ReadonlyArray<ProviderInstanceId>;
}

export const useRulesReviewRequest = create<{ readonly request: RulesReviewRequest | null }>(
  () => ({ request: null }),
);

/** Opens the review. It only shows the hooks: trusting them is a click in it, and has no other way in. */
export function openRulesReview(
  environmentId: EnvironmentId,
  instanceIds: ReadonlyArray<ProviderInstanceId>,
) {
  if (instanceIds.length === 0) return;
  useRulesReviewRequest.setState({ request: { key: randomUUID(), environmentId, instanceIds } });
}

export function closeRulesReview(key: string) {
  if (useRulesReviewRequest.getState().request?.key === key)
    useRulesReviewRequest.setState({ request: null });
}
