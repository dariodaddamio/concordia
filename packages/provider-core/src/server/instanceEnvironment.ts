import type { ProviderInstanceEnvironmentVariable } from "@concordia/contracts";
import { stripAppImageRuntimeEnv } from "@concordia/shared/appImageRuntimeEnv";
import * as HostProcess from "@concordia/shared/HostProcess";
import { vendorCliInstallDirectories } from "@concordia/shared/vendorCliInstall";
import * as Effect from "effect/Effect";

import { expandHomeVariable, HOME_PATH_VARIABLES } from "./pathExpansion.ts";

/**
 * Appends the vendor CLI install folders after PATH's own entries, so a CLI Concordia just installed
 * resolves by name without a restart and never shadows the user's copy. A PATH-less env stays so.
 * Only for envs that run those CLIs. `installEnv` locates the folders when `env` is an overlay.
 */
export const withVendorCliInstallPath = Effect.fnUntraced(function* (
  env: NodeJS.ProcessEnv,
  installEnv: NodeJS.ProcessEnv = env,
) {
  const platform = yield* HostProcess.Platform;
  const windows = platform === "win32";
  const key = windows
    ? Object.keys(env).findLast((name) => name.toUpperCase() === "PATH")
    : "PATH" in env
      ? "PATH"
      : undefined;
  const current = key === undefined ? undefined : env[key];
  if (key === undefined || current === undefined) return env;
  const delimiter = windows ? ";" : ":";
  const normalize = (entry: string) => {
    const trimmed = entry.replace(/[\\/]+$/u, "");
    return windows ? trimmed.toLowerCase() : trimmed;
  };
  const present = new Set(current.split(delimiter).map(normalize));
  const missing = vendorCliInstallDirectories({
    platform,
    home: yield* HostProcess.HomeDirectory,
    env: installEnv,
  }).filter((directory) => !present.has(normalize(directory)));
  if (missing.length === 0) return env;
  return { ...env, [key]: [current, ...missing].join(delimiter) };
});

/** Windows CLIs find these in any letter case; a copied environment finds only the exact name. */
function withExactHomeVariableNames(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const inexact = Object.keys(env).filter(
    (name) => !HOME_PATH_VARIABLES.has(name) && HOME_PATH_VARIABLES.has(name.toUpperCase()),
  );
  if (inexact.length === 0) return env;
  const next = { ...env };
  for (const name of inexact) {
    next[name.toUpperCase()] ??= next[name];
    delete next[name];
  }
  return next;
}

/** An instance's variables as saved, or as a driver receives them. */
export type ProviderLaunchEnvironment = ReadonlyArray<
  Omit<ProviderInstanceEnvironmentVariable, "value"> & {
    readonly value: ProviderInstanceEnvironmentVariable["value"] | undefined;
  }
>;

export const mergeProviderInstanceEnvironment = Effect.fn(function* (
  environment: ProviderLaunchEnvironment | undefined,
  baseEnv: NodeJS.ProcessEnv = process.env,
) {
  // Commands the agent runs inherit this env; the AppImage mount's libraries would shadow the system's.
  const strippedEnv = stripAppImageRuntimeEnv(baseEnv);
  const windows = (yield* HostProcess.Platform) === "win32";
  const hostEnv = windows ? withExactHomeVariableNames(strippedEnv) : strippedEnv;
  if (!environment || environment.length === 0) {
    return hostEnv;
  }

  const home = yield* HostProcess.HomeDirectory;
  const next: NodeJS.ProcessEnv = { ...hostEnv };
  for (const variable of environment) {
    // Windows reads names without regard to case, and a child gets the first spelling in sort
    // order. Upper case sorts first, so the configured value wins even where a spawn merges the
    // parent environment back in.
    const name = windows ? variable.name.toUpperCase() : variable.name;
    if (windows) {
      for (const inherited of Object.keys(next)) {
        if (inherited.toUpperCase() === name) delete next[inherited];
      }
    }
    // No value: an unresolved secret reference (the registry resolves it for the provider) or a
    // name the instance must not inherit. Undefined, not absent, so a spawn that merges the server's
    // environment back in drops it too; Windows keeps only the first spelling, so this one covers all.
    if (typeof variable.value !== "string") next[name] = undefined;
    else next[name] = expandHomeVariable(name, variable.value, home);
  }
  return next;
});
