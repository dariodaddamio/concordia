// oxlint-disable-next-line effecttsgo/node-builtin-import -- The worker entry lies beside the main bundle.
import * as NodePath from "node:path";
import * as NodeWorkerThreads from "node:worker_threads";

import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopObservability from "../app/DesktopObservability.ts";
import { mainActivity, mainActivityBuffer } from "./MainActivity.ts";

const BEAT_MS = 1_000;

export interface MainHangWorkerData {
  readonly buffer: SharedArrayBuffer;
  readonly logDir: string;
  readonly beatMs: number;
}

const { logWarning } = DesktopObservability.makeComponentLogger("desktop-main-hang");

/**
 * Watches the main thread from a thread of its own, so a hang leaves a record in
 * `main-hangs.ndjson` even when the process is killed before it recovers.
 */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    const workerData: MainHangWorkerData = {
      buffer: mainActivityBuffer,
      logDir: environment.logDir,
      beatMs: BEAT_MS,
    };
    yield* Effect.acquireUseRelease(
      Effect.sync(() => {
        const worker = new NodeWorkerThreads.Worker(
          NodePath.join(__dirname, "telemetry", "MainHangWorker.cjs"),
          { workerData },
        );
        worker.unref();
        return worker;
      }),
      (worker) =>
        Effect.raceFirst(
          Effect.sync(mainActivity.beat).pipe(Effect.repeat(Schedule.spaced(BEAT_MS))),
          Effect.callback<never>((resume) => {
            worker.once("error", (cause) => resume(Effect.die(cause)));
          }),
        ),
      (worker) => Effect.promise(() => worker.terminate()),
    ).pipe(
      Effect.catchCause((cause) => logWarning("could not watch for hangs", { cause })),
      Effect.forkScoped,
    );
  }),
);
