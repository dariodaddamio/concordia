// Gets both apps ready: a checkout with its own installed tools and a production build.
// oxlint-disable effecttsgo/global-console, effecttsgo/node-builtin-import -- runs before either checkout has its tools.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as HostProcess from "@concordia/shared/HostProcess";

const T3_REPOSITORY = "https://github.com/pingdotgg/t3code";
export const T3_COMMIT = "7d83e0cad934e53da313b1e4e410695d9706669d";
const windows = HostProcess.Platform.defaultValue() === "win32";

const run = (cwd: string, command: string, args: ReadonlyArray<string>) => {
  console.error(`${NodePath.basename(cwd)}: ${command} ${args.join(" ")}`);
  NodeChildProcess.execFileSync(command, args, {
    cwd,
    stdio: ["ignore", "ignore", "inherit"],
    shell: windows,
  });
};
const has = (command: string) =>
  NodeChildProcess.spawnSync(command, ["--version"], { stdio: "ignore", shell: windows }).status ===
  0;

/** T3 Code's release tag, fetched once into `folder`. */
export function fetchT3Code(folder: string) {
  if (NodeFS.existsSync(NodePath.join(folder, "package.json"))) return;
  NodeFS.mkdirSync(folder, { recursive: true });
  run(folder, "git", ["init", "-q"]);
  run(folder, "git", ["fetch", "-q", "--depth", "1", T3_REPOSITORY, "refs/tags/v0.1.17"]);
  run(folder, "git", ["checkout", "-q", T3_COMMIT]);
}

export function build(checkout: string) {
  const server = NodePath.join(checkout, "apps/server");
  const monitor = NodePath.join(
    server,
    "dist/resource-monitor",
    `${HostProcess.Platform.defaultValue()}-${HostProcess.Architecture.defaultValue()}`,
  );
  if (!NodeFS.existsSync(NodePath.join(server, "dist/client/index.html"))) {
    run(checkout, "pnpm", ["install", "--frozen-lockfile"]);
    run(NodePath.join(checkout, "apps/web"), "pnpm", ["exec", "vp", "build"]);
    run(server, "pnpm", ["exec", "vp", "run", "build"]);
  }
  // Releases of both apps carry this small program, so a build without it would cost less.
  if (NodeFS.existsSync(monitor)) return;
  if (!has("cargo")) {
    console.error("no cargo here: both apps run without their resource monitor");
    return;
  }
  const crate = NodePath.join(checkout, "native/resource-monitor");
  run(checkout, "cargo", [
    "build",
    "--quiet",
    "--locked",
    "--release",
    "--manifest-path",
    NodePath.join(crate, "Cargo.toml"),
  ]);
  const name = windows ? "t3-resource-monitor.exe" : "t3-resource-monitor";
  NodeFS.mkdirSync(monitor, { recursive: true });
  NodeFS.copyFileSync(NodePath.join(crate, "target/release", name), NodePath.join(monitor, name));
}

export const commitOf = (checkout: string) =>
  NodeChildProcess.execFileSync("git", ["rev-parse", "HEAD"], { cwd: checkout }).toString().trim();
