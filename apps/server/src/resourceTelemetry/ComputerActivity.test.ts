import type { ResourceMonitorProcessUsage } from "@concordia/contracts";
import { describe, expect, it } from "@effect/vitest";

import { groupComputerActivity } from "./ComputerActivity.ts";

const MiB = 1024 ** 2;
const SERVER = 100;

const program = (
  pid: number,
  ppid: number,
  name: string,
  over: Partial<ResourceMonitorProcessUsage> = {},
): ResourceMonitorProcessUsage => ({
  pid,
  ppid,
  name,
  startTimeMs: 1_000,
  cpuTimeMs: 0,
  memoryBytes: 10 * MiB,
  ...over,
});
const ours = { tracked: true } as const;

const computer = {
  serverPid: SERVER,
  cpuCount: 4,
  totalMemoryBytes: 8 * 1024 * MiB,
  agents: [
    { agent: "claude", threadId: "website", pids: [200] },
    { agent: "codex", threadId: undefined, pids: [300] },
  ],
  terminals: [{ pid: 400, threadId: "shop" }],
  outerThreadId: "outer",
};

/** One second passes; `used` is the processor time each program needed in it. */
const group = (
  processes: ReadonlyArray<ResourceMonitorProcessUsage>,
  used: Readonly<Record<number, number>> = {},
  over: Partial<typeof computer> = {},
) =>
  groupComputerActivity(
    { sampledAtMs: 100_000, processes: processes.filter((row) => row.startTimeMs < 100_000) },
    {
      sampledAtMs: 101_000,
      processes: processes.map((row) => ({
        ...row,
        cpuTimeMs: row.cpuTimeMs + (used[row.pid] ?? 0),
      })),
    },
    { ...computer, ...over },
  );

const server = program(SERVER, 1, "node", ours);

describe("groupComputerActivity", () => {
  it("counts what a chat's commands start under the chat, named by the outermost command", () => {
    const { chats, concordia, others } = group(
      [
        server,
        program(200, SERVER, "claude", ours),
        program(201, 200, "node", { ...ours, activity: "tests" }),
        program(202, 201, "node", ours),
        // Started after the first reading, so all of its time counts.
        program(203, 202, "git", {
          ...ours,
          activity: "git",
          startTimeMs: 100_500,
          cpuTimeMs: 400,
        }),
      ],
      { 200: 100, 202: 1_500 },
    );
    expect(chats).toEqual([
      {
        threadId: "website",
        agent: "claude",
        terminal: false,
        activities: ["tests"],
        cpuShare: 0.5,
        memoryBytes: 40 * MiB,
        processCount: 4,
      },
    ]);
    expect(concordia.processCount).toBe(1);
    expect(others).toEqual([]);
  });

  it("finds the chat of a shared agent's command, of a terminal, and of work whose parent is gone", () => {
    const { chats } = group(
      [
        server,
        program(300, SERVER, "codex", ours),
        program(301, 300, "cargo", { ...ours, threadId: "phone", activity: "build" }),
        program(400, SERVER, "bash", ours),
        program(401, 400, "node", { ...ours, activity: "devServer" }),
        // Windows lists it in the agent's job after the shell that started it ended.
        program(250, 9_999, "node.exe"),
      ],
      { 301: 2_000, 401: 1_000, 250: 500 },
      { agents: [...computer.agents, { agent: "claude", threadId: "website", pids: [200, 250] }] },
    );
    expect(
      chats.map(({ threadId, agent, terminal, activities }) => ({
        threadId,
        agent,
        terminal,
        activities,
      })),
    ).toEqual([
      { threadId: "phone", agent: null, terminal: false, activities: ["build"] },
      { threadId: "shop", agent: null, terminal: true, activities: ["devServer"] },
      { threadId: "website", agent: "claude", terminal: false, activities: [] },
      { threadId: null, agent: "codex", terminal: false, activities: [] },
    ]);
  });

  it("keeps programs Concordia did not start apart, one row for each", () => {
    const { chats, concordia, others } = group(
      [
        { ...server, threadId: "outer" },
        program(101, SERVER, "t3-resource-monitor", { ...ours, threadId: "outer" }),
        program(500, 1, "chrome.exe"),
        program(501, 500, "Chrome.exe"),
        program(4, 0, "System"),
        program(600, 4, "svchost.exe"),
        // Its parent's PID now belongs to a program that started later, here an agent.
        program(700, 200, "node.exe"),
        program(200, SERVER, "claude", { ...ours, startTimeMs: 50_000 }),
      ],
      { 500: 400, 501: 1_600, 600: 100 },
    );
    expect(others).toMatchObject([
      { name: "chrome", cpuShare: 0.5, processCount: 2 },
      { name: null, processCount: 2 },
      { name: "node", processCount: 1 },
    ]);
    expect(concordia.processCount).toBe(2);
    expect(chats.map(({ processCount }) => processCount)).toEqual([1]);
  });
});
