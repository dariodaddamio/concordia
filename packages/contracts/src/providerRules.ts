import * as Schema from "effect/Schema";

import { ForwardCompatibleArray, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ProviderInstanceId } from "./providerInstance.ts";

/** Whether an account follows the rules of the person's rules program, as its provider reports it. */
export const ProviderRulesState = Schema.Literals([
  "on",
  // The provider skips hooks that nobody accepted, or that were accepted in an older form.
  "untrusted",
  "changed",
  // The hooks are in the account's folder, but the provider does not run them.
  "off",
  // The provider runs some of them, and others are turned off.
  "partial",
  // The program misses some of its own hooks, or some are there in a form that cannot block.
  "incomplete",
  "none",
  // The hooks are in the folder, but the provider or the program could not say more.
  "unknown",
]);
export type ProviderRulesState = typeof ProviderRulesState.Type;

export const ProviderRulesStatus = Schema.Struct({
  instanceId: ProviderInstanceId,
  state: ProviderRulesState,
  /** The rules program's name, for a sentence. */
  program: TrimmedNonEmptyString,
});
export type ProviderRulesStatus = typeof ProviderRulesStatus.Type;

export const ProviderRulesStatuses = Schema.Struct({
  accounts: ForwardCompatibleArray(ProviderRulesStatus),
});
export type ProviderRulesStatuses = typeof ProviderRulesStatuses.Type;

/** `rules`: what the rules program's own installer writes. Everything else is `other`. */
export const ProviderHookOwner = Schema.Literals(["rules", "other"]);
export type ProviderHookOwner = typeof ProviderHookOwner.Type;

/** `notNeeded`: this provider, or an administrator's policy, runs the hook without asking anyone. */
export const ProviderHookTrust = Schema.Literals(["trusted", "new", "changed", "notNeeded"]);
export type ProviderHookTrust = typeof ProviderHookTrust.Type;

const HookId = Schema.NonEmptyString.check(Schema.isMaxLength(8_192));
const HookHash = Schema.NonEmptyString.check(Schema.isMaxLength(512));

export const ProviderHook = Schema.Struct({
  id: HookId,
  /** Names the exact definition shown. Trusting it says nothing about a later version. */
  hash: HookHash,
  owner: ProviderHookOwner,
  /** The provider's own name for the moment it runs, such as `preToolUse`. */
  event: Schema.String,
  /** The provider's filter, such as a list of tools. Null means every time. */
  matcher: Schema.NullOr(Schema.String),
  /** What runs, complete: a shell command, or the tool or prompt of another kind of hook. */
  command: Schema.String,
  /** Runs next to the agent, so whatever it answers, it blocks nothing. */
  async: Schema.Boolean,
  timeoutSeconds: Schema.NullOr(Schema.Finite),
  /** What the provider shows while the hook runs. */
  statusMessage: Schema.NullOr(Schema.String),
  /** How much of its output reaches the chat at once. Zero: all of it. Null: the default. */
  contextLimitTokens: Schema.NullOr(Schema.Finite),
  /** A part of the definition the provider keeps to itself, so nobody can accept it unseen. */
  undisclosed: Schema.NullOr(Schema.Literals(["input", "prompt"])),
  file: Schema.String,
  trust: ProviderHookTrust,
  enabled: Schema.Boolean,
});
export type ProviderHook = typeof ProviderHook.Type;

export const ProviderRulesReport = Schema.Struct({
  instanceId: ProviderInstanceId,
  state: ProviderRulesState,
  /** False when the provider runs hooks from its settings without asking anyone. */
  asksForTrust: Schema.Boolean,
  program: Schema.Struct({
    name: TrimmedNonEmptyString,
    installed: Schema.Boolean,
    version: Schema.NullOr(TrimmedNonEmptyString),
    /** The program's own answer to whether all its hooks are in the account. Null: it gave none. */
    complete: Schema.NullOr(Schema.Boolean),
  }),
  hooks: Schema.Array(ProviderHook),
  /** Why the hooks could not be listed: a provider too old to say, or one that failed. */
  unlisted: Schema.NullOr(Schema.Literals(["outdated", "failed"])),
  /** The provider's own warnings, such as a hooks file it could not read. */
  warnings: Schema.Array(Schema.String),
});
export type ProviderRulesReport = typeof ProviderRulesReport.Type;

export const ProviderRulesTrustInput = Schema.Struct({
  instanceId: ProviderInstanceId,
  owner: ProviderHookOwner,
  /** Exactly the hooks the person was shown and accepted. */
  hooks: Schema.NonEmptyArray(Schema.Struct({ id: HookId, hash: HookHash })).check(
    Schema.isMaxLength(256),
  ),
});
export type ProviderRulesTrustInput = typeof ProviderRulesTrustInput.Type;

export const ProviderRulesTrustResult = Schema.Struct({
  /**
   * - `trusted`: the provider reports every accepted hook as trusted.
   * - `changed`: the hooks are no longer the ones shown, so nothing was accepted.
   * - `unconfirmed`: accepted, but the provider does not report all of them as trusted.
   */
  outcome: Schema.Literals(["trusted", "changed", "unconfirmed"]),
  report: ProviderRulesReport,
});
export type ProviderRulesTrustResult = typeof ProviderRulesTrustResult.Type;
