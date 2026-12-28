import {
  ServerNpmReleaseError,
  ServerNpmReleaseInput,
  type ServerNpmRelease,
} from "@concordia/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

export class NpmRelease extends Context.Service<
  NpmRelease,
  {
    readonly get: (
      input: ServerNpmReleaseInput,
    ) => Effect.Effect<ServerNpmRelease | null, ServerNpmReleaseError>;
  }
>()("concordia/cloud/npmRelease") {}

export const layer = Layer.succeed(
  NpmRelease,
  NpmRelease.of({ get: Effect.fn("NpmRelease.get")(() => Effect.succeed(null)) }),
);
