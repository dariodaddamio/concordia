import { useAtomValue } from "@effect/atom-react";
import { resolveProviderInstanceDisplayName } from "@concordia/client-runtime/state/provider-instance-display";
import { part, plural, useGT } from "gt-react";
import { useState } from "react";

import { useEnvironments } from "../../state/environments";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { Dialog } from "../ui/dialog";
import { WizardHeader, WizardPopup } from "../ui/wizard";
import { RulesReview } from "./RulesReview";
import { closeRulesReview, useRulesReviewRequest } from "./rulesReviewStore";

export function RulesReviewDialog() {
  const request = useRulesReviewRequest((state) => state.request);
  if (request === null) return null;
  return <OpenReview key={request.key} request={request} />;
}

function OpenReview({
  request,
}: {
  readonly request: NonNullable<ReturnType<typeof useRulesReviewRequest.getState>["request"]>;
}) {
  const gt = useGT();
  const { environments } = useEnvironments();
  const { environmentId, instanceIds } = request;
  const device =
    environments.find((environment) => environment.environmentId === environmentId)?.label ??
    gt`this device`;
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  // As they were when the review opened: an account that is settled must not leave the list.
  const [accounts] = useState(() =>
    instanceIds.flatMap((instanceId) => {
      const provider = providers.find((candidate) => candidate.instanceId === instanceId);
      return provider
        ? [
            {
              instanceId,
              driver: provider.driver,
              name: resolveProviderInstanceDisplayName(provider),
            },
          ]
        : [];
    }),
  );
  const close = () => closeRulesReview(request.key);
  const count = accounts.length;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <WizardPopup>
        <WizardHeader
          title={
            accounts[0] && count === 1
              ? gt`Rules for ${{ account: accounts[0].name }}`
              : gt`Rules for ${plural({ count }, { one: part`${{ count }} account`, other: part`${{ count }} accounts` })}`
          }
          description={gt`On ${{ environment: device }}`}
        />
        <RulesReview
          environmentId={environmentId}
          environmentLabel={device}
          accounts={accounts}
          skipLabel={gt`Not now`}
          onClose={close}
        />
      </WizardPopup>
    </Dialog>
  );
}
