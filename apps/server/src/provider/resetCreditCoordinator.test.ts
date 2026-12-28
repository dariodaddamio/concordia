import { assert, describe, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Ref from "effect/Ref";
import * as TestClock from "effect/testing/TestClock";

import * as ResetCreditCoordinator from "./resetCreditCoordinator.ts";

describe("ResetCreditCoordinator", () => {
  it.effect("re-sends the same idempotency key after a failed attempt, then clears it", () =>
    Effect.gen(function* () {
      const { redeem } = yield* ResetCreditCoordinator.ResetCreditCoordinator;
      const keys = yield* Ref.make<ReadonlyArray<string>>([]);
      const attempts = yield* Ref.make(0);
      const consume = (key: string) =>
        Effect.gen(function* () {
          yield* Ref.update(keys, (seen) => [...seen, key]);
          const attempt = yield* Ref.updateAndGet(attempts, (n) => n + 1);
          if (attempt === 1) return yield* Effect.fail("timed out" as const);
          return "reset" as const;
        });

      const first = yield* redeem("acct", "full", consume).pipe(Effect.result);
      assert.isTrue(first._tag === "Failure");
      const second = yield* redeem("acct", "full", consume);
      assert.strictEqual(second, "reset");
      yield* redeem("acct", "full", consume);

      const seen = yield* Ref.get(keys);
      assert.strictEqual(seen.length, 3);
      assert.strictEqual(seen[0], seen[1]);
      assert.notStrictEqual(seen[1], seen[2]);
    }).pipe(Effect.provide(ResetCreditCoordinator.layerTest)),
  );

  it.effect("starts a fresh attempt after a settled failure", () =>
    Effect.gen(function* () {
      const { redeem } = yield* ResetCreditCoordinator.ResetCreditCoordinator;
      const keys = yield* Ref.make<ReadonlyArray<string>>([]);
      const consume = (key: string) =>
        Ref.update(keys, (seen) => [...seen, key]).pipe(
          Effect.andThen(Effect.fail("cooldown" as const)),
        );
      const isSettled = (error: "cooldown") => error === "cooldown";

      yield* redeem("acct", "full", consume, isSettled).pipe(Effect.result);
      yield* redeem("acct", "full", consume, isSettled).pipe(Effect.result);

      const seen = yield* Ref.get(keys);
      assert.strictEqual(seen.length, 2);
      assert.notStrictEqual(seen[0], seen[1]);
    }).pipe(Effect.provide(ResetCreditCoordinator.layerTest)),
  );

  it.effect("serialises concurrent redemptions on the same account, not per caller", () =>
    Effect.gen(function* () {
      const { redeem } = yield* ResetCreditCoordinator.ResetCreditCoordinator;
      const release = yield* Deferred.make<void>();
      const inFlight = yield* Ref.make(0);
      const peak = yield* Ref.make(0);
      const consume = () =>
        Effect.gen(function* () {
          const now = yield* Ref.updateAndGet(inFlight, (n) => n + 1);
          yield* Ref.update(peak, (p) => Math.max(p, now));
          yield* Deferred.await(release);
          yield* Ref.update(inFlight, (n) => n - 1);
          return "reset" as const;
        });

      const a = yield* redeem("acct", "full", consume).pipe(Effect.forkChild);
      const b = yield* redeem("acct", "full", consume).pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      yield* Deferred.succeed(release, undefined);
      yield* Fiber.join(a);
      yield* Fiber.join(b);

      assert.strictEqual(yield* Ref.get(peak), 1);
    }).pipe(Effect.provide(ResetCreditCoordinator.layerTest)),
  );

  it.effect("does not reuse the key of an unanswered claim for another credit", () =>
    Effect.gen(function* () {
      const { redeem } = yield* ResetCreditCoordinator.ResetCreditCoordinator;
      const keys = yield* Ref.make<ReadonlyArray<string>>([]);
      const consume = (key: string) =>
        Ref.update(keys, (seen) => [...seen, key]).pipe(Effect.andThen(Effect.fail("timed out")));

      for (const credit of ["full", "fable", "full"]) {
        yield* redeem("acct", credit, consume).pipe(Effect.result);
      }

      const [full, fable, fullAgain] = yield* Ref.get(keys);
      assert.notStrictEqual(fable, full);
      assert.strictEqual(fullAgain, full);
    }).pipe(Effect.provide(ResetCreditCoordinator.layerTest)),
  );

  it.effect("re-probes until the windows show the reset, and goes on after the caller's wait", () =>
    Effect.gen(function* () {
      const reading = (checkedAt: string, usedPercent: number) => ({
        usageLimits: {
          checkedAt,
          windows: [{ id: "seven_day", kind: "weekly" as const, label: "Weekly", usedPercent }],
        },
      });
      const run = (resetShowsFrom: number) =>
        Effect.gen(function* () {
          const probes = yield* Ref.make(0);
          // Each answer has a new time, also while it still holds the old windows.
          const refresh = Ref.updateAndGet(probes, (n) => n + 1).pipe(
            Effect.map((n) => reading(`t${n}`, n >= resetShowsFrom ? 1 : 98)),
          );
          const fiber = yield* ResetCreditCoordinator.refreshAfterRedemption({
            outcome: "reset",
            getSnapshot: Effect.succeed(reading("t0", 98)),
            refresh,
          }).pipe(Effect.forkChild);
          yield* TestClock.adjust("20 seconds");
          const confirmed = yield* Fiber.join(fiber);
          yield* TestClock.adjust("10 minutes");
          return { confirmed, probes: yield* Ref.get(probes) };
        });

      assert.deepStrictEqual(yield* run(3), { confirmed: true, probes: 3 });
      assert.deepStrictEqual(yield* run(7), { confirmed: false, probes: 7 });
      assert.deepStrictEqual(yield* run(Infinity), { confirmed: false, probes: 15 });
    }),
  );
});
