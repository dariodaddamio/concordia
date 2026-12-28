import type { ServerDirectEndpoint } from "@concordia/contracts";

import { isLocalLoopbackHost, isWildcardHost, normalizeHostname } from "./hostClassification.ts";
import { DEFAULT_HOSTED_APP_URL, parseUrl } from "./url.ts";

/** The hosted app a build or server names, or null for the stand-in, which opens nowhere. */
export function configuredHostedOrigin(value: string | undefined): string | null {
  const url = parseUrl(value?.trim() ?? "");
  return url === null || url.origin === DEFAULT_HOSTED_APP_URL ? null : url.origin;
}

function originOthersReach(value: string): string | null {
  const url = parseUrl(value);
  if (url === null || (url.protocol !== "http:" && url.protocol !== "https:")) return null;
  const host = normalizeHostname(url.hostname);
  // Every `.localhost` name resolves to loopback (RFC 6761).
  const local = isLocalLoopbackHost(host) || isWildcardHost(host) || host.endsWith(".localhost");
  return local ? null : url.origin;
}

/**
 * The origin a shared link can use: the first candidate other devices reach, so list the address
 * in use first. Null when every one names only the machine that opens it.
 */
export function reachableOrigin(
  candidates: ReadonlyArray<string | null | undefined>,
): string | null {
  for (const candidate of candidates) {
    const origin = candidate ? originOthersReach(candidate) : null;
    if (origin !== null) return origin;
  }
  return null;
}

/** A server's advertised addresses, best first: Tailscale HTTPS, then tailnet, then LAN. */
export function advertisedAddresses(
  endpoints: ReadonlyArray<ServerDirectEndpoint> | undefined,
): ReadonlyArray<string> {
  const rank = (endpoint: ServerDirectEndpoint) =>
    (endpoint.httpBaseUrl.startsWith("https:") ? 0 : 2) + (endpoint.kind === "tailnet" ? 0 : 1);
  return [...(endpoints ?? [])]
    .sort((left, right) => rank(left) - rank(right))
    .map((endpoint) => endpoint.httpBaseUrl);
}
