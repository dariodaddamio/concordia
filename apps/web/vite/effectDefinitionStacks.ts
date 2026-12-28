import type { Plugin } from "vite-plus";

const EDITS = [
  {
    file: /\/effect\/dist\/internal\/effect\.js$/,
    from: "const prevLimit = getStackTraceLimit();\n  let defError;",
    to: "const prevLimit = 0;\n  let defError;",
  },
  {
    file: /\/effect\/dist\/reactivity\/Atom\.js$/,
    from: "getStackTraceLimit() === 0 ? undefined : new Error()",
    to: "undefined",
  },
];

/**
 * Effect captures a stack for every `Effect.fn` and `Atom.withLabel` it defines. The app defines
 * thousands while its modules load, which took about a sixth of a production start, and in a
 * minified build those frames only name a chunk. Errors keep their own stacks and call sites.
 */
export function effectDefinitionStacksPlugin(): Plugin {
  return {
    name: "concordia:effect-definition-stacks",
    apply: "build",
    transform: {
      filter: { id: /\/effect\/dist\/(?:internal\/effect|reactivity\/Atom)\.js$/ },
      handler(code, id) {
        const edit = EDITS.find(({ file }) => file.test(id));
        if (edit === undefined) return;
        if (!code.includes(edit.from)) {
          this.error(`Effect changed how ${id} captures definition stacks; update this plugin.`);
        }
        // Every edit keeps its line count, so the package's own sourcemap still points right.
        return { code: code.replaceAll(edit.from, edit.to), map: null };
      },
    },
  };
}
