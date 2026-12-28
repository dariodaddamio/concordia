import { describe, expect, it } from "vite-plus/test";

import { programTitle, shareComputer, stopReaches } from "./computerActivity.ts";

describe("computerActivity", () => {
  it("calls a program by the name people know, and by its own when it has none", () => {
    expect(
      ["chrome", "MSEDGE", "Blender", "constructor"].map((name) => programTitle(name, "linux")),
    ).toEqual(["Google Chrome", "Microsoft Edge", "Blender", "constructor"]);
  });

  it("offers no stop for what a stop does not reach", () => {
    const chat = { threadId: "website" as never, agent: "claude" };
    expect(stopReaches(chat, "idle")).toBe(true);
    // Only a terminal, or a command whose agent several chats share.
    expect(stopReaches({ ...chat, agent: null }, "idle")).toBe(false);
    expect(stopReaches({ ...chat, agent: null }, "working")).toBe(true);
    expect(stopReaches({ threadId: null, agent: "codex" }, "working")).toBe(false);
  });

  it.each([
    ["the rest goes to other programs", 1, 0.144, 0.16, [70, 14, 16], 51],
    ["listed programs were read a moment later", 0.45, 0.144, 0.16, [15, 14, 16], 0],
    ["our own part was read a moment later", 0.2, 0.3, 0.1, [0, 15, 5], 0],
  ])("splits the whole computer without a gap or a negative number: %s", (_, ...row) => {
    const [cpuUtilization, chat, concordia, [others, chats, itself], small] = row;
    const use = { memoryBytes: 0, processCount: 1 };
    const shares = shareComputer(
      {
        resources: { cpuUtilization } as never,
        chats: [{ ...use, cpuShare: chat } as never],
        concordia: { ...use, cpuShare: concordia },
        others: [
          { ...use, name: "searchindexer", cpuShare: 0.124 },
          { ...use, name: null, cpuShare: 0.069 },
          { ...use, name: "tiny", cpuShare: 0.009 },
        ],
        available: true,
        sampledAt: 0,
      },
      "cpu",
    );
    expect(shares.groups).toEqual({ others, chats, concordia: itself });
    expect(others! + chats! + itself!).toBe(shares.total);
    expect(shares.smallPrograms).toBe(small);
  });
});
