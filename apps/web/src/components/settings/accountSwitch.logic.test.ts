import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerSettings,
} from "@concordia/contracts";
import { DEFAULT_SERVER_SETTINGS } from "@concordia/contracts/settings";
import { accountSwitchEnabled, accountSwitchOrderFor } from "@concordia/shared/accountSwitch";
import { describe, expect, it } from "vite-plus/test";

import {
  accountsOutsideOrder,
  accountSwitchLists,
  moveInOrder,
  removeFromOrder,
} from "./accountSwitch.logic";

const claude = ProviderDriverKind.make("claudeAgent");
const codex = ProviderDriverKind.make("codex");
const id = (value: string) => ProviderInstanceId.make(value);
const settings = (order: ServerSettings["accountSwitchOrder"]): ServerSettings => ({
  ...DEFAULT_SERVER_SETTINGS,
  providerInstances: {
    [id("home")]: { driver: claude, enabled: true },
    [id("work")]: { driver: claude, enabled: true },
    [id("gpt")]: { driver: codex, enabled: true },
    [id("off")]: { driver: claude, enabled: false },
  },
  accountSwitchOrder: order,
});
const signedOut: ReadonlyArray<ServerProvider> = [];

describe("account switch order", () => {
  it("puts accounts of the same provider first until the order says otherwise", () => {
    const saved = settings({ [claude]: [id("home"), id("work")], [codex]: [id("gpt")] });
    expect(accountSwitchOrderFor(saved, claude)).toEqual(["home", "work", "gpt"]);
    expect(accountSwitchOrderFor(saved, codex)).toEqual(["gpt", "home", "work"]);

    const moved = settings(moveInOrder(saved, claude, id("gpt"), -2));
    expect(accountSwitchOrderFor(moved, claude)).toEqual(["gpt", "home", "work"]);
    expect(accountSwitchOrderFor(moved, codex)).toEqual(["gpt", "home", "work"]);
  });

  it("takes a removed account out of every list and offers it again", () => {
    const saved = settings({ [claude]: [id("gpt"), id("home")], [codex]: [id("gpt")] });
    const without = settings(removeFromOrder(saved, id("gpt")));
    expect(accountSwitchLists(without, signedOut, 0).map(({ driver }) => driver)).toEqual([claude]);
    expect(
      accountsOutsideOrder(without, signedOut, 0).map(({ instanceId }) => instanceId),
    ).toContain("gpt");

    // An order nobody has changed holds every account, so taking one out has to be saved.
    expect(accountSwitchOrderFor(settings({}), claude)).toEqual([
      "claudeAgent",
      "home",
      "work",
      "codex",
      "gpt",
    ]);
    const chosen = settings(removeFromOrder(settings({}), id("gpt")));
    expect(accountSwitchOrderFor(chosen, codex)).not.toContain("gpt");
  });

  it("is on by default only with two accounts that are turned on, and then follows the owner", () => {
    expect(accountSwitchEnabled(settings({ [claude]: [id("home")], [codex]: [] }))).toBe(false);
    expect(accountSwitchEnabled(settings({ [claude]: [id("home"), id("off")], [codex]: [] }))).toBe(
      false,
    );
    const two = settings({ [claude]: [id("home")], [codex]: [id("gpt")] });
    expect(accountSwitchEnabled(two)).toBe(true);
    expect(accountSwitchEnabled({ ...two, accountSwitchAtLimit: false })).toBe(false);
  });
});
