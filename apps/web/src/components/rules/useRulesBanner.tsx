import {
  AuthProvidersManageScope,
  type EnvironmentId,
  type ProviderInstanceId,
} from "@concordia/contracts";
import { T, useMessages } from "gt-react";
import { ShieldAlertIcon } from "lucide-react";

import { useEnvironmentScope } from "../../state/session";
import type { ComposerBannerStackItem } from "../chat/ComposerBannerStack";
import { Button } from "../ui/button";
import { isNotEnforced, rulesStateLabel } from "./rules.logic";
import { openRulesReview } from "./rulesReviewStore";
import { useAccountRules } from "./useAccountRules";

/** One quiet line above the message field while the chat's account does not follow its rules. */
export function useRulesBanner(
  environmentId: EnvironmentId,
  instanceId: ProviderInstanceId | null,
): ComposerBannerStackItem | null {
  const m = useMessages();
  const state = useAccountRules(environmentId, instanceId);
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  if (state === null || instanceId === null || !isNotEnforced(state)) return null;
  return {
    id: `rules:${instanceId}`,
    variant: "default",
    icon: <ShieldAlertIcon />,
    title: rulesStateLabel(state, m),
    actions: canManage ? (
      <Button
        size="xs"
        variant="ghost"
        onClick={() => openRulesReview(environmentId, [instanceId])}
      >
        <T context="look at an account's hooks">Review</T>
      </Button>
    ) : undefined,
  };
}
