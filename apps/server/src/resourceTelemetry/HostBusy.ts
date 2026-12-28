import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as HostResources from "./HostResources.ts";

/**
 * Whether the computer has more to do than it can, so that checks nobody asked for wait longer.
 * Only their rhythm may depend on it: what a person or an agent asks for is never held back.
 */
export class HostBusy extends Context.Reference<Effect.Effect<boolean>>(
  "concordia/resourceTelemetry/HostBusy",
  { defaultValue: () => Effect.succeed(false) },
) {}

export const layer = Layer.effect(
  HostBusy,
  Effect.map(HostResources.HostResources, ({ readPressure }) =>
    Effect.map(readPressure, ({ cpu, io, memory }) =>
      [cpu, io, memory].some((level) => level !== "none"),
    ),
  ),
);
