import type { ProviderHook } from "@concordia/contracts";
import {
  ProviderHooksError,
  type ProviderRulesController,
} from "@concordia/provider-core/server/rules";
import { resolveProviderProbeTimeoutMs } from "@concordia/provider-core/server/snapshotProbe";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as CodexClient from "effect-codex-app-server/client";
import * as CodexErrors from "effect-codex-app-server/errors";
import type * as CodexSchema from "effect-codex-app-server/schema";

import type { makeCodexAppServerHelper } from "../CodexProvider.ts";
import { isSameFolder } from "../providerAccountFolder.ts";
import { isRulesCommand, mentionsRulesHooks, withoutLoneLock } from "./rulesProgramHooks.ts";

type CodexHook = CodexSchema.V2HooksListResponse["data"][number]["hooks"][number];

const isRequestError = Schema.is(CodexErrors.CodexAppServerRequestError);

// Codex before `hooks/list` rejects the request while parsing it, not as a missing method.
const isUnknownMethod = (error: unknown) =>
  isRequestError(error) &&
  (error.code === -32601 ||
    (error.code === -32600 && error.errorMessage.includes("unknown variant `hooks/list`")));

const describeHandler = (hook: CodexHook) =>
  hook.handlerType === "command"
    ? hook.command
    : hook.handlerType === "mcpTool"
      ? `${hook.server}: ${hook.tool}`
      : hook.handlerType;

const TRUST = {
  managed: "notNeeded",
  trusted: "trusted",
  untrusted: "new",
  modified: "changed",
} as const satisfies Record<CodexHook["trustStatus"], ProviderHook["trust"]>;

/**
 * Codex skips a hook until its config names the hash of that exact definition. This reads and
 * writes both the way Codex's own `/hooks` screen does, through its app server, which owns
 * `config.toml`. Listing starts no session, so it runs no hook and needs no sign-in.
 */
export const makeCodexRules = Effect.fn("makeCodexRules")(function* (options: {
  readonly program: string;
  /** The folder this account's Codex uses. */
  readonly folder: string;
  /** Where that folder's hooks file really lives, when several accounts share one. */
  readonly installFolder: string;
  readonly launch: {
    readonly binaryPath: string;
    readonly homePath: string;
    readonly launchArgs: string;
    readonly environment: NodeJS.ProcessEnv;
  };
  readonly helper: Effect.Success<ReturnType<typeof makeCodexAppServerHelper>>;
  readonly afterInstall: Effect.Effect<void>;
  readonly reload: Effect.Effect<void>;
}) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const services = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const { folder, launch } = options;
  const hooksFile = path.join(folder, "hooks.json");
  const timeout = resolveProviderProbeTimeoutMs("codex", 20_000, launch.environment);

  const withClient = <A>(
    use: (
      client: CodexClient.CodexAppServerClient["Service"],
    ) => Effect.Effect<A, CodexErrors.CodexAppServerError>,
  ) =>
    options.helper
      // A refused request says nothing about the process, so it must not restart it.
      .withClient(launch, (client) => Effect.result(use(client)))
      .pipe(
        Effect.flatMap(Effect.fromResult),
        Effect.timeout(timeout),
        Effect.mapError(
          (cause) =>
            new ProviderHooksError({
              reason: isUnknownMethod(cause) ? "outdated" : "failed",
              cause,
            }),
        ),
      );

  const isRulesFile = Effect.fnUntraced(
    function* (sourcePath: string) {
      const file = sourcePath.replace(/^\\\\\?\\/, "");
      return (
        path.basename(file).toLowerCase() === "hooks.json" &&
        (yield* isSameFolder(path.dirname(file), folder))
      );
    },
    (effect) => Effect.provide(effect, services),
  );

  const toHook = Effect.fnUntraced(function* (hook: CodexHook) {
    const isRule =
      hook.handlerType === "command" &&
      hook.source === "user" &&
      isRulesCommand(options.program, "codex", hook.command) &&
      (yield* isRulesFile(hook.sourcePath).pipe(Effect.provide(services)));
    return {
      id: hook.key,
      hash: hook.currentHash,
      owner: isRule ? "rules" : "other",
      event: hook.eventName,
      matcher: hook.matcher ?? null,
      command: describeHandler(hook),
      async: hook.handlerType === "command" && hook.async === true,
      timeoutSeconds: hook.timeoutSec,
      statusMessage: hook.statusMessage ?? null,
      contextLimitTokens: hook.additionalContextLimit ?? null,
      // Codex hashes these but never lists them.
      undisclosed:
        hook.handlerType === "command" ? null : hook.handlerType === "mcpTool" ? "input" : "prompt",
      file: hook.sourcePath,
      trust: TRUST[hook.trustStatus],
      enabled: hook.enabled,
    } satisfies ProviderHook;
  });

  return {
    program: options.program,
    host: "codex",
    folder: options.installFolder,
    searchPath: launch.environment.PATH ?? launch.environment.Path,
    files: [hooksFile, path.join(folder, "config.toml")],
    hasRuleHooks: fileSystem.readFileString(hooksFile).pipe(
      Effect.map((contents) => mentionsRulesHooks(options.program, "codex", contents)),
      Effect.orElseSucceed(() => false),
    ),
    // The account's own folder as the working directory leaves out every project's hooks.
    list: withClient((client) => client.request("hooks/list", { cwds: [folder] })).pipe(
      Effect.flatMap(({ data }) =>
        Effect.forEach(
          data.flatMap((entry) => entry.hooks),
          toHook,
        ).pipe(
          Effect.map((hooks) => ({
            hooks: withoutLoneLock(options.program, hooks),
            warnings: data.flatMap((entry) => [
              ...entry.errors.map((error) => `${error.path}: ${error.message}`),
              ...entry.warnings,
            ]),
          })),
        ),
      ),
      // An updated Codex is asked next time, not the old process that is still running.
      Effect.tapError(() => options.helper.invalidateAll),
      Effect.withSpan("CodexRules.list"),
    ),
    trust: Effect.fn("CodexRules.trust")(function* (hooks) {
      yield* withClient((client) =>
        client.request("config/batchWrite", {
          edits: [
            {
              keyPath: "hooks.state",
              value: Object.fromEntries(hooks.map(({ id, hash }) => [id, { trusted_hash: hash }])),
              mergeStrategy: "upsert",
            },
          ],
          reloadUserConfig: true,
        }),
      );
      // The next read must come from a Codex that knows nothing of this write.
      yield* options.helper.invalidateAll;
    }),
    afterInstall: options.afterInstall,
    reload: options.reload,
  } satisfies ProviderRulesController;
});
