import { AuthStandardClientScopes, EnvironmentId } from "@concordia/contracts";
import * as DateTime from "effect/DateTime";
import { StrictMode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { PhoneConnectPopover } from "./PhoneConnectButton";
import type { PhoneAddress } from "./phoneConnect.logic";
import { PhoneConnectPanelView } from "./PhoneConnectPanelView";
import {
  resetPhoneLink,
  resumePhoneConnectAfterStart,
  startPhoneSetup,
  takePhoneConnectResume,
  usePhoneSetupStore,
} from "./phoneConnectStore";
import { PhoneSetupView } from "./PhoneSetupView";

const tailscale: PhoneAddress = {
  pairingUrl: (credential) => `https://box.example.ts.net:8443/pair#token=${credential}`,
  needsTailscale: true,
  needsSameNetwork: false,
};

function ReadyForTailscale({
  ask,
  apply,
}: Pick<Parameters<typeof startPhoneSetup>[0], "ask" | "apply">) {
  return (
    <PhoneSetupView
      screen="tailscale-ready"
      canLookForTailscale
      step={usePhoneSetupStore((state) => state.step)}
      waiting={false}
      checking={false}
      unchanged={false}
      failure={null}
      onChoose={vi.fn()}
      onSetUp={(route) => void startPhoneSetup({ route, ask, apply })}
      onCheckAgain={vi.fn()}
      onOpenSettings={vi.fn()}
    />
  );
}

async function setup(
  address: PhoneAddress | null,
  restart: { readonly goAhead: boolean; readonly startsAgain?: boolean } = { goAhead: true },
) {
  resetPhoneLink();
  localStorage.clear();
  usePhoneSetupStore.setState({ resumed: false, step: "idle", failure: null });
  if (restart.startsAgain) {
    resumePhoneConnectAfterStart();
    takePhoneConnectResume();
  }
  const create = vi.fn(async () => ({
    id: "link-1",
    credential: "PAIRCODE",
    expiresAt: DateTime.makeUnsafe(Date.now() + 5 * 60_000),
  }));
  const ask = vi.fn(async () => restart.goAhead);
  const apply = vi.fn(async () => undefined);
  // Narrower than this is laid out as a phone.
  await page.viewport(1280, 800);
  const screen = await render(
    <StrictMode>
      <PhoneConnectPopover
        renderPanel={() => (
          <PhoneConnectPanelView
            environmentId={EnvironmentId.make("local")}
            scopes={AuthStandardClientScopes}
            address={address}
            addressPending={false}
            access={null}
            accessPending={false}
            deviceLabel="Phone"
            create={create}
            unreachable={<ReadyForTailscale ask={ask} apply={apply} />}
          />
        )}
      />
    </StrictMode>,
  );
  return { screen, create, ask, apply };
}

const button = () => page.getByRole("button", { name: "Connect your phone" });
const code = () => page.getByRole("img", { name: "QR code to open Concordia on your phone" });

describe("phone button", () => {
  it("makes one link on the first click and shows the same one when opened again", async () => {
    const { screen, create } = await setup(tailscale);
    await using _screen = screen;
    expect(create).not.toHaveBeenCalled();

    await button().click();
    await expect.element(code()).toBeVisible();
    await expect.element(page.getByText("Your phone needs Tailscale switched on.")).toBeVisible();
    await expect.element(page.getByText("Expires in 5m")).toBeVisible();

    await userEvent.keyboard("{Escape}");
    await expect.element(code()).not.toBeInTheDocument();
    await button().click();
    await expect.element(code()).toBeVisible();

    expect(create).toHaveBeenCalledTimes(1);
  });

  it("comes back with the code after the restart it asked for, without a click", async () => {
    {
      const { screen, create, apply } = await setup(null);
      await using _screen = screen;
      await button().click();
      await page.getByRole("button", { name: "Set up and restart" }).click();
      await vi.waitFor(() => expect(apply).toHaveBeenCalledTimes(1));
      expect(create).not.toHaveBeenCalled();
      // What the next start of the app reads.
      takePhoneConnectResume();
      expect(usePhoneSetupStore.getState().resumed).toBe(true);
    }
    const { screen } = await setup(tailscale, { goAhead: true, startsAgain: true });
    await using _screen = screen;
    await expect.element(code()).toBeVisible();

    await userEvent.keyboard("{Escape}");
    await expect.element(code()).not.toBeInTheDocument();
    takePhoneConnectResume();
    expect(usePhoneSetupStore.getState().resumed).toBe(false);
  });

  it("restarts nothing when the person says no", async () => {
    const { screen, ask, apply } = await setup(null, { goAhead: false });
    await using _screen = screen;

    await button().click();
    await page.getByRole("button", { name: "Set up and restart" }).click();
    await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
    await expect.element(page.getByRole("button", { name: "Set up and restart" })).toBeEnabled();

    expect(apply).not.toHaveBeenCalled();
    takePhoneConnectResume();
    expect(usePhoneSetupStore.getState().resumed).toBe(false);
  });
});
