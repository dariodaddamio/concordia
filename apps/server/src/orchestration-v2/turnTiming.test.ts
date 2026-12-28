import { assert, it } from "@effect/vitest";
import { ThreadId } from "@concordia/contracts";
import type { ProviderAdapterEvent } from "@concordia/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";

import { makeTurnTiming } from "./turnTiming.ts";

const threadId = ThreadId.make("thread:timing");
const at = (seconds: number) => DateTime.makeUnsafe(seconds * 1_000);

it("counts each moment of a turn once, with waiting and hooks before tools", () => {
  const timing = makeTurnTiming(threadId);
  const observe = (event: unknown, seconds: number) =>
    timing.observe(event as ProviderAdapterEvent, seconds * 1_000);
  const item = (id: string, type: string, start: number, end: number | null) =>
    observe(
      {
        type: "turn_item.updated",
        turnItem: {
          id,
          type,
          threadId,
          startedAt: at(start),
          completedAt: end === null ? null : at(end),
        },
      },
      end ?? start,
    );
  const hook = (start: number, end: number) =>
    observe(
      {
        type: "hook.completed",
        name: "PreToolUse:Bash",
        startedAt: at(start),
        completedAt: at(end),
      },
      end,
    );
  const request = (status: string, end: number | null) =>
    observe(
      {
        type: "runtime_request.updated",
        runtimeRequest: {
          id: "approval",
          kind: "command_approval",
          status,
          responseCapability: { type: "live" },
          createdAt: at(12),
          resolvedAt: end === null ? null : at(end),
        },
      },
      end ?? 12,
    );

  // The tool's row opens before its hook runs and before the person approves it.
  item("tool", "command_execution", 10, null);
  hook(10, 12);
  request("pending", null);
  request("resolved", 20);
  item("tool", "command_execution", 10, 25);
  // A dev server runs on, but the model goes back to work.
  item("server", "command_execution", 30, null);
  item("reply", "assistant_message", 31, null);
  hook(40, 43);

  assert.deepEqual(timing.between(0, 50_000), {
    modelMs: 31_000,
    toolsMs: 6_000,
    hooksMs: 5_000,
    waitMs: 8_000,
    hooks: [{ name: "PreToolUse:Bash", count: 2, totalMs: 5_000, maxMs: 3_000 }],
  });
});
