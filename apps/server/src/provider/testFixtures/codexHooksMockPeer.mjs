// Mock `codex app-server` for hook trust: hashes hooks.json on every `hooks/list`, as the real one.
// $CONCORDIA_HOOKS_SCENARIO: "outdated" rejects `hooks/list` as Codex 0.120 does, "forgetful" confirms a
// write it never saves. $CODEX_HOME/fail-process makes every listing of the next process fail. $CODEX_HOME/next.json replaces hooks.json once, right after a listing.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeReadline from "node:readline";

const home = process.env.CODEX_HOME;
const scenario = process.env.CONCORDIA_HOOKS_SCENARIO;
const hooksFile = `${home}/hooks.json`;
const configFile = `${home}/config.toml`;
const failing = NodeFS.existsSync(`${home}/fail-process`);
if (failing) NodeFS.rmSync(`${home}/fail-process`);
const read = (file, fallback) => {
  try {
    return JSON.parse(NodeFS.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
};
const write = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);

const list = () => {
  const trusted = read(configFile, {});
  const hooks = [];
  const add = (groups, event, file, source) =>
    groups.forEach((group, groupIndex) =>
      group.hooks.forEach((hook, index) => {
        const key = `${file}:${event}:${groupIndex}:${index}`;
        const currentHash = `sha256:${NodeCrypto.hash("sha256", JSON.stringify([event, group.matcher, hook]))}`;
        const saved = trusted[key];
        hooks.push({
          key,
          eventName: event,
          ...(hook.type === "mcp_tool"
            ? { handlerType: "mcpTool", server: hook.server, tool: hook.tool }
            : { handlerType: "command", command: hook.command, async: hook.async === true }),
          matcher: group.matcher ?? null,
          timeoutSec: hook.timeout ?? 600,
          statusMessage: hook.statusMessage ?? null,
          additionalContextLimit: hook.additionalContextLimit ?? null,
          sourcePath: file,
          source,
          pluginId: null,
          displayOrder: hooks.length,
          enabled: hook.enabled !== false,
          isManaged: false,
          currentHash,
          trustStatus: !saved ? "untrusted" : saved === currentHash ? "trusted" : "modified",
        });
      }),
    );
  for (const [event, groups] of Object.entries(read(hooksFile, {}).hooks ?? {}))
    add(groups, event, hooksFile, "user");
  for (const [event, groups] of Object.entries(read(`${home}/plugin.json`, {})))
    add(groups, event, "/plugins/tidy/hooks.json", "plugin");
  return hooks;
};

NodeReadline.createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  NodeFS.appendFileSync(`${home}/requests.log`, `${method}\n`);
  switch (method) {
    case "initialize":
      return write({
        id,
        result: {
          userAgent: "mock-codex/0.180.0",
          codexHome: home,
          platformFamily: "unix",
          platformOs: "linux",
        },
      });
    case "hooks/list": {
      if (scenario === "outdated")
        return write({
          id,
          error: { code: -32600, message: "Invalid request: unknown variant `hooks/list`" },
        });
      if (failing)
        return write({ id, error: { code: -32603, message: "Could not read the hooks" } });
      const hooks = list();
      if (NodeFS.existsSync(`${home}/next.json`)) NodeFS.renameSync(`${home}/next.json`, hooksFile);
      return write({
        id,
        result: { data: [{ cwd: params.cwds[0], hooks, errors: [], warnings: [] }] },
      });
    }
    case "config/batchWrite": {
      const state = read(configFile, {});
      for (const edit of params.edits)
        for (const [key, value] of Object.entries(edit.value)) state[key] = value.trusted_hash;
      if (scenario !== "forgetful") NodeFS.writeFileSync(configFile, JSON.stringify(state));
      return write({
        id,
        result: { status: "ok", version: "1", filePath: configFile, overriddenMetadata: null },
      });
    }
    default:
      return write({ id, error: { code: -32601, message: `Method not found: ${method}` } });
  }
});
