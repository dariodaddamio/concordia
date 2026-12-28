import { defaultTreeAdapter, type DefaultTreeAdapterTypes, parse } from "parse5";

type Node = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;

export interface ReadablePage {
  readonly title: string;
  readonly markdown: string;
  /** Those of the main part first. */
  readonly links: ReadonlyArray<{ readonly text: string; readonly url: string }>;
  /** Whether the page runs scripts, which may write text this HTML does not have yet. */
  readonly hasScripts: boolean;
}

const SKIPPED = new Set([
  "script",
  "style",
  "template",
  "noscript",
  "svg",
  "canvas",
  "iframe",
  "object",
  "head",
  "button",
  "select",
  "textarea",
  "input",
  "dialog",
  "audio",
  "video",
]);
const PAGE_FURNITURE = new Set(["nav", "footer"]);
const BLOCKS = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "body",
  "dd",
  "details",
  "div",
  "dl",
  "dt",
  "fieldset",
  "figcaption",
  "figure",
  "form",
  "header",
  "hr",
  "html",
  "main",
  "nav",
  "ol",
  "p",
  "section",
  "summary",
  "table",
  "ul",
  "footer",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
]);
const HEADING = /^h([1-6])$/;
// The parser's time grows with depth times elements, and it blocks the server. Chromium stops at
// 512 levels too.
const MAX_DEPTH = 512;
const MAX_ELEMENTS = 100_000;
// Each level writes its indentation again on every line inside it.
const MAX_INDENTED_LEVELS = 8;
const MIN_MAIN_CHARS = 200;
const MAX_LINK_TEXT_CHARS = 120;
const MAX_LINK_CHARS = 500;

const isElement = (node: Node): node is Element => "tagName" in node;
const childrenOf = (node: Node): ReadonlyArray<Node> =>
  "childNodes" in node ? node.childNodes : [];
const attribute = (element: Element, name: string) =>
  element.attrs.find((candidate) => candidate.name === name)?.value;
const isHidden = (element: Element) =>
  attribute(element, "hidden") !== undefined ||
  /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(
    attribute(element, "style") ?? "",
  );
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

const findAll = (root: Node, matches: (element: Element) => boolean): ReadonlyArray<Element> => {
  const found: Array<Element> = [];
  const pending: Array<Node> = [root];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isElement(node) && matches(node)) found.push(node);
    const children = childrenOf(node);
    for (let index = children.length - 1; index >= 0; index -= 1) pending.push(children[index]!);
  }
  return found;
};

const rawText = (root: Node) => {
  const parts: Array<string> = [];
  const pending: Array<Node> = [root];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if ("value" in node) parts.push(node.value);
    if (isElement(node) && node.tagName === "br") parts.push("\n");
    const children = childrenOf(node);
    for (let index = children.length - 1; index >= 0; index -= 1) pending.push(children[index]!);
  }
  return parts.join("");
};

const codeFence = (text: string) => {
  const longest = Math.max(2, ...[...text.matchAll(/`{3,}/g)].map(([run]) => run.length));
  const fence = "`".repeat(longest + 1);
  return `${fence}\n${text.trimEnd().replace(/^\n+/, "")}\n${fence}`;
};

const inline = (nodes: ReadonlyArray<Node>): string =>
  nodes
    .map((node): string => {
      if ("value" in node) return node.value.replace(/\s+/g, " ");
      if (!isElement(node) || SKIPPED.has(node.tagName) || isHidden(node)) return "";
      if (node.tagName === "br") return "\n";
      if (node.tagName === "code") {
        const code = oneLine(rawText(node));
        return code === "" || code.includes("`") ? code : `\`${code}\``;
      }
      const text = inline(node.childNodes);
      return BLOCKS.has(node.tagName) || node.tagName === "li" ? ` ${text} ` : text;
    })
    .join("");

const tidyLines = (text: string) =>
  text
    .split("\n")
    .map((line) => oneLine(line))
    .filter((line) => line !== "")
    .join("\n");

const rowsOf = (table: Element) =>
  table.childNodes
    .filter(isElement)
    .flatMap((part) => (part.tagName === "tr" ? [part] : part.childNodes.filter(isElement)))
    .filter((row) => row.tagName === "tr")
    .map((row) =>
      row.childNodes
        .filter(isElement)
        .filter((cell) => cell.tagName === "td" || cell.tagName === "th"),
    );

/** Every element with a block somewhere inside it, found in one pass however deep the page nests. */
const blockHolders = (root: Node) => {
  const holders = new Set<Node>();
  for (const block of findAll(root, (element) => BLOCKS.has(element.tagName))) {
    let holder: Node | null = block.parentNode;
    while (holder !== null && !holders.has(holder)) {
      holders.add(holder);
      holder = "parentNode" in holder ? holder.parentNode : null;
    }
  }
  return holders;
};

const markdownBlocks = (root: Node, holders: ReadonlySet<Node>): ReadonlyArray<string> => {
  const write = (nodes: ReadonlyArray<Node>, out: Array<string>, level: number): Array<string> => {
    let run: Array<Node> = [];
    const add = (block: string) => {
      if (block !== "") out.push(block);
    };
    const flush = () => {
      if (run.length > 0) add(tidyLines(inline(run)));
      run = [];
    };
    for (const node of nodes) {
      if (!isElement(node)) {
        run.push(node);
        continue;
      }
      const tag = node.tagName;
      if (SKIPPED.has(tag) || PAGE_FURNITURE.has(tag) || isHidden(node)) continue;
      if (!BLOCKS.has(tag) && tag !== "pre" && !holders.has(node)) {
        run.push(node);
        continue;
      }
      flush();
      const heading = HEADING.exec(tag);
      const indents = level < MAX_INDENTED_LEVELS;
      if (heading) {
        const text = oneLine(inline(node.childNodes));
        add(text === "" ? "" : `${"#".repeat(Number(heading[1]))} ${text}`);
      } else if (tag === "pre") {
        const text = rawText(node);
        add(text.trim() === "" ? "" : codeFence(text));
      } else if (indents && (tag === "ul" || tag === "ol")) {
        const items = node.childNodes
          .filter(isElement)
          .map((item) => write([item], [], level + 1).join("\n"))
          .filter((text) => text !== "");
        add(
          items
            .map((text, index) => {
              const marker = tag === "ol" ? `${index + 1}. ` : "- ";
              return `${marker}${text.replaceAll("\n", `\n${" ".repeat(marker.length)}`)}`;
            })
            .join("\n"),
        );
      } else if (indents && tag === "blockquote") {
        const text = write(node.childNodes, [], level + 1).join("\n\n");
        add(text === "" ? "" : text.replace(/^/gm, "> "));
      } else if (tag === "table") {
        const rows = rowsOf(node);
        const cells = rows.flat();
        if (rows.every((row) => row.length < 2) || cells.some((cell) => holders.has(cell))) {
          for (const cell of cells) write(cell.childNodes, out, level);
          continue;
        }
        const lines = rows
          .map((row) => row.map((cell) => oneLine(inline(cell.childNodes)).replaceAll("|", "\\|")))
          .filter((row) => row.some((cell) => cell !== ""))
          .map((row) => `| ${row.join(" | ")} |`);
        lines.splice(1, 0, `|${" --- |".repeat(rows[0]?.length ?? 1)}`);
        add(lines.join("\n"));
      } else {
        write(node.childNodes, out, level);
      }
    }
    flush();
    return out;
  };
  return write(isElement(root) ? [root] : childrenOf(root), [], 0);
};

const linksOf = (roots: ReadonlyArray<Node>, baseUrl: string) => {
  const links = new Map<string, string>();
  for (const anchor of roots.flatMap((root) => findAll(root, (node) => node.tagName === "a"))) {
    const href = attribute(anchor, "href");
    if (href === undefined || href.startsWith("#") || !URL.canParse(href, baseUrl)) continue;
    const url = new URL(href, baseUrl);
    if (url.protocol !== "http:" && url.protocol !== "https:") continue;
    if (url.href.length > MAX_LINK_CHARS || links.has(url.href)) continue;
    const text = oneLine(inline(anchor.childNodes)).slice(0, MAX_LINK_TEXT_CHARS).toWellFormed();
    if (text !== "") links.set(url.href, text);
  }
  return Array.from(links, ([url, text]) => ({ text, url }));
};

const baseUrlOf = (document: Node, pageUrl: string) => {
  const href = findAll(document, (element) => element.tagName === "base")
    .map((element) => attribute(element, "href"))
    .find((value) => value !== undefined);
  return href !== undefined && URL.canParse(href, pageUrl) ? new URL(href, pageUrl).href : pageUrl;
};

const parseBounded = (html: string) => {
  let depth = 0;
  let elements = 0;
  const isOver = () => depth > MAX_DEPTH || elements > MAX_ELEMENTS;
  const treeAdapter = {
    ...defaultTreeAdapter,
    onItemPush: () => {
      depth += 1;
      elements += 1;
      if (isOver()) throw new Error("The page has too many or too deeply nested elements.");
    },
    onItemPop: () => {
      depth -= 1;
    },
  };
  try {
    return parse(html, { treeAdapter });
  } catch (cause) {
    if (isOver()) return undefined;
    throw cause;
  }
};

/**
 * The part of a page a person reads, as Markdown. Links are listed apart, so the text stays short.
 * Undefined for a page that would hold the server up.
 */
export const readablePage = (html: string, url: string): ReadablePage | undefined => {
  const document = parseBounded(html);
  if (document === undefined) return undefined;
  const holders = blockHolders(document);
  const title = findAll(document, (element) => element.tagName === "title")[0];
  const main = findAll(
    document,
    (element) =>
      (element.tagName === "main" || attribute(element, "role") === "main") && !isHidden(element),
  )[0];
  const mainText = main === undefined ? "" : markdownBlocks(main, holders).join("\n\n");
  return {
    title: title === undefined ? "" : oneLine(rawText(title)),
    markdown:
      mainText.length >= MIN_MAIN_CHARS ? mainText : markdownBlocks(document, holders).join("\n\n"),
    links: linksOf(main === undefined ? [document] : [main, document], baseUrlOf(document, url)),
    hasScripts: findAll(document, (element) => element.tagName === "script").length > 0,
  };
};
