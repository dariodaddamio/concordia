import { it as effectIt } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import { describe, expect, it } from "vite-plus/test";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as AlwaysOn from "./alwaysOn.ts";
import { classifyAlwaysOn, recordUptime, type UptimeHistory } from "./alwaysOn.ts";

const SLOT = 5 * 60_000;
const DAY = 288;
const NOW_SLOT = 600_000;
const NOW = NOW_SLOT * SLOT;

/** A history that answered `answered[n]` slots in the day that ended `n` days before this slot. */
const history = (answered: ReadonlyArray<number>): UptimeHistory => ({
  since: NOW_SLOT - DAY * answered.length,
  slots: answered
    .flatMap((count, day) =>
      Array.from({ length: count }, (_, index) => NOW_SLOT - 1 - DAY * day - index),
    )
    .toSorted((left, right) => left - right),
});

describe("classifyAlwaysOn", () => {
  it.each([
    { name: "a server back after two days off", answered: [288, 0, 0], expected: false },
    { name: "the 22 hour boundary", answered: [264, 264, 263], expected: true },
    { name: "one day below the boundary twice", answered: [263, 263, 288], expected: false },
    { name: "one measured day", answered: [288], expected: undefined },
    { name: "two measured days that disagree", answered: [288, 0], expected: undefined },
  ])("$name", ({ answered, expected }) => {
    expect(classifyAlwaysOn(history(answered), NOW)).toBe(expected);
  });

  it("builds a history that classifies from recorded checks", () => {
    let recorded: UptimeHistory | null = null;
    // Two days and one check, every five minutes, then asleep for a day.
    for (let slot = 0; slot <= DAY * 2; slot++) recorded = recordUptime(recorded, slot * SLOT);
    const awake = recorded!;
    expect(recordUptime(awake, DAY * 2 * SLOT + 1)).toBe(awake);
    // The slot whose check may still be running does not count.
    expect(classifyAlwaysOn(awake, (DAY * 2 - 1) * SLOT)).toBeUndefined();
    expect(classifyAlwaysOn(awake, DAY * 2 * SLOT)).toBe(true);
    expect(classifyAlwaysOn(awake, DAY * 3 * SLOT)).toBe(true);
    expect(classifyAlwaysOn(awake, DAY * 4 * SLOT)).toBe(false);
    // Slots older than three days are dropped.
    expect(recordUptime(awake, DAY * 6 * SLOT).slots).toEqual([DAY * 6]);
  });
});

effectIt.effect("a running server records its own uptime", () => {
  const stored = new Map<string, Uint8Array>();
  const set = (name: string, value: Uint8Array) => Effect.sync(() => void stored.set(name, value));
  const secrets = Layer.succeed(ServerSecretStore.ServerSecretStore, {
    get: (name) => Effect.sync(() => Option.fromUndefinedOr(stored.get(name))),
    set,
    create: set,
    getOrCreateRandom: (_name, bytes) => Effect.succeed(new Uint8Array(bytes)),
    remove: (name) => Effect.sync(() => void stored.delete(name)),
  });
  return Effect.gen(function* () {
    yield* TestClock.adjust("3 days");
    const store = yield* ServerSecretStore.ServerSecretStore;
    expect(yield* AlwaysOn.readAlwaysOn(store)).toBe(true);
  }).pipe(Effect.provide(AlwaysOn.layer.pipe(Layer.provideMerge(secrets))));
});
