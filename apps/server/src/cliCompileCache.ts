// oxlint-disable effecttsgo/node-builtin-import -- Runs before the CLI's Effect runtime loads.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { enableRuntimeCompileCache } from "../../../scripts/lib/compile-cache.ts";

export function enableCliCompileCache(): void {
  try {
    const cacheRoot =
      process.env.XDG_CACHE_HOME ||
      // oxlint-disable-next-line concordia/no-global-process-runtime -- Runs before the CLI's Effect runtime loads.
      (process.platform === "linux" ? NodePath.join(NodeOS.homedir(), ".cache") : NodeOS.tmpdir());
    const directory = NodePath.join(cacheRoot, "concordia", "compile-cache");
    if (process.env.APPIMAGE) {
      // AppImage paths change each launch. Older shims cached anyway, filling Node's engine folders.
      for (const entry of NodeFS.readdirSync(directory, { withFileTypes: true })) {
        if (entry.isDirectory() && /^v\d/.test(entry.name)) {
          // oxlint-disable-next-line concordia/no-recursive-rm-sync -- Node's own compile cache, which holds no links
          NodeFS.rmSync(NodePath.join(directory, entry.name), { recursive: true, force: true });
        }
      }
      return;
    }
    enableRuntimeCompileCache(directory);
  } catch {}
}
