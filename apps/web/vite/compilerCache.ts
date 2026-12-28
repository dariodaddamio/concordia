// oxlint-disable effecttsgo/node-builtin-import -- a Vite plugin hook is a promise function without an Effect runtime.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import type { PluginOption } from "vite-plus";

type Transform = (this: unknown, code: string, id: string) => Promise<unknown>;

const LOCKFILE = NodePath.join(import.meta.dirname, "../../../pnpm-lock.yaml");

/**
 * Keeps what React Compiler made of each module in `directory`, for a dev server that starts
 * often: compiling ChatView.tsx alone takes seconds, on every start. One entry per module.
 */
export function cacheReactCompiler(
  plugins: PluginOption[],
  directory: string | undefined,
): PluginOption[] {
  if (!directory) return plugins;
  const digest = (...parts: ReadonlyArray<string>) =>
    NodeCrypto.createHash("sha256").update(parts.join("\0")).digest("hex");
  // The lockfile names the compiler's version.
  const version = NodeFSP.readFile(LOCKFILE, "utf8").then((lockfile) => digest(lockfile));
  for (const plugin of plugins) {
    if (!plugin || !("transform" in plugin) || plugin.name !== "vite:react-compiler") continue;
    const hook = plugin.transform as unknown as { handler: Transform };
    const compile = hook.handler;
    hook.handler = async function (code, id) {
      const file = NodePath.join(directory, `${digest(id)}.json`);
      const key = digest(await version, code);
      const known = await NodeFSP.readFile(file, "utf8").then(
        (text) => JSON.parse(text) as { key: string; result: unknown },
        () => undefined,
      );
      if (known?.key === key) return known.result;
      const result = await compile.call(this, code, id);
      // Renamed into place, so a dev server that stops halfway leaves no broken entry.
      const partial = `${file}.${process.pid}`;
      await NodeFSP.mkdir(directory, { recursive: true });
      await NodeFSP.writeFile(partial, JSON.stringify({ key, result }));
      await NodeFSP.rename(partial, file).catch(() => NodeFSP.rm(partial, { force: true }));
      return result;
    };
  }
  return plugins;
}
