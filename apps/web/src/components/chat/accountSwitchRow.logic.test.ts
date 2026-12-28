import {
  DEFAULT_SERVER_SETTINGS,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  type ServerProvider,
} from "@concordia/contracts";
import { expect, it } from "vite-plus/test";

import { switchRowChoices } from "./accountSwitchRow.logic";

const claude = ProviderInstanceId.make("claudeAgent");
const codex = ProviderInstanceId.make("codex");
const checkedAt = "2026-12-25T00:00:00.000Z";
const accountSwitch = {
  ofRunId: RunId.make("run"),
  fromInstanceId: claude,
  toInstanceId: codex,
  fromLabel: "Claude Work",
  toLabel: "Codex",
  toModel: "GPT Sol",
  resetAt: null,
  usedInstanceIds: [claude],
};
const home = { modelSelection: { instanceId: claude, model: "opus" }, resetAt: null };
const thread = {
  modelSelection: { instanceId: codex, model: "sol" },
  accountRouting: { latest: accountSwitch, home },
};
const provider = (extraUsage: boolean): ServerProvider => ({
  instanceId: claude,
  driver: ProviderDriverKind.make("claudeAgent"),
  enabled: true,
  installed: true,
  version: "1.0.0",
  status: "ready",
  auth: { status: "authenticated", billing: "subscription" },
  usageLimits: { checkedAt, windows: [], extraUsage },
  checkedAt,
  models: [],
  slashCommands: [],
  skills: [],
});

it("offers the way back on the row of a switch, but never promises one that costs extra", () => {
  const choices = (
    extraUsage: boolean,
    accountSwitchAtLimit: boolean | null = null,
    goBack = false,
  ) =>
    switchRowChoices(
      accountSwitch,
      { ...thread, accountRouting: { ...thread.accountRouting, goBack } },
      {
        settings: { ...DEFAULT_SERVER_SETTINGS, accountSwitchAtLimit },
        providers: [provider(extraUsage)],
      },
    );
  expect(choices(false)).toEqual({ account: "Claude Work", canGoBack: true, goesBack: false });
  expect(choices(false, null, true)).toMatchObject({ goesBack: true });
  expect(choices(true, null, true)).toMatchObject({ canGoBack: false, goesBack: false });
  // With switching turned off the chat goes nowhere by itself, so there is nothing to change.
  expect(choices(false, false, true)).toBeNull();
});
