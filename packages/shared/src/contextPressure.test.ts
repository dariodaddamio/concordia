import { ProviderDriverKind } from "@concordia/contracts";
import { assert, describe, it } from "@effect/vitest";

import { contextIsFull, contextIsUrgent, freshSessionTokens } from "./contextPressure.ts";

const claude = ProviderDriverKind.make("claudeAgent");
const codex = ProviderDriverKind.make("codex");

describe("context pressure", () => {
  it.each([
    { percent: 40, maxTokens: 200_000 },
    { percent: 80, maxTokens: 200_000 },
    { percent: 90, maxTokens: 200_000 },
    { percent: 40, maxTokens: 1_000_000 },
    { percent: 90, maxTokens: 1_000_000 },
  ])(
    "starts at $percent% of $maxTokens tokens and ends work only at 92%",
    ({ percent, maxTokens }) => {
      const at = (share: number) => ({ usedTokens: maxTokens * share, maxTokens });
      const start = { percent, driver: claude };
      assert.isFalse(contextIsFull(at(percent / 100 - 0.01), start));
      assert.isTrue(contextIsFull(at(percent / 100), start));
      assert.isFalse(contextIsUrgent(at(0.91)));
      assert.isTrue(contextIsUrgent(at(0.92)));
    },
  );

  it("starts before a provider compacts by itself, unless the chosen point comes first", () => {
    const window = { maxTokens: 200_000 };
    const claudeCompacts = { ...window, autoCompactThreshold: 167_000 };
    assert.equal(freshSessionTokens(claudeCompacts, { percent: 90, driver: claude }), 150_300);
    assert.equal(freshSessionTokens(claudeCompacts, { percent: 40, driver: claude }), 80_000);
    assert.equal(freshSessionTokens(window, { percent: 90, driver: codex }), 162_000);
    assert.equal(freshSessionTokens(window, { percent: 80, driver: codex }), 160_000);
  });
});
