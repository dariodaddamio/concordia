import { describe, expect, it } from "vite-plus/test";

import {
  holdQueueOrder,
  moveQueuedRun,
  queueDropIndex,
  queueScrollSpeed,
} from "./queuedRunOrder.logic";

const queue = ["a", "b", "c", "d"];

/** Rows of these heights with the list's 12px gap, and the place a drag by `by` pixels takes. */
function dropAfterDrag(heights: ReadonlyArray<number>, from: number, by: number) {
  let top = 0;
  const rows = heights.map((height) => {
    const row = { top, bottom: top + height };
    top += height + 12;
    return row;
  });
  const start = rows[from]!;
  return queueDropIndex(rows, from, { top: start.top + by, bottom: start.bottom + by });
}

describe("queued message order", () => {
  it.each([
    ["up", "d", 1, ["a", "d", "b", "c"], "b"],
    ["down", "a", 2, ["b", "c", "a", "d"], "d"],
    ["to the top", "c", 0, ["c", "a", "b", "d"], "a"],
    ["to the end", "b", 3, ["a", "c", "d", "b"], null],
  ] as const)("moves a message %s", (_, runId, to, order, beforeRunId) => {
    expect(moveQueuedRun(queue, runId, to)).toEqual({ order, beforeRunId });
  });

  it("sends nothing for an unchanged place or a message that left", () => {
    expect(moveQueuedRun(queue, "b", 1)).toBeNull();
    expect(moveQueuedRun(queue, "gone", 0)).toBeNull();
  });

  it("keeps a held order while messages leave and arrive", () => {
    expect(holdQueueOrder(["a", "c", "d", "new"], ["d", "a", "b", "c"])).toEqual([
      "d",
      "a",
      "c",
      "new",
    ]);
  });

  it.each([
    ["stays put before a neighbor's middle", [24, 24, 24], 0, 20, 0],
    ["passes one short message", [24, 24, 24], 0, 30, 1],
    ["passes every short message", [24, 24, 24], 0, 70, 2],
    ["needs half of a tall message to pass it", [24, 400, 24], 0, 200, 0],
    ["passes a tall message without skipping past the next", [24, 400, 24], 0, 230, 1],
    ["moves a tall message over a short one", [400, 24, 24], 0, 30, 1],
    ["moves a tall message up over a short one", [24, 24, 400], 2, -30, 1],
    ["clamps above the first message", [24, 24, 24], 2, -500, 0],
  ] as const)("%s", (_, heights, from, by, expected) => {
    expect(dropAfterDrag(heights, from, by)).toBe(expected);
  });

  it("scrolls near an edge only toward hidden queued messages", () => {
    const view = { top: 0, bottom: 600 };
    const long = { top: -400, bottom: 1000 };
    const speed = (pointerY: number, startY: number, list = long) =>
      queueScrollSpeed({ pointerY, startY, view, list });
    expect(speed(300, 200)).toBe(0);
    expect(speed(590, 300)).toBeGreaterThan(0);
    expect(speed(10, 300)).toBeLessThan(0);
    expect(speed(590, 595)).toBe(0);
    expect(speed(596, 586)).toBe(0);
    expect(speed(590, 300, { top: 100, bottom: 580 })).toBe(0);
    expect(speed(10, 300, { top: 100, bottom: 580 })).toBe(0);
  });
});
