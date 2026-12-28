import { managedCapabilityDenial } from "@concordia/client-runtime/contract-labels";
import { AuthAccessWriteScope } from "@concordia/contracts";

import { useMessages } from "gt-react";

import { useMediaQuery } from "../../hooks/useMediaQuery";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { usePrimaryManagedPolicy } from "../../state/managedPolicy";
import { useEnvironmentScope, useEnvironmentSessionState } from "../../state/session";
import { sessionPermissions } from "../settings/ConnectionsSettings.logic";
import { type PhoneConnectAccess, resolvePhoneConnectAccess } from "./phoneConnect.logic";

export function usePhoneConnectAccess(): PhoneConnectAccess | null {
  const m = useMessages();
  const environmentId = usePrimaryEnvironmentId();
  const canWriteAccess = useEnvironmentScope(environmentId, AuthAccessWriteScope);
  const session = useEnvironmentSessionState(environmentId);
  const managedDenial = managedCapabilityDenial(usePrimaryManagedPolicy(), "remoteClients", m);
  const isPhoneScreen = useMediaQuery("max-sm");
  return resolvePhoneConnectAccess({
    environmentId,
    canWriteAccess,
    managedDenial,
    isPhoneScreen,
    sessionScopes: sessionPermissions(session.data),
  });
}
