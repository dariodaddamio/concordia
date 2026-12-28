import type {
  AdvertisedEndpoint,
  AuthEnvironmentScope,
  AuthGrantScope,
  DesktopTailscaleSetup,
  EnvironmentId,
  ServerAuthPolicy,
  ServerDirectEndpoint,
} from "@concordia/contracts";
import { isTailnetHost } from "@concordia/shared/hostClassification";

import {
  isQrShareableEndpoint,
  isTailscaleHttpsEndpoint,
  resolveAdvertisedEndpointPairingUrl,
  resolveCurrentOriginPairingUrl,
  selectPairingEndpoint,
  standardPairingScopes,
  visibleDesktopEndpoints,
} from "../settings/ConnectionsSettings.logic";
import { resolveDesktopPairingUrl } from "../settings/pairingUrls";

export interface PhoneAddress {
  readonly pairingUrl: (credential: string) => string;
  readonly needsTailscale: boolean;
  readonly needsSameNetwork: boolean;
}

/** What the desktop app knows about its own server, or null where only the server can say. */
export interface DesktopAddresses {
  readonly endpoints: ReadonlyArray<AdvertisedEndpoint>;
  readonly isNetworkAccessible: boolean;
}

function fromDesktop(
  desktop: DesktopAddresses,
  defaultEndpointKey: string | null,
): PhoneAddress | null {
  const reachable = visibleDesktopEndpoints(
    desktop.endpoints,
    desktop.isNetworkAccessible,
  ).all.filter(isQrShareableEndpoint);
  const endpoint =
    reachable.find(isTailscaleHttpsEndpoint) ??
    selectPairingEndpoint(reachable, defaultEndpointKey);
  return endpoint
    ? {
        pairingUrl: (credential) => resolveAdvertisedEndpointPairingUrl(endpoint, credential),
        needsTailscale: endpoint.provider.id === "tailscale",
        needsSameNetwork: endpoint.reachability === "lan",
      }
    : null;
}

function fromServer(
  directEndpoints: ReadonlyArray<ServerDirectEndpoint>,
  currentHref: string,
): PhoneAddress | null {
  const page = new URL(currentHref);
  const currentOrigin: PhoneAddress | null =
    resolveCurrentOriginPairingUrl("probe", currentHref) === null
      ? null
      : {
          pairingUrl: (credential) => resolveCurrentOriginPairingUrl(credential, currentHref)!,
          needsTailscale: isTailnetHost(page.hostname),
          needsSameNetwork: false,
        };
  const direct = (matches: (endpoint: ServerDirectEndpoint) => boolean): PhoneAddress | null => {
    const endpoint = directEndpoints.find(matches);
    return endpoint
      ? {
          pairingUrl: (credential) => resolveDesktopPairingUrl(endpoint.httpBaseUrl, credential),
          needsTailscale: endpoint.kind === "tailnet",
          needsSameNetwork: endpoint.kind === "lan",
        }
      : null;
  };
  return (
    (page.protocol === "https:" && isTailnetHost(page.hostname) ? currentOrigin : null) ??
    direct(
      (endpoint) => endpoint.kind === "tailnet" && endpoint.httpBaseUrl.startsWith("https:"),
    ) ??
    currentOrigin ??
    direct((endpoint) => endpoint.kind === "tailnet") ??
    direct(() => true)
  );
}

/** The address a phone should open, Tailscale HTTPS first; null when no phone can reach any. */
export function resolvePhoneAddress(input: {
  readonly desktop: DesktopAddresses | null;
  readonly defaultEndpointKey: string | null;
  readonly directEndpoints: ReadonlyArray<ServerDirectEndpoint>;
  readonly currentHref: string;
}): PhoneAddress | null {
  return input.desktop
    ? fromDesktop(input.desktop, input.defaultEndpointKey)
    : fromServer(input.directEndpoints, input.currentHref);
}

/** What the person picked in the popover so far. */
export type PhoneSetupChoice = "start" | "network" | "tailscale";

export type PhoneSetupScreen =
  | "choose"
  | "network"
  | "install-tailscale"
  | "tailscale-ready"
  | "tailscale-no-answer"
  | Extract<
      DesktopTailscaleSetup,
      "not-connected" | "unreadable" | "no-dns-name" | "https-off" | "no-operator"
    >;

/** The next step towards an address, where this desktop app can change its own server. */
export function phoneSetupScreen(input: {
  readonly tailscale: DesktopTailscaleSetup;
  readonly serveEnabled: boolean;
  readonly choice: PhoneSetupChoice;
}): PhoneSetupScreen {
  if (input.choice === "network") return "network";
  switch (input.tailscale) {
    case "not-found":
    case "unchecked":
      return input.choice === "tailscale" ? "install-tailscale" : "choose";
    case "ready":
      return input.serveEnabled ? "tailscale-no-answer" : "tailscale-ready";
    default:
      return input.tailscale;
  }
}

/** Who can open this server for a phone when this client cannot. */
export type PhoneSetupOwner = "administrator" | "desktop-app" | "someone-allowed" | "command-line";

export function phoneSetupOwner(input: {
  readonly managedDenial: string | undefined;
  readonly isDesktopApp: boolean;
  readonly authPolicy: ServerAuthPolicy | null;
}): PhoneSetupOwner {
  if (input.managedDenial !== undefined) return "administrator";
  if (input.isDesktopApp) return "someone-allowed";
  return input.authPolicy === "desktop-managed-local" ? "desktop-app" : "command-line";
}

export interface PhoneConnectAccess {
  readonly environmentId: EnvironmentId;
  readonly scopes: ReadonlyArray<AuthGrantScope>;
  /** Why an administrator lets no phone in. The popover then says so instead of making a link. */
  readonly managedDenial: string | undefined;
}

/** What the phone button would pair with, or null where it must not be offered. */
export function resolvePhoneConnectAccess(input: {
  readonly environmentId: EnvironmentId | null;
  readonly canWriteAccess: boolean;
  readonly managedDenial: string | undefined;
  readonly isPhoneScreen: boolean;
  readonly sessionScopes: ReadonlyArray<AuthEnvironmentScope>;
}): PhoneConnectAccess | null {
  const scopes = standardPairingScopes(input.sessionScopes);
  return input.environmentId !== null &&
    input.canWriteAccess &&
    !input.isPhoneScreen &&
    scopes.length > 0
    ? { environmentId: input.environmentId, scopes, managedDenial: input.managedDenial }
    : null;
}
