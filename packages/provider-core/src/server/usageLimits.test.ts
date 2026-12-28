import { describe, expect, it } from "vite-plus/test";

import { applyUsageLimitsUpdate, resolveUsageLimitsAfterProbe } from "./usageLimits.ts";

const checkedAt = "2026-09-03T12:00:00.000Z";
const session = {
  id: "five_hour",
  kind: "session",
  label: "Session",
  usedPercent: 40,
  windowDurationMins: 300,
  resetsAt: "2026-09-03T14:00:00.000Z",
} as const;
const weekly = {
  id: "seven_day",
  kind: "weekly",
  label: "Weekly",
  usedPercent: 20,
  windowDurationMins: 10_080,
} as const;
const published = { checkedAt, windows: [session, weekly] };

describe("applyUsageLimitsUpdate", () => {
  it("returns the published object itself when no window moved", () => {
    const next = applyUsageLimitsUpdate({
      previous: published,
      checkedAt: "2026-09-03T12:00:05.000Z",
      update: {
        windows: [
          { ...weekly },
          { id: "five_hour", kind: "session", label: "Session", usedPercent: 40 },
        ],
      },
    });
    expect(next).toBe(published);
    const scoped = { checkedAt, windows: [{ ...weekly, modelIds: ["opencode/a"] }] };
    const providerScoped = { checkedAt, windows: [{ ...weekly, providerIds: ["opencode"] }] };
    expect(
      applyUsageLimitsUpdate({
        previous: providerScoped,
        checkedAt,
        update: { windows: [{ ...weekly, providerIds: ["console-custom"] }] },
      })?.windows[0]?.providerIds,
    ).toEqual(["console-custom"]);
    expect(
      applyUsageLimitsUpdate({
        previous: scoped,
        checkedAt,
        update: { windows: [{ ...weekly, modelIds: ["opencode/a"] }] },
      }),
    ).toBe(scoped);
    expect(
      applyUsageLimitsUpdate({
        previous: scoped,
        checkedAt,
        update: { windows: [{ ...weekly, modelIds: ["opencode/b"] }] },
      })?.windows[0]?.modelIds,
    ).toEqual(["opencode/b"]);
  });

  it("upserts by id and keeps the reset a percent-only update omits", () => {
    const next = applyUsageLimitsUpdate({
      previous: published,
      checkedAt: "2026-09-03T12:00:05.000Z",
      update: {
        windows: [{ id: "five_hour", kind: "session", label: "Session", usedPercent: 55 }],
      },
    });
    expect(next).not.toBe(published);
    expect(next).toEqual({
      checkedAt: "2026-09-03T12:00:05.000Z",
      windows: [{ ...session, usedPercent: 55 }, weekly],
    });
  });
});

describe("usage credits", () => {
  it("merges each part of a live update and survives updates that name none", () => {
    const spend = { used: { value: "3" }, limit: { value: "10" } };
    const previous = { ...published, usageCredits: { balance: { value: "5" }, spend } };
    const apply = (update: Parameters<typeof applyUsageLimitsUpdate>[0]["update"]) =>
      applyUsageLimitsUpdate({ previous, checkedAt: "2026-09-03T12:00:05.000Z", update });
    expect(apply({ windows: [{ ...session, usedPercent: 55 }] })?.usageCredits).toEqual(
      previous.usageCredits,
    );
    expect(apply({ windows: [], usageCredits: { balance: { value: "5" } } })).toBe(previous);
    expect(apply({ windows: [], usageCredits: { balance: null } })).toEqual({
      checkedAt: "2026-09-03T12:00:05.000Z",
      windows: [session, weekly],
      usageCredits: { spend },
      extraUsage: true,
    });
    const reached = apply({ windows: [], usageCredits: { limitReached: true } });
    expect(reached?.usageCredits).toEqual({ ...previous.usageCredits, limitReached: true });
    expect(
      applyUsageLimitsUpdate({
        previous: reached,
        checkedAt: "2026-09-03T12:00:06.000Z",
        update: { windows: [], usageCredits: { limitReached: false } },
      })?.usageCredits,
    ).toEqual(previous.usageCredits);
  });
});

describe("resolveUsageLimitsAfterProbe", () => {
  it("uses read order for windows while taking metadata from the successful probe", () => {
    const live = {
      checkedAt: "2026-09-03T12:00:05.000Z",
      windows: [
        { ...session, usedPercent: 95 },
        { ...weekly, usedPercent: 70 },
      ],
      resetCredits: { availableCount: 2 },
      externalUsage: { label: "Old dashboard", url: "https://example.com/old" },
    };
    const probed = {
      ...published,
      windows: [{ ...session, usedPercent: 0 }],
      resetCredits: { availableCount: 1 },
      externalUsage: { label: "Usage dashboard", url: "https://example.com/usage" },
    };

    expect(resolveUsageLimitsAfterProbe({ published: live, probed })).toEqual({
      ...probed,
      checkedAt: live.checkedAt,
      windows: live.windows,
    });

    const sameTime = { ...probed, checkedAt: live.checkedAt };
    const newer = { ...probed, checkedAt: "2026-09-03T12:00:06.000Z" };
    expect(resolveUsageLimitsAfterProbe({ published: live, probed: sameTime })).toEqual(sameTime);
    expect(resolveUsageLimitsAfterProbe({ published: live, probed: newer })).toEqual(newer);
  });

  it("keeps the last good windows through a failed probe but not an unsupported one", () => {
    const failed = { checkedAt, windows: [], unavailable: { reason: "probeFailed" as const } };
    const unsupported = { checkedAt, windows: [], unavailable: { reason: "unsupported" as const } };
    expect(resolveUsageLimitsAfterProbe({ published, probed: failed })).toBe(published);
    expect(resolveUsageLimitsAfterProbe({ published, probed: unsupported })).toBe(unsupported);
    expect(resolveUsageLimitsAfterProbe({ published: undefined, probed: failed })).toBe(failed);
  });

  it("says that the last check failed until the account answers again", () => {
    const failedCheckAt = "2026-09-03T12:05:00.000Z";
    const retained = resolveUsageLimitsAfterProbe({
      published,
      probed: {
        checkedAt: failedCheckAt,
        windows: [],
        unavailable: { reason: "probeFailed" as const },
      },
    });
    expect(retained).toEqual({ ...published, failedCheckAt });

    // A chat on the account confirms the same numbers.
    const at = "2026-09-03T12:06:00.000Z";
    expect(
      applyUsageLimitsUpdate({
        previous: retained,
        checkedAt: at,
        update: { windows: [session, weekly] },
      }),
    ).toEqual({ ...published, checkedAt: at });
    const probed = { ...published, checkedAt: at };
    expect(resolveUsageLimitsAfterProbe({ published: retained, probed })).toEqual(probed);
  });
});
