import { expect, it } from "@effect/vitest";

import {
  heldAgentPids,
  type ListedProcess,
  programsToKeep,
  spareStartedPrograms,
  type VisibleWindow,
} from "./startedPrograms.ts";

const AGENT = 100;

/**
 * A chat's processes in the shape of a Windows snapshot: pid, parent and image name, listed in the
 * order they started. `scripts/dev/check-windows-cleanup.ts` prints one from a real machine.
 */
const snapshot = (text: string): ReadonlyArray<ListedProcess> =>
  text
    .trim()
    .split("\n")
    .map((line, index) => {
      const [pid, ppid, name] = line.trim().split(/\s+/);
      return { pid: Number(pid), ppid: Number(ppid), name: name!, startedAt: BigInt(index) };
    });

const agent = `
  50   4    node.exe
  100  50   claude.exe
  101  100  conhost.exe
  110  100  bash.exe`;

it.each<{
  readonly name: string;
  readonly started: string;
  readonly windows?: ReadonlyArray<VisibleWindow>;
  readonly outside?: ReadonlyArray<number>;
  readonly kept: ReadonlyArray<number>;
}>([
  {
    // `start cmd /k pnpm dev:desktop`: the console window is reported as the newest client's.
    name: "a dev build in its own console, with all it started",
    started: `
      200 110 cmd.exe
      201 200 conhost.exe
      210 200 node.exe
      220 210 electron.exe
      221 220 electron.exe`,
    windows: [
      { pid: 210, className: "ConsoleWindowClass" },
      { pid: 220, className: "Chrome_WidgetWin_1" },
    ],
    kept: [200, 201, 210, 220, 221],
  },
  {
    name: "a console that Windows Terminal shows, after its launching shell exited",
    started: `
      200 199 pwsh.exe
      201 200 conhost.exe
      210 200 node.exe`,
    windows: [{ pid: 200, className: "PseudoConsoleWindow" }],
    kept: [200, 201, 210],
  },
  {
    name: "an app with a window, but not the hidden dev server that opened it",
    started: `
      200 110 node.exe
      210 200 notepad.exe`,
    windows: [{ pid: 210, className: "Notepad" }],
    kept: [210],
  },
  {
    name: "no plain child, background job, hidden console, MCP server or headless browser",
    started: `
      200 110 node.exe
      210 199 node.exe
      220 100 node.exe
      230 220 chrome.exe
      231 230 chrome.exe
      240 110 powershell.exe
      241 240 conhost.exe`,
    kept: [],
  },
  {
    name: "nothing for a console the agent shares with a terminal outside the chat",
    started: "200 110 node.exe",
    windows: [{ pid: 200, className: "ConsoleWindowClass" }],
    kept: [],
  },
  {
    name: "nothing for windows of programs the chat did not start",
    started: "900 4 explorer.exe",
    windows: [{ pid: 900, className: "CabinetWClass" }],
    outside: [900],
    kept: [],
  },
  {
    name: "an app, but not an older helper whose dead parent had the same pid",
    started: `
      210 200 node.exe
      200 110 notepad.exe`,
    windows: [{ pid: 200, className: "Notepad" }],
    kept: [200],
  },
])("keeps $name", ({ started, windows = [], outside = [], kept }) => {
  const processes = snapshot(`${agent}\n${started.trim()}`);
  const held = new Set(
    processes.map(({ pid }) => pid).filter((pid) => ![50, ...outside].includes(pid)),
  );
  expect(
    [...programsToKeep({ agentPid: AGENT, held, processes, windows })].toSorted((a, b) => a - b),
  ).toEqual(kept);
});

it("ends only a held agent itself, and the whole tree of anything else", () => {
  heldAgentPids.add(AGENT);
  const kill = (pid: number) =>
    spareStartedPrograms("C:\\Windows\\System32\\taskkill.exe", ["/PID", String(pid), "/T", "/F"]);
  try {
    expect(kill(AGENT)).toEqual(["/PID", "100", "/F"]);
    expect(kill(200)).toEqual(["/PID", "200", "/T", "/F"]);
  } finally {
    heldAgentPids.delete(AGENT);
  }
});
