// oxlint-disable effecttsgo/node-builtin-import -- The scenario builds a real gzip-compressed TAR with the system tar.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect } from "e2e";

import { pickFile } from "./file-picker.ts";
import { test, WEB } from "./concordia.ts";

test(
  "A gzip-compressed TAR still lists its files after being renamed to .gz",
  WEB,
  async ({ concordia, app, browser, screen }) => {
    const temp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "gzip-tar-"));
    const bytes = (() => {
      try {
        NodeFS.writeFileSync(NodePath.join(temp, "notes.txt"), "Backup notes\n");
        return NodeChildProcess.execFileSync("tar", ["-czf", "-", "notes.txt"], { cwd: temp });
      } finally {
        NodeFS.rmSync(temp, { recursive: true, force: true });
      }
    })();
    await concordia.project("demo", { "backup.gz": bytes });
    await concordia.open();
    await screen.getByRole("button", "New chat in demo", { exact: true }).tap();

    await browser.keyboard.press("Control+p");
    await pickFile(screen, "backup.gz");
    const listing = screen.getByRole("table", "Archive entries");
    await listing.waitFor();
    const hideExplorer = screen.getByRole("button", "Hide file explorer");
    if (await hideExplorer.isVisible()) await hideExplorer.tap();
    await app.screenshot("archive-entries");
    expect(await listing.getByRole("button").allTextContents()).toEqual(["notes.txt"]);
  },
);
