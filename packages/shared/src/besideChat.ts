import {
  BESIDE_CHAT_MAX_ITEMS,
  BesideChatItem,
  BesideChatShow,
  type BesideChatFile,
} from "@concordia/contracts";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import { htmlRenderFileName, type HtmlRenderReference } from "./htmlRender.ts";

export const SHOW_BESIDE_CHAT_TOOL_NAME = "show_beside_chat";
/** The key a tool result carries its show under. Server SQL and retention look for it. */
export const BESIDE_CHAT_OUTPUT_KEY = "besideChat";

const isShow = Schema.is(BesideChatShow);

export function readBesideChatShow(value: unknown): BesideChatShow | undefined {
  return isShow(value) && value.items.length <= BESIDE_CHAT_MAX_ITEMS ? value : undefined;
}

export const besideChatShowsEqual = (left: BesideChatShow, right: BesideChatShow) =>
  Equal.equals(left, right);

export const isBesideChatFile = (item: BesideChatItem): item is BesideChatFile =>
  item.kind !== "web";

/** A page from `html_render` is a show of one item, so it opens in the same place. */
export function htmlRenderShow({ attachmentId, title }: HtmlRenderReference): BesideChatShow {
  return {
    // The end of an attachment id is its unique part, and the whole can be too long for a show.
    id: `page-${attachmentId.slice(-41)}`,
    title,
    items: [
      {
        id: "1",
        kind: "page",
        attachmentId,
        name: htmlRenderFileName(title),
        mimeType: "text/html",
      },
    ],
  };
}

/**
 * Mermaid lays out DOM before its SVG is sanitized, so a diagram that names resources, markup or
 * configuration could start requests. Node metadata is YAML, whose escaped or aliased image keys
 * cannot be checked lexically.
 */
export const mermaidSourceLoadsResources = (source: string) =>
  /%%\s*\{|^\s*---|<\/?[A-Za-z]|<[!?]|@\s*\{|\b(?:img|image)\s*:|url\s*\(|@import|(?:https?|data|blob|file):/im.test(
    source,
  );
