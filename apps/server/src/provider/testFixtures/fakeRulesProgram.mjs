// Stands in for a rules program. `home install` writes the hooks of every agent
// under --home, takes a folder of its own only for Codex, and leaves a foreign Codex file alone.
// Appends its arguments to $CONCORDIA_FAKE_LOG. $CONCORDIA_FAKE_RULES_FAIL makes it refuse as a missing Lock does.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const args = process.argv.slice(2);
NodeFS.appendFileSync(process.env.CONCORDIA_FAKE_LOG, `${args.join(" ")}\n`);
const flag = (name) => args[args.indexOf(name) + 1];
const reply = (value, code = 0) => {
  process.stdout.write(`${JSON.stringify(value)}\n`);
  process.exit(code);
};
if (args[0] === "version") reply({ name: "rulebook", version: "0.14.55" });
if (process.env.CONCORDIA_FAKE_RULES_FAIL)
  reply({ schemaVersion: 1, error: "Lock failed: spawnSync lock ENOENT. Run lock doctor." }, 1);

const home = flag("--home");
const targets = [
  { provider: "claude", path: NodePath.join(home, ".claude", "settings.json") },
  { provider: "cursor", path: NodePath.join(home, ".cursor", "hooks.json") },
  {
    provider: "codex",
    path: NodePath.join(
      args.includes("--codex-home") ? flag("--codex-home") : NodePath.join(home, ".codex"),
      "hooks.json",
    ),
  },
];
const wanted = (provider) => ({
  SessionStart: [
    { hooks: [{ type: "command", command: `rulebook hook ${provider} session_start` }] },
  ],
  PreToolUse: [
    {
      matcher: "Bash|Write",
      hooks: [{ type: "command", command: `rulebook hook ${provider} pre_tool_use`, timeout: 30 }],
    },
  ],
});
const read = (path) =>
  NodeFS.existsSync(path) ? JSON.parse(NodeFS.readFileSync(path, "utf8")) : {};
const commands = (hooks) =>
  Object.values(hooks ?? {}).flatMap((groups) =>
    groups.flatMap((group) => group.hooks.map((hook) => hook.command)),
  );

if (args[1] === "status") {
  const reports = targets.map(({ provider, path }) => {
    const present = commands(read(path).hooks);
    return {
      provider,
      path,
      present: commands(wanted(provider)).every((command) => present.includes(command)),
    };
  });
  reply(reports, reports.every((report) => report.present) ? 0 : 1);
}
reply({
  skills: [],
  hooks: targets.map(({ provider, path }) => {
    const file = read(path);
    const present = commands(file.hooks);
    if (
      provider === "codex" &&
      present.length > 0 &&
      !present.some((c) => c.startsWith("rulebook"))
    )
      return { provider, path, status: "conflict" };
    NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
    NodeFS.writeFileSync(
      path,
      JSON.stringify({ ...file, hooks: { ...file.hooks, ...wanted(provider) } }),
    );
    return { provider, path, status: "written" };
  }),
});
