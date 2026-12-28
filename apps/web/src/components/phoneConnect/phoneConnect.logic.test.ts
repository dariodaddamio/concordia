import { AuthStandardClientScopes, EnvironmentId } from "@concordia/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  phoneSetupOwner,
  phoneSetupScreen,
  resolvePhoneAddress,
  resolvePhoneConnectAccess,
} from "./phoneConnect.logic";

const allowed = {
  environmentId: EnvironmentId.make("local"),
  canWriteAccess: true,
  managedDenial: undefined,
  isPhoneScreen: false,
  sessionScopes: AuthStandardClientScopes,
};

describe("resolvePhoneConnectAccess", () => {
  it("offers the button only to someone who may create pairing links", () => {
    expect(resolvePhoneConnectAccess(allowed)).not.toBeNull();
    expect(resolvePhoneConnectAccess({ ...allowed, canWriteAccess: false })).toBeNull();
  });
});

describe("phoneSetupScreen", () => {
  it.each([
    // Never says that Tailscale is missing where it did not look.
    ["unchecked", false, "start", "choose"],
    ["not-found", false, "tailscale", "install-tailscale"],
    ["ready", false, "tailscale", "tailscale-ready"],
    // Turning on what is on already would restart for nothing.
    ["ready", true, "start", "tailscale-no-answer"],
    ["https-off", true, "start", "https-off"],
    ["https-off", false, "network", "network"],
  ] as const)("%s, Serve on: %s, picked %s", (tailscale, serveEnabled, choice, screen) => {
    expect(phoneSetupScreen({ tailscale, serveEnabled, choice })).toBe(screen);
  });

  it("names the administrator before anyone else", () => {
    expect(
      phoneSetupOwner({ managedDenial: "Managed.", isDesktopApp: true, authPolicy: null }),
    ).toBe("administrator");
  });
});

describe("resolvePhoneAddress", () => {
  it("never offers a loopback page as the address for a phone", () => {
    expect(
      resolvePhoneAddress({
        desktop: null,
        defaultEndpointKey: null,
        directEndpoints: [],
        currentHref: "http://localhost:3873/",
      }),
    ).toBeNull();
  });
});
