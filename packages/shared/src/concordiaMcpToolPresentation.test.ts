import { legacyToolName } from "@concordia/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  CONCORDIA_MCP_TOOL_NAMES,
  resolveConcordiaMcpSummaryAction,
  resolveConcordiaMcpToolId,
  resolveConcordiaMcpToolPresentation,
} from "./concordiaMcpToolPresentation.ts";

describe("resolveConcordiaMcpToolPresentation", () => {
  it("recognizes every T3 tool across provider prefixes and completion suffixes", () => {
    for (const tool of CONCORDIA_MCP_TOOL_NAMES) {
      const presentation = resolveConcordiaMcpToolPresentation(tool);
      for (const prefix of [
        "mcp__concordia__",
        "mcp__t3-code__",
        "mcp__t3_code__",
        "mcp__t3code__",
        "T3-code.",
        "t3code.",
        "concordia-direct.",
        "mcp__concordia_direct__",
        "mcp__t3_code_direct__",
        "concordia-0123456789abcdef_",
        "t3-code-0123456789abcdef_",
        "t3_code/",
        "concordia:",
        "mcp_concordia_",
        "T3 Code ",
        "t3-code · ",
      ]) {
        for (const name of [tool, legacyToolName(tool)]) {
          expect(resolveConcordiaMcpToolPresentation(`${prefix}${name} completed`), name).toEqual(
            presentation,
          );
        }
      }
      expect(resolveConcordiaMcpToolPresentation(`mcp__another-server__${tool}`), tool).toBeNull();
    }
  });
});

describe("a chat saved by an older version", () => {
  it.each([
    ["mcp__t3-code__t3_thread_read", "mcp__concordia__thread_read"],
    ["t3-code.t3_queue", "concordia.message_queue"],
    ["t3-code-direct.t3_thread_wait", "concordia-direct.thread_wait"],
    ["t3-code-0123456789abcdef_t3_workflow", "concordia-0123456789abcdef_workflow_run"],
  ])("shows %s as the tool it is today", (old, current) => {
    expect(resolveConcordiaMcpToolId(old)).toBe(resolveConcordiaMcpToolId(current));
    expect(resolveConcordiaMcpToolPresentation(old)).not.toBeNull();
  });
});

describe("resolveConcordiaMcpSummaryAction", () => {
  it("summarizes an action tool by the action each call ran", () => {
    expect(
      resolveConcordiaMcpSummaryAction("mcp__concordia__message_queue", { action: "list" }),
    ).toBe("queue-list");
    expect(resolveConcordiaMcpSummaryAction("message_queue", { action: "edit" })).toBe(
      "queue-edit",
    );
    expect(resolveConcordiaMcpSummaryAction("thread_transfer", { action: "status" })).toBe(
      "thread-transfers",
    );
    expect(resolveConcordiaMcpSummaryAction("thread_configure", {})).toBe("thread-configuration");
    expect(resolveConcordiaMcpSummaryAction("schedule_task", { scheduledTaskId: "task-1" })).toBe(
      "schedule-update",
    );
    expect(resolveConcordiaMcpSummaryAction("delegate_task", { task: "x" })).toBe("delegate");
  });
});
