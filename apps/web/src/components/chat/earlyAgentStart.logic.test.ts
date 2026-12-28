import { describe, expect, it } from "vite-plus/test";

import { isTypingKey, shouldAskForAgent, type TypingKeyEvent } from "./earlyAgentStart.logic";

const key = (
  name: string,
  { altGraph = false, ...event }: Partial<TypingKeyEvent> & { altGraph?: boolean } = {},
): TypingKeyEvent => ({
  isTrusted: true,
  key: name,
  keyCode: 0,
  isComposing: false,
  ctrlKey: false,
  altKey: false,
  metaKey: false,
  getModifierState: (modifier) => modifier === "AltGraph" && altGraph,
  ...event,
});

describe("starting the agent on typing", () => {
  it.each([
    ["a letter", key("a"), true],
    ["AltGr on Windows", key("@", { ctrlKey: true, altKey: true, altGraph: true }), true],
    ["an input method", key("Process", { keyCode: 229 }), true],
    ["a script", key("a", { isTrusted: false }), false],
    ["a paste", key("v", { ctrlKey: true }), false],
    ["moving the cursor", key("ArrowLeft"), false],
  ])("counts %s: %s", (_name, event, expected) => {
    expect(isTypingKey(event)).toBe(expected);
  });

  it("asks once per chat, and again only while typing goes on for long", () => {
    const first = { threadKey: "a", at: 0 };
    expect(shouldAskForAgent(null, first)).toBe(true);
    expect(shouldAskForAgent(first, { threadKey: "a", at: 59_999 })).toBe(false);
    expect(shouldAskForAgent(first, { threadKey: "a", at: 60_000 })).toBe(true);
    expect(shouldAskForAgent(first, { threadKey: "b", at: 1 })).toBe(true);
  });
});
