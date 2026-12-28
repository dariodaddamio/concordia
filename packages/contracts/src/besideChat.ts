import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

const text = (maxLength: number) => TrimmedNonEmptyString.check(Schema.isMaxLength(maxLength));

export const BESIDE_CHAT_MAX_ITEMS = 24;
const BESIDE_CHAT_MAX_TITLE = 120;
/** A show travels with its chat item, so its reference has to stay small. */
export const BESIDE_CHAT_MAX_REFERENCE_BYTES = 6_000;

/** What an agent calls a show, or an item in it, to replace it or to ask about it. */
export const BesideChatId = Schema.String.check(
  Schema.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/),
);

const caption = Schema.optionalKey(text(200));

const BesideChatFile = Schema.Struct({
  id: BesideChatId,
  kind: Schema.Literals(["page", "image", "video", "diagram", "note"]),
  attachmentId: text(256),
  /** Names the saved file, so it carries the extension. */
  name: text(200),
  mimeType: text(100),
  caption,
  /** Pictures of one group are shown together. */
  group: Schema.optionalKey(text(40)),
});
export type BesideChatFile = typeof BesideChatFile.Type;

const BesideChatLink = Schema.Struct({
  id: BesideChatId,
  kind: Schema.Literal("web"),
  url: text(2048),
  caption,
});

export const BesideChatItem = Schema.Union([BesideChatFile, BesideChatLink]);
export type BesideChatItem = typeof BesideChatItem.Type;

/** What a tool call showed beside the chat. */
export const BesideChatShow = Schema.Struct({
  id: BesideChatId,
  title: text(BESIDE_CHAT_MAX_TITLE),
  layout: Schema.optionalKey(Schema.Literal("grid")),
  items: Schema.Array(BesideChatItem).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(BESIDE_CHAT_MAX_ITEMS),
  ),
});
export type BesideChatShow = typeof BesideChatShow.Type;

export const ShowBesideChatInput = Schema.Struct({
  id: Schema.optionalKey(BesideChatId).annotate({
    description:
      "Name for this tab, such as login-mockup. Pass the same id again to replace what the tab shows.",
  }),
  title: text(BESIDE_CHAT_MAX_TITLE).annotate({ description: "Short tab title." }),
  layout: Schema.optionalKey(Schema.Literals(["viewer", "grid"])).annotate({
    description: "viewer: one item large. grid: all at once, for icons and assets.",
  }),
  items: Schema.Array(
    Schema.Struct({
      id: Schema.optionalKey(BesideChatId).annotate({
        description: "Names the item so an ask_question option can show it. Default: 1, 2, 3.",
      }),
      path: Schema.optionalKey(text(4096)).annotate({
        description:
          "Absolute path to a picture, GIF, video, .html page, .mmd diagram or .md note.",
      }),
      html: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(512_000))).annotate({
        description: "A page as text. The html_render page rules apply.",
      }),
      mermaid: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(50_000))).annotate({
        description: "Mermaid source without HTML tags, links or config.",
      }),
      markdown: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(100_000))),
      url: Schema.optionalKey(text(2048)).annotate({
        description: "http or https, such as http://localhost:3000.",
      }),
      caption,
      group: Schema.optionalKey(text(40)).annotate({
        description:
          "Pictures with the same group appear together, each as large as the panel allows, with their captions. Use it for before and after, or for options to compare.",
      }),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(BESIDE_CHAT_MAX_ITEMS)),
});
export type ShowBesideChatInput = typeof ShowBesideChatInput.Type;
