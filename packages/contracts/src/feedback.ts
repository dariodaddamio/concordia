import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

export const FEEDBACK_TEXT_MAX_LENGTH = 20_000;
export const FEEDBACK_MAX_FILES = 12;
const FEEDBACK_MAX_MENTIONS = 50;
/** Per file, as base64: a picture is made smaller than this before it is attached. */
const FEEDBACK_FILE_MAX_BASE64_LENGTH = 8_000_000;

/** What a chat, an issue or a file adds when it is mentioned: where to find it, nothing in it. */
export const FeedbackMention = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("chat"),
    title: TrimmedNonEmptyString.check(Schema.isMaxLength(500)),
    id: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
  }),
  Schema.Struct({
    kind: Schema.Literal("issue"),
    title: TrimmedNonEmptyString.check(Schema.isMaxLength(500)),
    url: TrimmedNonEmptyString.check(Schema.isMaxLength(2_000)),
  }),
  Schema.Struct({
    kind: Schema.Literal("file"),
    path: TrimmedNonEmptyString.check(Schema.isMaxLength(2_000)),
  }),
]);
export type FeedbackMention = typeof FeedbackMention.Type;

const FeedbackFileName = Schema.String.check(
  Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,80}\.(?:png|jpg|webp|gif|txt|jsonl)$/),
);

export const FeedbackFile = Schema.Struct({
  name: FeedbackFileName,
  /** Base64. */
  data: Schema.String.check(Schema.isMaxLength(FEEDBACK_FILE_MAX_BASE64_LENGTH)),
});
export type FeedbackFile = typeof FeedbackFile.Type;

export const FeedbackVisibility = Schema.Literals(["private", "public"]);
export type FeedbackVisibility = typeof FeedbackVisibility.Type;

/** Where feedback goes from this server, and whether its GitHub sign-in may put it there. */
export const FeedbackTarget = Schema.Struct({
  repository: TrimmedNonEmptyString,
  status: Schema.Literals(["ready", "signed-out", "no-access", "unreachable"]),
  /** Who can read the repository; null when GitHub did not say. */
  visibility: Schema.NullOr(FeedbackVisibility),
  acceptsPictures: Schema.optional(Schema.Boolean),
});
export type FeedbackTarget = typeof FeedbackTarget.Type;

export const FeedbackReport = Schema.Struct({ text: Schema.String });
export type FeedbackReport = typeof FeedbackReport.Type;

export const FeedbackSendInput = Schema.Struct({
  /** Made once per draft. Sending the same id again never opens a second issue. */
  id: Schema.String.check(Schema.isPattern(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/)),
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(FEEDBACK_TEXT_MAX_LENGTH)),
  mentions: Schema.Array(FeedbackMention).check(Schema.isMaxLength(FEEDBACK_MAX_MENTIONS)),
  files: Schema.Array(FeedbackFile).check(Schema.isMaxLength(FEEDBACK_MAX_FILES)),
  /** What the person was told about who can read it. Nothing is sent when that has changed. */
  visibility: FeedbackVisibility,
});
export type FeedbackSendInput = typeof FeedbackSendInput.Type;

export const FeedbackSendResult = Schema.Struct({ url: TrimmedNonEmptyString });
export type FeedbackSendResult = typeof FeedbackSendResult.Type;

const FEEDBACK_SEND_FAILURE_MESSAGES = {
  "signed-out": "GitHub did not accept the sign-in.",
  "no-access": "This GitHub account may not write to the feedback repository.",
  "visibility-changed": "Who can read the feedback repository has changed.",
  "rate-limited": "GitHub asks to wait a while.",
  unreachable: "GitHub could not be reached.",
  refused: "GitHub refused the feedback.",
} as const;

export class FeedbackSendError extends Schema.TaggedError<FeedbackSendError>()(
  "FeedbackSendError",
  {
    reason: Schema.Literals(
      Object.keys(FEEDBACK_SEND_FAILURE_MESSAGES) as Array<
        keyof typeof FEEDBACK_SEND_FAILURE_MESSAGES
      >,
    ),
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {
  override get message(): string {
    return FEEDBACK_SEND_FAILURE_MESSAGES[this.reason];
  }
}
