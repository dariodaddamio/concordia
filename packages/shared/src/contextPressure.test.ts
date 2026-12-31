import { NodeId, ProviderDriverKind, ProviderThreadId, RunAttemptId } from "@concordia/contracts";
import { assert, describe, it } from "@effect/vitest";

import {
  contextIsFull,
  contextIsUrgent,
  freshSessionTokens,
  tokensAfterMove,
} from "./contextPressure.ts";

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
      const start = { percent, tokenLimit: null, driver: claude };
      assert.isFalse(contextIsFull(at(percent / 100 - 0.01), start));
      assert.isTrue(contextIsFull(at(percent / 100), start));
      assert.isFalse(contextIsUrgent(at(0.91)));
      assert.isTrue(contextIsUrgent(at(0.92)));
    },
  );

  it("starts before a provider compacts by itself, unless the chosen point comes first", () => {
    const window = { maxTokens: 200_000 };
    const claudeCompacts = { ...window, autoCompactThreshold: 167_000 };
    assert.equal(
      freshSessionTokens(claudeCompacts, { percent: 90, tokenLimit: null, driver: claude }),
      150_300,
    );
    assert.equal(
      freshSessionTokens(claudeCompacts, { percent: 40, tokenLimit: null, driver: claude }),
      80_000,
    );
    assert.equal(
      freshSessionTokens(window, { percent: 90, tokenLimit: null, driver: codex }),
      162_000,
    );
    assert.equal(
      freshSessionTokens(window, { percent: 80, tokenLimit: null, driver: codex }),
      160_000,
    );
  });

  it.each([
    { what: "the limit on a large window", maxTokens: 1_000_000, tokenLimit: 350_000, at: 350_000 },
    { what: "the percentage on a small one", maxTokens: 200_000, tokenLimit: 350_000, at: 160_000 },
    { what: "the percentage without a limit", maxTokens: 1_000_000, tokenLimit: null, at: 800_000 },
    { what: "the limit without a known window", tokenLimit: 350_000, at: 350_000 },
    { what: "nothing without either", tokenLimit: null, at: undefined },
  ])("starts at $what", ({ maxTokens, tokenLimit, at }) => {
    const usage = maxTokens === undefined ? {} : { maxTokens };
    assert.equal(freshSessionTokens(usage, { percent: 80, tokenLimit, driver: claude }), at);
  });

  it("does not start again right after a move, whatever the instructions and the map take", () => {
    const start = { percent: 80, tokenLimit: 150_000, driver: claude };
    const large = { maxTokens: 1_000_000 };
    const moved = { ...start, movedTokens: 160_000 };
    assert.isFalse(contextIsFull({ ...large, usedTokens: 160_000 }, moved));
    assert.isTrue(contextIsFull({ ...large, usedTokens: 210_000 }, moved));
    assert.isTrue(
      contextIsFull({ ...large, usedTokens: 150_000 }, { ...start, movedTokens: 70_000 }),
    );
    // The window stays the last word.
    assert.equal(freshSessionTokens({ maxTokens: 200_000 }, moved), 160_000);
  });

  it("measures a session after its first turn only if the chat moved to it", () => {
    const providerThreadId = ProviderThreadId.make("provider-thread");
    const session = (nativeId: string) => ({
      id: providerThreadId,
      nativeThreadRef: {
        driver: claude,
        nativeId,
        strength: "strong" as const,
      },
      contextUsage: null,
    });
    const turn = (ordinal: number, nativeThreadId: string, usedTokens: number) => ({
      attempt: {
        id: RunAttemptId.make(`attempt-${ordinal}`),
        rootNodeId: NodeId.make(`node-${ordinal}`),
        nativeThreadId,
      },
      turn: {
        providerThreadId,
        runAttemptId: RunAttemptId.make(`attempt-${ordinal}`),
        nodeId: NodeId.make(`node-${ordinal}`),
        ordinal,
        tokenUsage: { usedTokens, updatedAt: "2026-01-01T00:00:00.000Z" },
      },
    });
    const chat = (...turns: ReadonlyArray<ReturnType<typeof turn>>) => ({
      attempts: turns.map(({ attempt }) => attempt),
      providerTurns: turns.map((entry) => entry.turn),
    });
    const [first, second, third] = [
      turn(1, "old", 360_000),
      turn(2, "new", 90_000),
      turn(3, "new", 140_000),
    ];
    assert.equal(tokensAfterMove(chat(first, third, second), session("new")), 90_000);
    assert.isUndefined(tokensAfterMove(chat(second, third), session("new")));
  });
});
