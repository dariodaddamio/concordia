import {
  type FoundAccount,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@concordia/contracts";
import { describe, expect, it } from "vite-plus/test";

import { countFoundAccounts, foundAccountRows, newAccountName } from "./foundAccounts.logic";

const codex = ProviderDriverKind.make("codex");
const first = ProviderInstanceId.make("codex");
const work = ProviderInstanceId.make("codex_work");
const off = ProviderInstanceId.make("codex_off");

const account = (id: string, patch: Partial<FoundAccount> = {}): FoundAccount => ({
  id,
  driver: codex,
  folder: `/home/sam/${id}`,
  linkedFrom: [],
  problem: null,
  inConcordia: false,
  usedBy: [],
  signIn: { status: "signedOut" },
  lastUsedAt: null,
  size: { bytes: 1, complete: true },
  keepReason: null,
  ...patch,
});
const provider = {
  instanceId: first,
  driver: codex,
  installed: true,
  status: "ready",
  auth: { status: "authenticated", email: "Sam@example.org" },
} as ServerProvider;

describe("foundAccountRows", () => {
  const rows = foundAccountRows(
    [
      account("first", { usedBy: [first], signIn: { status: "concordia" } }),
      account("same", { signIn: { status: "unchecked" } }),
      account("off", {
        usedBy: [off],
        signIn: { status: "signedIn", email: "work@example.org" },
      }),
      account("open", { usedBy: [work], signIn: { status: "concordia" } }),
      account("link", { problem: "linkedElsewhere", signIn: { status: "failed" } }),
    ],
    {
      [off]: { driver: codex, enabled: false, displayName: "Work" },
      [work]: { driver: codex, accountSetup: "open" },
    },
    [provider],
    { same: { status: "signedIn", email: "sam@example.org" } },
  );

  it("tells apart what Concordia uses, and the same email in any letter case", () => {
    expect(rows.map(({ use, sameEmail }) => [use, sameEmail])).toEqual([
      ["used", true],
      ["unused", true],
      ["off", false],
      ["unfinished", false],
      ["unused", false],
    ]);
    // Only an added account has a way out; the first one has its switch.
    expect(rows.map((row) => row.canStopUsing)).toEqual([false, false, true, true, false]);
  });

  it("counts accounts, not links to somewhere else", () => {
    expect(countFoundAccounts(rows)).toEqual({ total: 4, unused: 2 });
  });

  it("names an account without giving its email away", () => {
    expect(newAccountName(rows[1]!, rows)).toBe("sa••@ex••.org");
    expect(newAccountName({ ...rows[1]!, email: null }, rows)).toBe("Codex 2");
    const named = { ...rows[1]!, account: account("x", { folder: "C:\\Users\\sam\\.codex-work" }) };
    // Another account has the name of the folder already.
    expect(newAccountName(named, rows)).toBe("Work 2");
  });

  it("offers every account under a name of its own, by the number of its folder", () => {
    const unused = foundAccountRows(
      ["elsewhere", ".codex-2", ".codex-3"].map((folder) =>
        account(folder, { signIn: { status: "unchecked" } }),
      ),
      {},
      [],
    );
    const names = unused.map((row) => newAccountName(row, unused));
    expect(names).toEqual(["Codex 2", "Codex 3", "Codex 4"]);
    const numbered = unused.slice(1);
    expect(numbered.map((row) => newAccountName(row, numbered))).toEqual(["Codex 2", "Codex 3"]);
  });
});
