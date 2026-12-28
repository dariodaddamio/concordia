import type { ProviderHook } from "@concordia/contracts";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** The provider could not list its hooks or save a person's trust in them. */
export class ProviderHooksError extends Schema.TaggedError<ProviderHooksError>()(
  "ProviderHooksError",
  {
    /** `outdated`: this version of the provider has no way to say. */
    reason: Schema.Literals(["outdated", "failed"]),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return this.reason === "outdated"
      ? "This version of the provider cannot list its hooks."
      : "The provider could not list its hooks.";
  }
}

export interface ProviderHookListing {
  readonly hooks: ReadonlyArray<ProviderHook>;
  readonly warnings: ReadonlyArray<string>;
}

/** An account's hooks, as the provider that runs them sees them. */
export interface ProviderRulesController {
  /** The command of the program that holds the rules. */
  readonly program: string;
  /** The program's name for this provider. */
  readonly host: "claude" | "codex";
  /** The folder the program writes the hooks to. */
  readonly folder: string;
  /** Where the provider's hooks, and so the program itself, are looked up. */
  readonly searchPath: string | undefined;
  /** Files that decide the answer, so a change to one means asking again. */
  readonly files: ReadonlyArray<string>;
  /** Whether the program's hooks are written in the folder, read without starting the provider. */
  readonly hasRuleHooks: Effect.Effect<boolean>;
  readonly list: Effect.Effect<ProviderHookListing, ProviderHooksError>;
  /**
   * Saves a person's trust in exactly these definitions, through the provider. A hook that changed
   * meanwhile stays untrusted, because its hash is another one. Absent when the provider runs the
   * hooks in its settings without asking.
   */
  readonly trust?: (
    hooks: ReadonlyArray<{ readonly id: string; readonly hash: string }>,
  ) => Effect.Effect<void, ProviderHooksError>;
  /** Makes hooks the program just wrote visible to the account. */
  readonly afterInstall?: Effect.Effect<void>;
  /** Lets running sessions finish their turn, then start again with the hooks as they are now. */
  readonly reload?: Effect.Effect<void>;
}
