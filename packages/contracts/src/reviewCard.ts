import * as Schema from "effect/Schema";

import { NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";

const text = (maxLength: number) => TrimmedNonEmptyString.check(Schema.isMaxLength(maxLength));

export const REVIEW_MAX_ITEMS = 20;
const REVIEW_MAX_PIECES = 6;
export const REVIEW_MAX_PINS = 50;
/** Text and diffs travel in every copy of the chat, so a whole review shares this many characters. */
export const REVIEW_MAX_TEXT_CHARS = 120_000;
export const REVIEW_DEFAULT_VERDICTS = ["Good", "Change it", "Not now"] as const;

const ReviewPicture = Schema.Union([
  Schema.Struct({ attachmentId: text(256), mimeType: text(100) }),
  Schema.Struct({ path: text(4096) }),
]);
export type ReviewPicture = typeof ReviewPicture.Type;

const caption = Schema.optionalKey(text(300));
export const ReviewPiece = Schema.Union([
  Schema.TaggedStruct("picture", { picture: ReviewPicture, caption }),
  Schema.TaggedStruct("compare", { before: ReviewPicture, after: ReviewPicture, caption }),
  Schema.TaggedStruct("web", { url: text(2048), caption }),
  Schema.TaggedStruct("text", { text: text(40_000), caption }),
  Schema.TaggedStruct("file", { path: text(4096), caption }),
  Schema.TaggedStruct("diff", { diff: Schema.String.check(Schema.isMaxLength(80_000)), caption }),
]);
export type ReviewPiece = typeof ReviewPiece.Type;

/** Marks a question as one item of a review and holds what the user looks at. */
export const ReviewContent = Schema.Struct({
  pieces: Schema.Array(ReviewPiece).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(REVIEW_MAX_PIECES),
  ),
});
export type ReviewContent = typeof ReviewContent.Type;

const fraction = Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 }));
export const ReviewPin = Schema.Struct({
  /** Zero-based position of the piece in its item. */
  piece: NonNegativeInt,
  /** Which picture of a before and after pair. */
  side: Schema.optionalKey(Schema.Literals(["before", "after"])),
  /** Fractions of the picture's width and height, from its top left corner. */
  x: fraction,
  y: fraction,
  comment: Schema.String.check(Schema.isMaxLength(4000)),
});
export type ReviewPin = typeof ReviewPin.Type;

export const ReviewAnswer = Schema.Struct({
  verdict: Schema.optionalKey(text(256)),
  comment: Schema.optionalKey(text(20_000)),
  pins: Schema.optionalKey(Schema.Array(ReviewPin).check(Schema.isMaxLength(REVIEW_MAX_PINS))),
  /** The chat message that carried this answer. Set by the server. */
  sentIn: Schema.optionalKey(Schema.String),
});
export type ReviewAnswer = typeof ReviewAnswer.Type;

/** Answers by question id. */
export const ReviewAnswers = Schema.Record(Schema.String, ReviewAnswer);
export type ReviewAnswers = typeof ReviewAnswers.Type;

const shownPiece = Schema.Struct({
  picture: Schema.optionalKey(text(4096)),
  before: Schema.optionalKey(text(4096)),
  after: Schema.optionalKey(text(4096)),
  url: Schema.optionalKey(text(2048)),
  text: Schema.optionalKey(text(40_000)),
  file: Schema.optionalKey(text(4096)),
  diff: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(80_000))),
  caption: Schema.optionalKey(text(300)),
});
export type ReviewShownPiece = typeof shownPiece.Type;

export const RequestReviewInput = Schema.Struct({
  items: Schema.Array(
    Schema.Struct({
      id: text(256),
      title: text(120),
      decide: text(500),
      show: Schema.Array(shownPiece).check(
        Schema.isMinLength(1),
        Schema.isMaxLength(REVIEW_MAX_PIECES),
      ),
      verdicts: Schema.optionalKey(
        Schema.Array(text(60)).check(Schema.isMinLength(2), Schema.isMaxLength(6)),
      ),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(REVIEW_MAX_ITEMS)),
  clientRequestId: Schema.optionalKey(text(256)),
});
export type RequestReviewInput = typeof RequestReviewInput.Type;

export const RequestReviewAnswer = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  verdict: Schema.NullOr(Schema.String),
  comment: Schema.optionalKey(Schema.String),
  pins: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        /** The path, address or side the pin sits on, so the agent needs no index. */
        on: Schema.String,
        xPercent: Schema.Number,
        yPercent: Schema.Number,
        comment: Schema.String,
      }),
    ),
  ),
  pictures: Schema.optionalKey(
    Schema.Array(Schema.Struct({ name: Schema.String, path: Schema.String })),
  ),
});
export type RequestReviewAnswer = typeof RequestReviewAnswer.Type;
