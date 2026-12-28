import { expandHomePath } from "@concordia/provider-core/server/pathExpansion";
import * as HostProcess from "@concordia/shared/HostProcess";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";

/** T3 Code's folder on this computer, whether or not it exists. */
export const t3CodeHome = Effect.gen(function* () {
  const path = yield* Path.Path;
  const homeDirectory = yield* HostProcess.HomeDirectory;
  const configured = yield* Config.String("T3CODE_HOME").pipe(Effect.orElseSucceed(() => ""));
  return configured.trim() === ""
    ? path.join(homeDirectory, ".t3")
    : path.resolve(expandHomePath(configured.trim(), homeDirectory));
});
