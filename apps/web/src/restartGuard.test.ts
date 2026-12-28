import { EnvironmentId } from "@concordia/contracts";
import { expect, it, vi } from "vite-plus/test";

import { ASK_AGAIN_MINUTES, makeRestartGuard } from "./restartGuard";

it("asks again when an update has waited long enough, and still goes ahead once the chats are done", async () => {
  vi.useFakeTimers();
  let running = true;
  let changed = () => {};
  const guard = makeRestartGuard({
    runsOn: () => running,
    subscribe: (onChange) => {
      changed = onChange;
      return () => {};
    },
  });
  const status = () => guard.store.getState();
  const answered = vi.fn();
  const environmentIds = new Set([EnvironmentId.make("env")]);
  void guard.ask({ action: "restart", updateVersion: "1.2.3", environmentIds }).then(answered);
  guard.answer("wait");
  expect(status()).toMatchObject({ status: "waiting", updateVersion: "1.2.3" });

  // A look at what it would cut off starts the wait anew.
  guard.answer("review");
  expect(status()).toMatchObject({ status: "asking", overdue: false });
  guard.answer("wait");
  await vi.advanceTimersByTimeAsync(ASK_AGAIN_MINUTES * 60_000);
  expect(status()).toMatchObject({ status: "asking", overdue: true });
  expect(answered).not.toHaveBeenCalled();

  running = false;
  changed();
  await vi.advanceTimersByTimeAsync(3_000);
  expect(answered).toHaveBeenCalledWith(true);
  expect(status()).toEqual({ status: "idle" });
  vi.useRealTimers();
});
