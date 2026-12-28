import {
  AuthProvidersManageScope,
  type EnvironmentId,
  type ProviderInstanceId,
  type ProviderRulesState,
} from "@concordia/contracts";
import { T, useGT, useMessages, Var } from "gt-react";

import { useEnvironmentScope } from "../../state/session";
import { SettingsRow } from "../settings/settingsLayout";
import { Button } from "../ui/button";
import { awaitsTrust, rulesStateLabel } from "./rules.logic";
import { openRulesReview } from "./rulesReviewStore";
import {
  useAccountRules,
  useAccountRulesProgram,
  useAccountsAwaitingTrust,
} from "./useAccountRules";

/** Whether an account's rules are on, on its card in Settings. */
export function RulesRow({
  environmentId,
  instanceId,
  providerLabel,
}: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly providerLabel: string;
}) {
  const m = useMessages();
  const state = useAccountRules(environmentId, instanceId);
  const awaiting = useAccountsAwaitingTrust(environmentId);
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const rulesProgram = useAccountRulesProgram(environmentId, instanceId);
  const description = useRulesDescription(state, providerLabel, rulesProgram);
  if (state === null) return null;
  const review = () => openRulesReview(environmentId, [instanceId]);
  return (
    <SettingsRow
      title={rulesStateLabel(state, m)}
      description={description}
      control={
        canManage ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {awaitsTrust(state) && awaiting.length > 1 ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => openRulesReview(environmentId, awaiting)}
              >
                <T>
                  Review all (<Var>{awaiting.length}</Var>)
                </T>
              </Button>
            ) : null}
            {state === "on" ? (
              <Button size="sm" variant="outline" onClick={review}>
                <T>Show hooks</T>
              </Button>
            ) : state === "none" ? (
              <Button size="sm" variant="outline" onClick={review}>
                <T>Turn on rules</T>
              </Button>
            ) : (
              <Button size="sm" onClick={review}>
                <T context="look at an account's hooks">Review</T>
              </Button>
            )}
          </div>
        ) : null
      }
    />
  );
}

function useRulesDescription(
  state: ProviderRulesState | null,
  provider: string,
  rules: string,
): string {
  const gt = useGT();
  switch (state) {
    case "on":
      return gt`Chats with this account follow ${{ rules }}'s rules.`;
    case "untrusted":
      return gt`${{ rules }}'s hooks are installed, but ${{ provider }} skips them until you trust them.`;
    case "changed":
      return gt`${{ provider }} skips the changed hooks until you trust them again.`;
    case "off":
      return gt`${{ rules }}'s hooks are in this account, but none of them takes effect.`;
    case "partial":
      return gt`${{ provider }} runs some of ${{ rules }}'s hooks. The others are turned off.`;
    case "incomplete":
      return gt`The installed ${{ rules }} has hooks that are not in this account.`;
    case "unknown":
      return gt`${{ rules }}'s hooks are in this account. Whether they run could not be checked.`;
    case "none":
    case null:
      return gt`${{ rules }} is not turned on for this account.`;
  }
}
