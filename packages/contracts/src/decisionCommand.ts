import * as Schema from "effect/Schema";

import {
  NonNegativeInt,
  RuntimeRequestId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";

/** Why a recorded command does not run. `detail` names the part of the command it is about. */
export const DecisionCommandRefusalReason = Schema.Literals([
  "shellSyntax",
  "quote",
  "hiddenCharacter",
  "program",
  "flag",
  "flagValue",
  "pattern",
  "twoCommits",
  "revision",
  "notInCommit",
  "path",
  "secret",
  "closed",
  "folder",
  "repository",
  "programMissing",
  "programUnsafe",
  "busy",
  "changed",
  "tooLarge",
]);
export type DecisionCommandRefusalReason = typeof DecisionCommandRefusalReason.Type;

export const DecisionCommandRefusal = Schema.Struct({
  reason: DecisionCommandRefusalReason,
  detail: Schema.optionalKey(Schema.String),
});
export type DecisionCommandRefusal = typeof DecisionCommandRefusal.Type;

/** Names a recorded command. A client never sends the command itself. */
export const DecisionCommandRef = Schema.Struct({
  threadId: ThreadId,
  requestId: RuntimeRequestId,
  questionId: TrimmedNonEmptyString,
  blockIndex: NonNegativeInt,
});
export type DecisionCommandRef = typeof DecisionCommandRef.Type;

export const DecisionCommandRunInput = Schema.Struct({
  ...DecisionCommandRef.fields,
  /** `decisionCommandVersion` of the text the person read. Another stored text does not run. */
  version: TrimmedNonEmptyString,
  /** Made by the client, so its Stop reaches this run and no other. */
  runId: TrimmedNonEmptyString,
});
export type DecisionCommandRunInput = typeof DecisionCommandRunInput.Type;

export const DecisionCommandStopInput = Schema.Struct({ runId: TrimmedNonEmptyString });
export type DecisionCommandStopInput = typeof DecisionCommandStopInput.Type;

export const DecisionCommandRunResult = Schema.Union([
  Schema.TaggedStruct("refused", DecisionCommandRefusal.fields),
  Schema.TaggedStruct("ran", {
    outcome: Schema.Literals(["done", "partial", "noOutput", "failed", "stopped"]),
    /** Set when `outcome` is `partial`. */
    limit: Schema.optionalKey(Schema.Literals(["time", "size"])),
    output: Schema.String,
    exitCode: Schema.NullOr(Schema.Number),
  }),
]);
export type DecisionCommandRunResult = typeof DecisionCommandRunResult.Type;

export class DecisionCommandError extends Schema.TaggedError<DecisionCommandError>()(
  "DecisionCommandError",
  { stage: Schema.Literals(["load", "start", "read"]), cause: Schema.Defect() },
) {
  override get message(): string {
    return this.stage === "load"
      ? "Could not read the recorded command."
      : this.stage === "start"
        ? "Could not start the recorded command."
        : "Could not read the command's output.";
  }
}
