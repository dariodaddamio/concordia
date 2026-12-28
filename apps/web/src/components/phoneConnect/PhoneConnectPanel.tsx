import { AuthAccessReadScope, AuthEnvironmentMaintainScope } from "@concordia/contracts";
import { useGT, useMessages } from "gt-react";

import { isLocalEnvironmentDisabled } from "../../localEnvironment";
import { authEnvironment, canCreatePairingLink } from "../../state/auth";
import { desktopNetworkAccessStateAtom } from "../../state/desktopNetworkAccess";
import { useEnvironment } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useUiStateStore } from "../../uiStateStore";
import { type PhoneConnectAccess, resolvePhoneAddress } from "./phoneConnect.logic";
import { PhoneConnectPanelView } from "./PhoneConnectPanelView";
import { PhoneSetup } from "./PhoneSetup";

/** The popover's content, fed by the app. */
export function PhoneConnectPanel({
  access: { environmentId, scopes, managedDenial },
  onLeave,
}: {
  readonly access: PhoneConnectAccess;
  readonly onLeave: () => void;
}) {
  const gt = useGT();
  const m = useMessages();

  const environment = useEnvironment(environmentId);
  const canReadAccess = useEnvironmentScope(environmentId, AuthAccessReadScope);
  const canMaintain = useEnvironmentScope(environmentId, AuthEnvironmentMaintainScope);
  const asksDesktop =
    window.desktopBridge !== undefined && canMaintain && !isLocalEnvironmentDisabled();
  const desktop = useEnvironmentQuery(asksDesktop ? desktopNetworkAccessStateAtom : null, m);
  const defaultEndpointKey = useUiStateStore((state) => state.defaultAdvertisedEndpointKey);
  const serverConfig = environment?.serverConfig ?? null;
  const addressPending =
    managedDenial === undefined &&
    (asksDesktop ? desktop.data === null && desktop.isPending : serverConfig === null);
  const address =
    addressPending || managedDenial !== undefined
      ? null
      : resolvePhoneAddress({
          desktop: asksDesktop
            ? {
                endpoints: desktop.data?.advertisedEndpoints ?? [],
                isNetworkAccessible:
                  desktop.data?.serverExposureState.mode === "network-accessible",
              }
            : null,
          defaultEndpointKey,
          directEndpoints: serverConfig?.directEndpoints ?? [],
          currentHref: window.location.href,
        });

  const accessChanges = useEnvironmentQuery(
    canReadAccess ? authEnvironment.accessChanges({ environmentId, input: null }) : null,
    m,
  );
  const snapshot = accessChanges.data?.type === "snapshot" ? accessChanges.data.payload : null;
  const sessionsKnown = !canReadAccess || snapshot !== null || accessChanges.error !== null;

  const createPairingCredential = useAtomCommand(authEnvironment.createPairingCredential, {
    reportFailure: false,
  });
  return (
    <PhoneConnectPanelView
      environmentId={environmentId}
      scopes={scopes}
      address={address}
      addressPending={addressPending}
      access={snapshot}
      accessPending={!sessionsKnown}
      deviceLabel={gt`Phone, from the QR button`}
      create={async (input) => {
        if (!canCreatePairingLink(environmentId, input.scopes)) return null;
        const result = await createPairingCredential({ environmentId, input });
        // A failure is neither logged nor shown: the panel only offers to try again.
        return result._tag === "Success" ? result.value : null;
      }}
      unreachable={
        <PhoneSetup
          environmentId={environmentId}
          managedDenial={managedDenial}
          desktop={asksDesktop ? desktop : null}
          onLeave={onLeave}
        />
      }
    />
  );
}
