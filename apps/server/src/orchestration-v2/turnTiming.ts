import type { OrchestrationV2TurnTiming, ThreadId } from "@concordia/contracts";
import type { ProviderAdapterEvent } from "@concordia/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";

const MAX_HOOKS = 5;
const TOOL_ITEMS: ReadonlySet<string> = new Set([
  "command_execution",
  "file_change",
  "file_search",
  "web_search",
  "dynamic_tool",
  "subagent",
]);

type Span = readonly [startMs: number, endMs: number];

/** Moves the parts of `spans` that `claimed` does not cover into it, and returns their length. */
function claim(claimed: Array<Span>, spans: ReadonlyArray<Span>, startMs: number, endMs: number) {
  const length = (merged: ReadonlyArray<Span>) =>
    merged.reduce((total, [start, end]) => total + end - start, 0);
  const before = length(claimed);
  const all = [...claimed, ...spans]
    .map(([start, end]): Span => [Math.max(start, startMs), Math.min(end, endMs)])
    .filter(([start, end]) => end > start)
    .sort((left, right) => left[0] - right[0]);
  claimed.length = 0;
  for (const span of all) {
    const last = claimed.at(-1);
    if (last !== undefined && span[0] <= last[1]) {
      claimed[claimed.length - 1] = [last[0], Math.max(last[1], span[1])];
    } else claimed.push(span);
  }
  return Math.round(length(claimed) - before);
}

/**
 * Follows one run and says where the time of its turns went. Each moment counts once: waiting for
 * the person first, then hooks, then tools, and the rest is the model. A tool that runs on while
 * the model writes again is background work, so its time ends there.
 */
export function makeTurnTiming(threadId: ThreadId) {
  const waits: Array<Span> = [];
  const hooks: Array<{ readonly name: string; readonly span: Span }> = [];
  const tools: Array<Span> = [];
  const openWaits = new Map<string, number>();
  const openTools = new Map<string, number>();
  const seen = new Set<string>();
  const millis = (at: DateTime.Utc | null, fallback: number) =>
    at === null ? fallback : DateTime.toEpochMillis(at);
  const close = (open: Map<string, number>, spans: Array<Span>, id: string, endMs: number) => {
    const startMs = open.get(id);
    if (startMs === undefined) return;
    open.delete(id);
    spans.push([startMs, endMs]);
  };

  return {
    observe(event: ProviderAdapterEvent, nowMs: number) {
      if (event.type === "hook.completed") {
        hooks.push({
          name: event.name,
          span: [millis(event.startedAt, nowMs), millis(event.completedAt, nowMs)],
        });
      } else if (event.type === "runtime_request.updated") {
        const request = event.runtimeRequest;
        if (request.kind === "dynamic_tool_call" || request.kind === "auth_refresh") return;
        if (request.status !== "pending") {
          close(openWaits, waits, request.id, millis(request.resolvedAt, nowMs));
        } else if (request.responseCapability.type !== "message" && !openWaits.has(request.id)) {
          openWaits.set(request.id, millis(request.createdAt, nowMs));
        }
      } else if (event.type === "turn_item.updated" && event.turnItem.threadId === threadId) {
        const item = event.turnItem;
        const isNew = !seen.has(item.id);
        if (item.type === "assistant_message" || item.type === "reasoning") {
          if (!isNew) return;
          seen.add(item.id);
          for (const id of openTools.keys()) close(openTools, tools, id, nowMs);
        } else if (TOOL_ITEMS.has(item.type)) {
          if (isNew) {
            seen.add(item.id);
            openTools.set(item.id, millis(item.startedAt, nowMs));
          }
          if (item.completedAt !== null) {
            close(openTools, tools, item.id, millis(item.completedAt, nowMs));
          }
        }
      }
    },
    /** The parts of `[startMs, endMs]`. Work still open counts up to its end. */
    between(startMs: number, endMs: number): OrchestrationV2TurnTiming {
      const claimed: Array<Span> = [];
      const upToEnd = (open: ReadonlyMap<string, number>) =>
        [...open.values()].map((start): Span => [start, endMs]);
      const waitMs = claim(claimed, [...waits, ...upToEnd(openWaits)], startMs, endMs);
      const ran = hooks.filter(({ span }) => span[1] >= startMs && span[0] <= endMs);
      const byName = new Map<string, { count: number; totalMs: number; maxMs: number }>();
      for (const { name, span } of ran) {
        const ms = Math.max(0, Math.round(span[1] - span[0]));
        const hook = byName.get(name) ?? { count: 0, totalMs: 0, maxMs: 0 };
        byName.set(name, {
          count: hook.count + 1,
          totalMs: hook.totalMs + ms,
          maxMs: Math.max(hook.maxMs, ms),
        });
      }
      const hooksMs = claim(
        claimed,
        ran.map(({ span }) => span),
        startMs,
        endMs,
      );
      const toolsMs = claim(claimed, [...tools, ...upToEnd(openTools)], startMs, endMs);
      return {
        modelMs: Math.max(0, Math.round(endMs - startMs) - waitMs - hooksMs - toolsMs),
        toolsMs,
        hooksMs,
        waitMs,
        hooks: [...byName]
          .map(([name, hook]) => ({ name, ...hook }))
          .sort((left, right) => right.totalMs - left.totalMs)
          .slice(0, MAX_HOOKS),
      };
    },
  };
}
