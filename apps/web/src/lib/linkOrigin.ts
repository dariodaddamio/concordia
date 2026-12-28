import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ServerDirectEndpoint } from "@concordia/contracts";
import {
  advertisedAddresses,
  configuredHostedOrigin,
  reachableOrigin,
} from "@concordia/shared/shareLinks";
import * as Option from "effect/Option";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { environmentServerConfigsAtom } from "../state/server";
import { readPreparedConnection, usePreparedConnection } from "../state/session";

function linkOrigin(input: {
  readonly isPrimary: boolean;
  readonly httpBaseUrl: string | undefined;
  readonly directEndpoints: ReadonlyArray<ServerDirectEndpoint> | undefined;
}): string | null {
  return (
    configuredHostedOrigin(import.meta.env.VITE_HOSTED_APP_URL) ??
    reachableOrigin([
      input.isPrimary ? window.location.href : null,
      input.httpBaseUrl,
      ...advertisedAddresses(input.directEndpoints),
    ])
  );
}

/**
 * The address a link to something on `environmentId` can be shared with: a real hosted app, the
 * address this browser uses, or one the server advertises. Null when none reaches another device.
 */
export function readLinkOrigin(environmentId: EnvironmentId): string | null {
  return linkOrigin({
    isPrimary: environmentId === appAtomRegistry.get(primaryEnvironmentIdAtom),
    httpBaseUrl: readPreparedConnection(environmentId)?.httpBaseUrl,
    directEndpoints: appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId)
      ?.directEndpoints,
  });
}

export function useLinkOrigin(environmentId: EnvironmentId | null): string | null {
  const primaryId = useAtomValue(primaryEnvironmentIdAtom);
  const directEndpoints = useAtomValue(environmentServerConfigsAtom, (configs) =>
    environmentId === null ? undefined : configs.get(environmentId)?.directEndpoints,
  );
  const connection = usePreparedConnection(environmentId);
  return linkOrigin({
    isPrimary: environmentId === primaryId,
    httpBaseUrl: Option.getOrUndefined(connection)?.httpBaseUrl,
    directEndpoints,
  });
}

/** Every address a connected environment serves Concordia on, to open its links in the app. */
export function readAppOrigins(): ReadonlyArray<string> {
  return [...appAtomRegistry.get(environmentServerConfigsAtom)].flatMap(
    ([environmentId, config]) => {
      const connection = readPreparedConnection(environmentId);
      return [
        ...(connection ? [connection.httpBaseUrl] : []),
        ...advertisedAddresses(config.directEndpoints),
      ];
    },
  );
}
