import type { ProviderHook, ProviderRulesState } from "@concordia/contracts";
import { fromLenientJson } from "@concordia/shared/schemaJson";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

type Host = "claude" | "codex";

const LOCK_MISSING =
  "lock is not installed, so edits are blocked. Install it: https://github.com/dariodaddamio/lock";

// Word for word what Lock's installer writes: a blocked call shows the agent the text in here.
const lockCommands = (host: Host): ReadonlyArray<string> => [
  `lock hook ${host}`,
  `command -v lock >/dev/null 2>&1 || { echo '${LOCK_MISSING}' >&2; exit 2; }; lock hook ${host}`,
  `command -v lock >/dev/null 2>&1 && lock hook ${host}; exit 0`,
];

/** The only commands the rules program installs. Anything added makes it another command. */
export const isRulesCommand = (program: string, host: Host, command: string) =>
  (command.startsWith(`${program} hook ${host} `) && /^[\w-]+(?: [\w-]+)*$/.test(command)) ||
  lockCommands(host).includes(command);

/** Lock can be installed by itself. Its hooks are rules only next to the rules program's own. */
export const withoutLoneLock = (
  program: string,
  hooks: ReadonlyArray<ProviderHook>,
): ReadonlyArray<ProviderHook> =>
  hooks.some((hook) => hook.owner === "rules" && hook.command.startsWith(`${program} `))
    ? hooks
    : hooks.map((hook) => ({ ...hook, owner: "other" }));

const HookEntry = Schema.Struct({
  type: Schema.optionalKey(Schema.String),
  command: Schema.optionalKey(Schema.String),
  url: Schema.optionalKey(Schema.String),
  prompt: Schema.optionalKey(Schema.String),
  server: Schema.optionalKey(Schema.String),
  tool: Schema.optionalKey(Schema.String),
  input: Schema.optionalKey(Schema.Unknown),
  async: Schema.optionalKey(Schema.Boolean),
  asyncRewake: Schema.optionalKey(Schema.Boolean),
  statusMessage: Schema.optionalKey(Schema.String),
  timeout: Schema.optionalKey(Schema.Finite),
});
const HookGroup = Schema.Struct({
  matcher: Schema.optionalKey(Schema.String),
  hooks: Schema.Array(HookEntry),
});
// Only what concerns hooks is decoded: Claude's settings can hold an API key next to it.
const HooksFile = Schema.Struct({
  hooks: Schema.optionalKey(Schema.Record(Schema.String, Schema.Array(HookGroup))),
  disableAllHooks: Schema.optionalKey(Schema.Boolean),
  allowManagedHooksOnly: Schema.optionalKey(Schema.Boolean),
});
const decodeHooksFile = Schema.decodeUnknownOption(fromLenientJson(HooksFile));

/** The hook settings in a Claude `settings.json` or Codex `hooks.json`; undefined when unreadable. */
export const parseHooksFile = (contents: string) =>
  Option.getOrUndefined(decodeHooksFile(contents));

/** Whether the program wrote hooks into this file, also when something else broke the file since. */
export const mentionsRulesHooks = (program: string, host: Host, contents: string) =>
  contents.includes(`${program} hook ${host} `);

/** What the account's rules come down to. Everything the provider would skip outranks "on". */
export function rulesState(input: {
  /** Undefined when the provider could not list them. */
  readonly hooks: ReadonlyArray<ProviderHook> | undefined;
  readonly hasRuleHooks: boolean;
  readonly program: { readonly installed: boolean; readonly complete: boolean | null };
}): ProviderRulesState {
  if (input.hooks === undefined) return input.hasRuleHooks ? "unknown" : "none";
  const rules = input.hooks.filter((hook) => hook.owner === "rules");
  if (rules.length === 0) return input.hasRuleHooks ? "off" : "none";
  if (rules.some((hook) => hook.trust === "changed")) return "changed";
  if (rules.some((hook) => hook.trust === "new")) return "untrusted";
  // The hooks call the program, so without it they fail and the provider carries on.
  if (!input.program.installed || rules.every((hook) => !hook.enabled)) return "off";
  if (rules.some((hook) => !hook.enabled)) return "partial";
  // The program compares only the commands, and writes no hook that cannot block.
  if (rules.some((hook) => hook.async)) return "incomplete";
  if (input.program.complete === null) return "unknown";
  return input.program.complete ? "on" : "incomplete";
}
