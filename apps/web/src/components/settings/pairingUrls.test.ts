import type { AdvertisedEndpoint } from "@concordia/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { resolveAdvertisedEndpointPairingUrl } from "./ConnectionsSettings.logic";
import { resolveDesktopPairingUrl, resolveHostedPairingUrl } from "./pairingUrls";

describe("settings pairing URL helpers", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("uses direct backend pairing URLs for HTTP endpoints", () => {
    expect(resolveHostedPairingUrl("http://192.168.1.44:3773", "PAIRCODE")).toBeNull();
    expect(resolveDesktopPairingUrl("http://192.168.1.44:3773", "PAIRCODE")).toBe(
      "http://192.168.1.44:3773/pair#token=PAIRCODE",
    );
  });

  it("uses hosted pairing URLs for HTTPS endpoints", () => {
    vi.stubEnv("VITE_HOSTED_APP_URL", "https://preview.t3.codes");

    expect(resolveHostedPairingUrl("https://host.tailnet.example.ts.net:3773", "PAIRCODE")).toBe(
      "https://preview.t3.codes/pair?host=https%3A%2F%2Fhost.tailnet.example.ts.net%3A3773#token=PAIRCODE",
    );
  });

  // regression: the phone's QR code led to 127.0.0.1, which is the phone itself
  it("sends another device straight to the server when no hosted app is set", () => {
    vi.stubEnv("VITE_HOSTED_APP_URL", "");
    const endpoint = {
      httpBaseUrl: "https://laptop.tailnet.example.ts.net:8443/",
      compatibility: { hostedHttpsApp: "compatible" },
    } as AdvertisedEndpoint;

    expect(resolveAdvertisedEndpointPairingUrl(endpoint, "PAIRCODE")).toBe(
      "https://laptop.tailnet.example.ts.net:8443/pair#token=PAIRCODE",
    );
  });
});
