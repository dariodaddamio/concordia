// oxlint-disable effecttsgo/node-builtin-import -- pure synchronous ~/ expansion with no Effect context to yield Path from
import * as NodePath from "node:path";

// Spawned processes lack shell expansion and would treat literal ~/ paths as relative.
export function expandHomePath(value: string, home: string): string {
  if (!value) return value;
  if (value === "~") return home;
  if (value.startsWith("~/") || value.startsWith("~\\")) {
    return NodePath.join(home, value.slice(2));
  }
  return value;
}

/** The absolute path a provider home setting means on this server. */
export const resolveHomePath = (value: string, home: string, ...segments: ReadonlyArray<string>) =>
  NodePath.resolve(expandHomePath(value.trim(), home), ...segments);

export const HOME_PATH_VARIABLES: ReadonlySet<string> = new Set([
  "CODEX_HOME",
  "CLAUDE_CONFIG_DIR",
  "GROK_HOME",
]);

export function expandHomeVariable(name: string, value: string, home: string): string {
  return HOME_PATH_VARIABLES.has(name) ? expandHomePath(value, home) : value;
}
