import {
  type ProviderHook,
  ProviderInstanceId,
  type ProviderRulesReport,
} from "@concordia/contracts";
import { describe, expect, it } from "vite-plus/test";

import { nextReview, readableCommand } from "./rules.logic";

const report = (name: string, patch: Partial<ProviderHook> = {}): ProviderRulesReport => ({
  instanceId: ProviderInstanceId.make(name),
  state: "untrusted",
  asksForTrust: true,
  program: { name: "Rulebook", installed: true, version: "1.0.0", complete: true },
  hooks: [
    {
      id: `/${name}/hooks.json:stop:0:0`,
      hash: "same",
      owner: "rules",
      event: "stop",
      matcher: null,
      command: "rulebook hook codex stop",
      async: false,
      timeoutSeconds: 30,
      statusMessage: null,
      contextLimitTokens: null,
      undisclosed: null,
      file: `/${name}/hooks.json`,
      trust: "new",
      enabled: true,
      ...patch,
    },
  ],
  unlisted: null,
  warnings: [],
});
const names = (reports: ReadonlyArray<ProviderRulesReport>) =>
  reports.map(({ instanceId }) => String(instanceId));

describe("reviewing several accounts", () => {
  it("puts accounts on one screen only when a person would read the same hooks", () => {
    const reports = [
      report("a"),
      report("b", { timeoutSeconds: 31 }),
      report("c"),
      report("d", { trust: "trusted" }),
      report("e", { command: "rulebook hook codex other" }),
      report("f", { async: true }),
      // A difference that only the provider knows of.
      report("g", { hash: "other" }),
    ];
    expect(names(nextReview(reports, new Set()))).toEqual(["a", "c"]);
    const skipped = new Set(["a", "c"].map((name) => ProviderInstanceId.make(name)));
    expect(names(nextReview(reports, skipped))).toEqual(["b"]);
  });
});

describe("showing a command", () => {
  it("writes out characters that would hide or reorder it", () => {
    expect(readableCommand("run\u202e safe\u200b\r\nnext")).toBe(
      "run\\u{202e} safe\\u{200b}\\u{000d}\\u{000a}\nnext",
    );
  });

  it("never shows two different commands the same way", () => {
    const lookAlikes = [
      ...["", "\ufe0f", "\u{e0100}", "\u034f", "\u3164", "\u200b", "\\u{200b}"].map(
        (hidden) => `/home/me/bin/check${hidden}.sh`,
      ),
      ...[" ", "\u00a0", "\u2003", "  "].map((space) => `rm${space}notes`),
      "rm notes ",
      "rm n\u043etes",
      "rm not\u00e9s",
      "rm note\u0301s",
    ];
    const shown = lookAlikes.map(readableCommand);
    expect(new Set(shown).size).toBe(lookAlikes.length);
    // Printable ASCII, and no space where it cannot be seen.
    for (const text of shown) expect(text).toMatch(/^[!-~]+(?: [!-~]+)*$/);
  });
});
