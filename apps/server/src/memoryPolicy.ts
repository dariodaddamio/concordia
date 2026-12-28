import * as NodeModule from "node:module";
import * as NodeV8 from "node:v8";

import * as HostProcess from "@concordia/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

// A single-executable server resolves packages on disk only through `require`.
const requireForFfi = NodeModule.createRequire(import.meta.url);

// Left alone, V8 lets the heap reach about three times what is in use before a major collection,
// and collects on its own only once turns have stopped for eight seconds, if at all. This caps the
// garbage at as much as is in use; the heap itself has no limit. A cap of 50 saves another 35 MB at
// the peak, and its extra collections cost 1 to 2% more processor time per turn.
const HEAP_GROWING_PERCENT = 100;

/**
 * Applies from the next major collection. Call it once the server has started: while modules load the
 * heap is small and grows fast, and collecting that often made the start 9% slower.
 */
export const limitHeapGarbage = Effect.sync(() =>
  NodeV8.setFlagsFromString(`--heap-growing-percent=${HEAP_GROWING_PERCENT}`),
);

class ReturnFreedMemoryError extends Schema.TaggedError<ReturnFreedMemoryError>()(
  "ReturnFreedMemoryError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "Could not return freed memory to the system.";
  }
}

// From glibc's malloc.h.
const M_TRIM_THRESHOLD = -1;
const M_MMAP_THRESHOLD = -3;
const THRESHOLD_BYTES = 128 * 1024;

/**
 * Loading the server's modules leaves glibc holding tens of megabytes it has freed. Freeing a large
 * block also raises its mmap threshold, after which later large blocks stay behind as well; setting
 * the threshold to its initial value stops that. Other platforms' allocators do not need this.
 */
export const returnFreedMemory = Effect.gen(function* () {
  if ((yield* HostProcess.Platform) !== "linux") return;
  yield* Effect.try({
    try: () => {
      const { DataType, close, load, open } = requireForFfi("ffi-rs") as typeof import("ffi-rs");
      const library = "concordia-libc";
      // Missing where the C library is not glibc.
      open({ library, path: "libc.so.6" });
      try {
        for (const option of [M_TRIM_THRESHOLD, M_MMAP_THRESHOLD]) {
          load({
            library,
            funcName: "mallopt",
            retType: DataType.I32,
            paramsType: [DataType.I32, DataType.I32],
            paramsValue: [option, THRESHOLD_BYTES],
          });
        }
        load({
          library,
          funcName: "malloc_trim",
          retType: DataType.I32,
          paramsType: [DataType.I32],
          paramsValue: [0],
        });
      } finally {
        close(library);
      }
    },
    catch: (cause) => new ReturnFreedMemoryError({ cause }),
  }).pipe(Effect.ignore({ log: "Debug" }));
}).pipe(Effect.withSpan("MemoryPolicy.returnFreedMemory"));
