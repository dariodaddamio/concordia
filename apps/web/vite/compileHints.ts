import type { Plugin } from "vite-plus";

/** One module of each chunk whose code mostly runs before the first chat can be typed in. */
const START_MODULES = [
  "/react-dom-client.production.js",
  "/apps/web/src/main.tsx",
  "/apps/web/src/components/ChatView.tsx",
  "/apps/web/src/components/ComposerPromptEditorTiptap.tsx",
  "/@legendapp/list/react.mjs",
];

/**
 * V8 compiles a function on its first call, on the thread that draws, and writes its code cache
 * before React has called most of them. This comment has a file compiled and cached whole, off that
 * thread. Unused functions take memory too: on every chunk it cost twice that and gained nothing.
 */
export function compileHintsPlugin(): Plugin {
  let production = false;
  return {
    name: "concordia:compile-hints",
    apply: "build",
    enforce: "post",
    configResolved(config) {
      production = config.isProduction;
    },
    generateBundle: {
      // Vite puts its own line on top of some chunks, and V8 reads the comment only above all code.
      order: "post",
      handler(_options, bundle) {
        // A build with NODE_ENV=development holds React's development files instead.
        if (!production) return;
        const missing = new Set(START_MODULES);
        for (const chunk of Object.values(bundle)) {
          if (chunk.type !== "chunk") continue;
          const held = START_MODULES.filter((module) =>
            chunk.moduleIds.some((id) => id.replaceAll("\\", "/").endsWith(module)),
          );
          if (held.length === 0) continue;
          for (const module of held) missing.delete(module);
          chunk.code = `//# allFunctionsCalledOnLoad\n${chunk.code}`;
          // The map is a file of its own by now; an empty first line keeps it pointing right.
          const map = bundle[`${chunk.fileName}.map`];
          if (map?.type !== "asset") continue;
          const { mappings, ...rest } = JSON.parse(String(map.source)) as { mappings: string };
          map.source = JSON.stringify({ ...rest, mappings: `;${mappings}` });
        }
        if (missing.size > 0) {
          this.error(`No chunk holds ${[...missing].join(", ")}; update compileHints.ts.`);
        }
      },
    },
  };
}
