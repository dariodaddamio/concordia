// oxlint-disable effecttsgo/node-builtin-import -- Tests exercise root env file precedence directly.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { loadRepoEnv } from "./public-config.ts";

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    NodeFS.rmSync(directory, { recursive: true, force: true });
  }
});

describe("loadRepoEnv", () => {
  it("applies process, root local, and root precedence in that order", () => {
    const repoRoot = makeTemporaryDirectory();
    NodeFS.writeFileSync(
      NodePath.join(repoRoot, ".env"),
      "FROM_ROOT=root\nFROM_LOCAL=root\nFROM_PROCESS=root\n",
    );
    NodeFS.writeFileSync(
      NodePath.join(repoRoot, ".env.local"),
      "FROM_LOCAL=local\nFROM_PROCESS=local\n",
    );

    expect(loadRepoEnv({ baseEnv: { FROM_PROCESS: "process" }, repoRoot })).toEqual({
      FROM_ROOT: "root",
      FROM_LOCAL: "local",
      FROM_PROCESS: "process",
    });
  });
});

function makeTemporaryDirectory() {
  const directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "concordia-public-config-"));
  temporaryDirectories.push(directory);
  return directory;
}
