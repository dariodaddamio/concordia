import { describe, expect, it } from "vite-plus/test";

import {
  summarizeConcordiaToolCalls,
  type ConcordiaToolSummaryCall,
} from "./concordiaToolSummary.ts";

function completed(input: unknown, output?: unknown): ConcordiaToolSummaryCall {
  return { input, output, outcome: "completed" };
}

describe("summarizeConcordiaToolCalls", () => {
  it("excludes failed and unfinished sends even if the provider reports completed", () => {
    const calls: ConcordiaToolSummaryCall[] = [
      completed({ threadId: "success" }, { messageId: "ok", threadId: "success" }),
      completed(
        { threadId: "failed" },
        { isError: true, structuredContent: { threadId: "failed" } },
      ),
      completed({ threadId: "failed" }, [
        { type: "text", text: JSON.stringify({ _tag: "OrchestratorMcpFailure" }) },
      ]),
      { input: { threadId: "cancelled" }, output: undefined, outcome: "unfinished" },
    ];
    expect(summarizeConcordiaToolCalls("thread-send", calls)).toEqual({
      label: "Sent 1 message to 1 chat",
      failedCount: 2,
    });
    expect(summarizeConcordiaToolCalls("thread-send", [calls[1]!])).toEqual({
      label: "Tried to send 1 message to 1 chat",
      failedCount: 1,
    });
  });

  it("does not confuse a child's failure or wait timeout with failure of the orchestration call", () => {
    const failedChild = { taskId: "task-1", status: "failed", summary: "command not found" };
    expect(
      summarizeConcordiaToolCalls("delegate", [
        completed({}, failedChild),
        completed({}, failedChild),
      ]),
    ).toEqual({
      label: "Delegated 1 task",
      failedCount: 0,
    });
    expect(
      summarizeConcordiaToolCalls(
        "task-status",
        Array.from({ length: 4 }, () => completed({ taskId: "task-1" }, failedChild)),
      ).label,
    ).toBe("Checked task status 4 times");
    expect(
      summarizeConcordiaToolCalls("thread-wait", [
        completed({ threadId: "thread-1" }, { threadId: "thread-1", timedOut: true }),
      ]),
    ).toEqual({
      label: "Waited on 1 chat",
      failedCount: 0,
    });
  });
});
