import type { ProviderHook } from "@concordia/contracts";
import type { ProviderRulesController } from "@concordia/provider-core/server/rules";
import * as HostProcess from "@concordia/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { claudeManagedSettingsPaths } from "../Drivers/ClaudeSkills.ts";
import {
  isRulesCommand,
  mentionsRulesHooks,
  parseHooksFile,
  withoutLoneLock,
} from "./rulesProgramHooks.ts";

const encodeInput = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/**
 * Claude Code has no trust step for hooks: it runs what its settings files name and picks up edits
 * while it runs. In the terminal a new folder's trust dialog comes first, but sessions Concordia
 * starts count as trusted. So an installed hook is on, unless a setting turns hooks off.
 */
export const makeClaudeRules = Effect.fn("makeClaudeRules")(function* (options: {
  readonly program: string;
  readonly folder: string;
  readonly environment: NodeJS.ProcessEnv;
}) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const settingsFile = path.join(options.folder, "settings.json");
  const managedFiles = claudeManagedSettingsPaths(path, platform, options.environment);
  const read = (file: string) =>
    fileSystem.readFileString(file).pipe(Effect.orElseSucceed(() => undefined));

  return {
    program: options.program,
    host: "claude",
    folder: options.folder,
    searchPath: options.environment.PATH ?? options.environment.Path,
    files: [settingsFile, ...managedFiles],
    hasRuleHooks: read(settingsFile).pipe(
      Effect.map(
        (contents) =>
          contents !== undefined && mentionsRulesHooks(options.program, "claude", contents),
      ),
    ),
    list: Effect.gen(function* () {
      const warnings: Array<string> = [];
      const load = Effect.fnUntraced(function* (file: string) {
        const contents = yield* read(file);
        if (contents === undefined) return { file, settings: undefined };
        const settings = parseHooksFile(contents);
        if (settings === undefined) warnings.push(`${file}: Claude Code cannot read this file.`);
        return { file, settings };
      });
      const managed = yield* Effect.forEach(managedFiles, load);
      const user = yield* load(settingsFile);
      const policy = {
        disabled: managed.findLast(({ settings }) => settings?.disableAllHooks !== undefined)
          ?.settings?.disableAllHooks,
        only: managed.some(({ settings }) => settings?.allowManagedHooksOnly === true),
      };
      const toHooks = (
        { file, settings }: typeof user,
        isUserFile: boolean,
        enabled: boolean,
      ): ReadonlyArray<ProviderHook> =>
        Object.entries(settings?.hooks ?? {}).flatMap(([event, groups]) =>
          groups.flatMap((group, groupIndex) =>
            group.hooks.map((hook, index) => {
              const id = `${file}:${event}:${groupIndex}:${index}`;
              const command =
                hook.command ??
                hook.url ??
                (hook.server !== undefined && hook.tool !== undefined
                  ? `${hook.server}: ${hook.tool}${hook.input === undefined ? "" : ` ${encodeInput(hook.input)}`}`
                  : (hook.prompt ?? hook.type ?? "?"));
              return {
                id,
                // Nothing here is ever trusted by its hash.
                hash: id,
                owner:
                  isUserFile &&
                  hook.command !== undefined &&
                  isRulesCommand(options.program, "claude", hook.command)
                    ? "rules"
                    : "other",
                event,
                matcher: group.matcher ?? null,
                command,
                async: hook.async === true || hook.asyncRewake === true,
                timeoutSeconds: hook.timeout ?? null,
                statusMessage: hook.statusMessage ?? null,
                contextLimitTokens: null,
                undisclosed: null,
                file,
                trust: "notNeeded",
                enabled,
              };
            }),
          ),
        );
      return {
        hooks: withoutLoneLock(options.program, [
          ...toHooks(
            user,
            true,
            !policy.only && (policy.disabled ?? user.settings?.disableAllHooks) !== true,
          ),
          ...managed.flatMap((file) => toHooks(file, false, policy.disabled !== true)),
        ]),
        warnings,
      };
    }).pipe(Effect.withSpan("ClaudeRules.list")),
  } satisfies ProviderRulesController;
});
