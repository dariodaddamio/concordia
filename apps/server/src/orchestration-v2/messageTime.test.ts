import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { withMessageTime, withoutMessageTime } from "./messageTime.ts";

const at = (iso: string) => DateTime.makeUnsafe(iso);
const run = (startedAt: string, completedAt: string | null) => ({
  startedAt: at(startedAt),
  completedAt: completedAt === null ? null : at(completedAt),
});

describe("withMessageTime", () => {
  const sent = "2026-12-27T07:04:00Z";
  const message = { createdAt: at(sent), timeZone: "Europe/Berlin" };
  const line = (runs: ReadonlyArray<ReturnType<typeof run>>, deliveredAt = sent) =>
    withMessageTime(message, { runs, deliveredAt: at(deliveredAt) }, "Go on");

  it.each([
    [
      "a night",
      line([run("2026-12-26T23:00:00Z", "2026-12-26T23:52:00Z")]),
      "[Sent Sunday, 27 Dec 2026, 08:04 Europe/Berlin, 7 h 12 min after the last activity in this chat]",
    ],
    [
      "days",
      line([run("2026-12-24T03:00:00Z", "2026-12-24T04:00:00Z")]),
      "[Sent Sunday, 27 Dec 2026, 08:04 Europe/Berlin, 3 d 3 h after the last activity in this chat]",
    ],
    [
      "a short pause",
      line([run("2026-12-27T06:00:00Z", "2026-12-27T06:55:00Z")]),
      "[Sent Sunday, 27 Dec 2026, 08:04 Europe/Berlin]",
    ],
    [
      "a turn that was still running",
      line([
        run("2026-12-26T20:00:00Z", "2026-12-26T21:00:00Z"),
        run("2026-12-27T01:00:00Z", null),
      ]),
      "[Sent Sunday, 27 Dec 2026, 08:04 Europe/Berlin]",
    ],
    [
      "a wait past midnight",
      line([], "2026-12-27T23:05:00Z"),
      "[Sent Sunday, 27 Dec 2026, 08:04 Europe/Berlin, delivered Monday, 28 Dec 2026, 00:05]",
    ],
  ])("says when a message came after %s", (_, prompt, expected) => {
    expect(prompt).toBe(`${expected}\n\nGo on`);
    expect(withoutMessageTime(prompt)).toBe("Go on");
  });

  it.each(["", "/compact", "  /goal ship it", "$deploy now", "Ultrathink: why"])(
    "leaves %j as it is, because a provider reads its start",
    (text) => {
      expect(withMessageTime(message, { runs: [], deliveredAt: at(sent) }, text)).toBe(text);
    },
  );

  it("goes on with the server's zone when it does not know the sender's", () => {
    expect(
      withMessageTime(
        { ...message, timeZone: "Mars/Base" },
        { runs: [], deliveredAt: at(sent) },
        "Go on",
      ),
    ).toMatch(/^\[Sent Sunday, 27 Dec 2026, \d\d:\d\d (?!Mars)/);
  });
});
