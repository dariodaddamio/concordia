import * as Schema from "effect/Schema";

import { ForwardCompatibleArray, IsoDateTime, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ProviderDriverKind, ProviderInstanceId } from "./providerInstance.ts";

/** Names an account folder without its path. The server looks the folder up again for every action. */
const FoundAccountId = Schema.String.check(Schema.isPattern(/^[0-9a-f]{32}$/u));

/** Why the server will not remove an account's folder, whoever asks. */
const FoundAccountKeepReason = Schema.Literals([
  /** `~/.claude` or `~/.codex`, which other programs use too. */
  "default",
  /** A Concordia account names this folder, also one that is turned off. */
  "concordia",
  /** Named in `CLAUDE_CONFIG_DIR` or `CODEX_HOME`, or not one of the places Concordia looks in. */
  "chosen",
  /** Holds another account's folder, or files another account's folder links to. */
  "shared",
  /** A link that leads out of the known places, or a folder that cannot be read. */
  "unreachable",
]);

export const FoundAccountSignIn = Schema.Struct({
  /**
   * `concordia`: a running Concordia account already reports its own sign-in. `unchecked`: nobody
   * asked, and the list does not ask by itself, because the provider's command writes to the folder.
   */
  status: Schema.Literals([
    "concordia",
    "unchecked",
    "signedIn",
    "signedOut",
    "cliMissing",
    "failed",
  ]),
  email: Schema.optionalKey(TrimmedNonEmptyString),
});
export type FoundAccountSignIn = typeof FoundAccountSignIn.Type;

export const FoundAccount = Schema.Struct({
  id: FoundAccountId,
  driver: ProviderDriverKind,
  folder: TrimmedNonEmptyString,
  /** Other known places that lead to the same folder. */
  linkedFrom: Schema.Array(TrimmedNonEmptyString),
  /** Set when Concordia leaves the folder alone and knows nothing about what is in it. */
  problem: Schema.NullOr(Schema.Literals(["linkedElsewhere", "unreadable"])),
  /** Concordia made the folder itself, so there is nothing to move. */
  inConcordia: Schema.Boolean,
  /** The Concordia accounts that use the folder. */
  usedBy: Schema.Array(ProviderInstanceId),
  signIn: FoundAccountSignIn,
  /** The newest change to its chats, not to its settings or its login. */
  lastUsedAt: Schema.NullOr(IsoDateTime),
  /** Null while it is measured. `complete` is false when only part of a huge folder was counted. */
  size: Schema.NullOr(Schema.Struct({ bytes: Schema.Finite, complete: Schema.Boolean })),
  keepReason: Schema.NullOr(FoundAccountKeepReason),
});
export type FoundAccount = typeof FoundAccount.Type;

/**
 * Another app's sign-in on this computer. Concordia cannot work with it, because the app keeps it
 * for itself, but its owner can sign in to the same account once more.
 */
export const FoundApp = Schema.Struct({
  app: Schema.Literals(["cursor", "grok", "antigravity"]),
  /** The provider that reaches the same account. */
  driver: ProviderDriverKind,
});
export type FoundApp = typeof FoundApp.Type;

export const FoundAccounts = Schema.Struct({
  accounts: ForwardCompatibleArray(FoundAccount),
  /** Absent on servers that do not look for them. */
  apps: Schema.optionalKey(ForwardCompatibleArray(FoundApp)),
});
export type FoundAccounts = typeof FoundAccounts.Type;

export const FoundAccountUseInput = Schema.Struct({
  accountId: FoundAccountId,
  displayName: TrimmedNonEmptyString.check(Schema.isMaxLength(256)),
});
export type FoundAccountUseInput = typeof FoundAccountUseInput.Type;

export const FoundAccountUseResult = Schema.Struct({ instanceId: ProviderInstanceId });
export type FoundAccountUseResult = typeof FoundAccountUseResult.Type;

export const FoundAccountCheckInput = Schema.Struct({ accountId: FoundAccountId });
export type FoundAccountCheckInput = typeof FoundAccountCheckInput.Type;

export const FoundAccountRemoveInput = Schema.Struct({ accountId: FoundAccountId });
export type FoundAccountRemoveInput = typeof FoundAccountRemoveInput.Type;

const FOUND_ACCOUNT_MESSAGES = {
  gone: "This account is no longer there. Look at the list again.",
  default: "Other programs use this folder too, so Concordia does not remove it.",
  concordia: "Concordia uses this account. Stop using it first.",
  chosen: "This folder was chosen by hand, so Concordia does not remove it.",
  shared: "Another account keeps files in this folder, so Concordia does not remove it.",
  sharedUnknown:
    "Concordia could not check whether another account keeps files in this folder, so it stays.",
  unreachable: "Concordia cannot read this folder or it leads somewhere else, so it stays.",
  inUse: "A program is using this account. Close it, then try again.",
  useUnknown: "Concordia could not check whether a program uses this account, so it stays.",
  noRecycleBin: "The recycle bin is not available for this folder, so nothing was removed.",
  failed: "That did not work. Look at the list again.",
} as const;

/** The message is fixed by `reason`: folder paths stay out of errors and logs. */
export class FoundAccountError extends Schema.TaggedError<FoundAccountError>()(
  "FoundAccountError",
  {
    reason: Schema.Literals([
      "gone",
      "default",
      "concordia",
      "chosen",
      "shared",
      "sharedUnknown",
      "unreachable",
      "inUse",
      "useUnknown",
      "noRecycleBin",
      "failed",
    ]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return FOUND_ACCOUNT_MESSAGES[this.reason];
  }
}
