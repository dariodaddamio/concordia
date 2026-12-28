// oxlint-disable concordia/no-global-process-runtime, effecttsgo/node-builtin-import -- runs the shell script with stand-ins on PATH
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

const PACKAGE = "stand-in package";

/** Runs install.sh against a stand-in GitHub that has 0.3.0, and reports what sudo was asked to do. */
function install(options: { readonly checksum?: string; readonly installed?: string }) {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "concordia-install-"));
  try {
    const bin = NodePath.join(root, "bin");
    NodeFS.mkdirSync(bin);
    const command = (name: string, body: string) =>
      NodeFS.writeFileSync(NodePath.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    const checksum =
      options.checksum ?? NodeCrypto.createHash("sha256").update(PACKAGE).digest("hex");
    command(
      "curl",
      `while [ $# -gt 1 ]; do [ "$1" = -o ] && out=$2; shift; done
case $1 in
  */SHA256SUMS) echo "${checksum}  Concordia-0.3.0-amd64.deb" >"$out" ;;
  *.deb) printf '%s' "${PACKAGE}" >"$out" ;;
esac`,
    );
    command("uname", '[ "$1" = -s ] && echo Linux || echo x86_64');
    command("id", "echo 1000");
    command("apt-get", "");
    command("sudo", `echo "$*" >>"${root}/sudo"`);
    command("dpkg-query", options.installed ? `echo "installed ${options.installed}"` : "exit 1");
    const { status } = NodeChildProcess.spawnSync(
      "sh",
      [NodePath.join(import.meta.dirname, "install.sh")],
      { env: { PATH: `${bin}:${process.env.PATH}`, HOME: root, TMPDIR: root } },
    );
    const log = NodePath.join(root, "sudo");
    return { status, installs: NodeFS.existsSync(log) };
  } finally {
    NodeFS.rmSync(root, { recursive: true, force: true });
  }
}

describe.skipIf(process.platform !== "linux")("install.sh", () => {
  it("installs a download only when its checksum is right", () => {
    expect(install({})).toEqual({ status: 0, installs: true });
    expect(install({ checksum: "0".repeat(64) })).toEqual({ status: 1, installs: false });
  });

  it("replaces an alpha with its finished version, and never a newer version", () => {
    expect(install({ installed: "0.3.0~alpha.2" }).installs).toBe(true);
    expect(install({ installed: "0.4.0~alpha.1" })).toEqual({ status: 0, installs: false });
  });
});
