import { type Plugin, parseAst } from "vite-plus";

const WIDE = /[^\0-\xff]/;
const escaped = (text: string) =>
  text.replace(/[^\0-\xff]/g, (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`);

interface Node {
  readonly type: string;
  readonly start: number;
  readonly end: number;
}
const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && "type" in value;

/**
 * One character beyond Latin-1 makes the browser keep a chunk's whole source in two bytes a letter.
 * `charset: "ascii"` escapes strings and patterns but leaves template literals as written, so this
 * escapes those. `String.raw` would show the escape, so there it becomes a string in a placeholder.
 */
export function oneByteTemplatesPlugin(): Plugin {
  return {
    name: "concordia:one-byte-templates",
    apply: "build",
    enforce: "post",
    transform: {
      filter: { id: /\.[cm]?[jt]sx?(?:$|\?)/, code: WIDE },
      handler(code) {
        if (!code.includes("`")) return;
        const edits: { start: number; end: number; text: string }[] = [];
        const visit = (value: unknown, raw = false): void => {
          if (Array.isArray(value)) {
            for (const item of value) visit(item, raw);
          } else if (!isNode(value)) {
            return;
          } else if (value.type === "TemplateElement") {
            const text = code.slice(value.start, value.end);
            if (!WIDE.test(text)) return;
            edits.push({
              start: value.start,
              end: value.end,
              text: raw
                ? text.replace(/[^\0-\xff]+/g, (wide) => `\${"${escaped(wide)}"}`)
                : escaped(text),
            });
          } else if (value.type === "TaggedTemplateExpression") {
            const { tag, quasi } = value as Node & {
              tag: Node;
              quasi: Node & { quasis: unknown; expressions: unknown };
            };
            visit(tag);
            visit(quasi.quasis, code.slice(tag.start, tag.end) === "String.raw");
            visit(quasi.expressions);
          } else {
            for (const child of Object.values(value)) visit(child);
          }
        };
        visit(parseAst(code));
        if (edits.length === 0) return;
        let result = "";
        let at = 0;
        for (const { start, end, text } of edits.toSorted((a, b) => a.start - b.start)) {
          result += code.slice(at, start) + text;
          at = end;
        }
        // Every edit stays on its line, so the module's own sourcemap still points right.
        return { code: result + code.slice(at), map: null };
      },
    },
  };
}
