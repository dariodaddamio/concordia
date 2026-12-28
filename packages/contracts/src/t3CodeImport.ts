import * as Schema from "effect/Schema";

import { NonNegativeInt } from "./baseSchemas.ts";

export const T3CodeImportInput = Schema.Struct({
  /** Whether the caller can take over the T3 Code desktop app's own settings, as its app can. */
  clientSettings: Schema.Boolean,
});
export type T3CodeImportInput = typeof T3CodeImportInput.Type;

/** What one import adds. A chat is one a person sees; the subagents below it are not counted. */
export const T3CodeImportCounts = Schema.Struct({
  projects: NonNegativeInt,
  chats: NonNegativeInt,
  attachments: NonNegativeInt,
  settings: NonNegativeInt,
  keybindings: NonNegativeInt,
  themes: NonNegativeInt,
  /** Provider accounts, added as entries without credentials. */
  accounts: NonNegativeInt,
});
export type T3CodeImportCounts = typeof T3CodeImportCounts.Type;

export const T3CodeImportSummary = Schema.Struct({
  added: T3CodeImportCounts,
  /** Projects and chats that Concordia has already, or had and deleted. */
  alreadyHere: Schema.Struct({ projects: NonNegativeInt, chats: NonNegativeInt }),
  /** Chats an agent is still working in. A later import adds them once they are done. */
  workingChats: NonNegativeInt,
  /** Chats a later import cannot add, because they continue a part of a chat that is not here. */
  unavailableChats: NonNegativeInt,
  /** Added projects whose folder is gone. Their chats can be read, not continued. */
  missingFolders: NonNegativeInt,
  /** Names of added accounts whose key or sign-in stayed in T3 Code. */
  signInAgain: Schema.Array(Schema.String),
});
export type T3CodeImportSummary = typeof T3CodeImportSummary.Type;

export const T3CodeImportPreview = Schema.Union([
  Schema.Struct({ status: Schema.Literal("none") }),
  Schema.Struct({ status: Schema.Literal("found"), summary: T3CodeImportSummary }),
]);
export type T3CodeImportPreview = typeof T3CodeImportPreview.Type;

export const T3CodeImportPhase = Schema.Literals(["reading", "preparing", "files", "chats"]);
export type T3CodeImportPhase = typeof T3CodeImportPhase.Type;

export const T3CodeImportEvent = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("progress"),
    phase: T3CodeImportPhase,
    done: NonNegativeInt,
    /** 0 while the amount is unknown. */
    total: NonNegativeInt,
  }),
  Schema.Struct({
    type: Schema.Literal("finished"),
    summary: T3CodeImportSummary,
    /** `ClientSettings` values of T3 Code's desktop app, for the client that asked to merge. */
    clientSettings: Schema.Record(Schema.String, Schema.Unknown),
  }),
]);
export type T3CodeImportEvent = typeof T3CodeImportEvent.Type;

export const T3CodeImportFailureReason = Schema.Literals([
  "not-found",
  "newer-version",
  "older-version",
  "busy",
  "unreadable",
  "disk-full",
  "already-running",
  "failed",
]);
export type T3CodeImportFailureReason = typeof T3CodeImportFailureReason.Type;

const FAILURE_MESSAGES: Record<T3CodeImportFailureReason, string> = {
  "not-found": "No T3 Code data was found on this computer.",
  "newer-version":
    "This T3 Code is newer than Concordia can read. Update Concordia, then try again. Nothing was changed.",
  "older-version":
    "This T3 Code data is from an older version. Open an up-to-date T3 Code once, then try again. Nothing was changed.",
  busy: "T3 Code is writing too much right now. Wait a moment or close T3 Code, then try again. Nothing was changed.",
  unreadable: "The T3 Code data could not be read. Nothing was changed.",
  "disk-full": "There is not enough free disk space. Nothing was changed.",
  "already-running": "An import from T3 Code is already running.",
  failed: "The import from T3 Code did not work. Nothing was changed.",
};

export class T3CodeImportError extends Schema.TaggedError<T3CodeImportError>()(
  "T3CodeImportError",
  { reason: T3CodeImportFailureReason, cause: Schema.optional(Schema.Defect()) },
) {
  override get message(): string {
    return FAILURE_MESSAGES[this.reason];
  }
}
