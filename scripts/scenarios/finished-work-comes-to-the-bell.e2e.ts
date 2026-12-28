// oxlint-disable effecttsgo/node-builtin-import -- The scenario stages a local ACP agent that reports a file.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { expect } from "e2e";

import { CONCORDIA_HOME } from "../e2e.config.ts";
import { makeState, runPromise, test, WEB } from "./concordia.ts";

const PAGE = "_notes/market.html";
/** Reports that it wrote a page it does not show, as an agent that names a file in passing does. */
const ACP = `
import { createInterface } from "node:readline";

const [file] = process.argv.slice(2);
const sessionId = "notes-scenario";
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
const update = (update) => send({ method: "session/update", params: { sessionId, update } });
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method } = JSON.parse(line);
  if (id === undefined) continue;
  if (method === "initialize") {
    send({ id, result: { protocolVersion: 1, agentInfo: { name: "notes-agent", version: "1.0.0" }, agentCapabilities: {}, authMethods: [] } });
  } else if (method === "session/new") {
    send({ id, result: { sessionId } });
  } else if (method === "session/prompt") {
    update({ sessionUpdate: "tool_call", toolCallId: "write-1", title: "Write", kind: "edit", status: "completed", locations: [{ path: file }], content: [{ type: "diff", path: file, oldText: null, newText: "<h1>Market</h1>" }] });
    update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "The market page is written." } });
    send({ id, result: { stopReason: "end_turn" } });
  } else {
    send({ id, error: { code: -32601, message: "Method not found" } });
  }
}
`;

test(
  "Chats that finish elsewhere are found from the bell, with a page nobody was shown",
  WEB,
  async ({ concordia, app, screen }) => {
    const shop = await concordia.project("shop");
    const site = await concordia.project("site", { [PAGE]: "<h1>Four rivals</h1>\n" });
    const settingsPath = NodePath.join(CONCORDIA_HOME, "userdata/settings.json");
    const originalSettings = await NodeFSP.readFile(settingsPath, "utf8");
    const settings = JSON.parse(originalSettings);
    const script = NodePath.join(CONCORDIA_HOME, "notes-acp.mjs");
    await NodeFSP.writeFile(script, ACP);
    settings.providerInstances["notes-agent"] = {
      driver: "acpRegistry",
      displayName: "Notes Agent",
      enabled: true,
      config: {
        source: "local",
        commandPath: process.execPath,
        commandArgs: [script, NodePath.join(site, PAGE)],
      },
    };
    try {
      await NodeFSP.writeFile(settingsPath, JSON.stringify(settings));
      const here = await concordia.thread({
        project: shop,
        title: "Open chat",
        messages: ["Start"],
      });
      await concordia.open(here);
      await expect(screen.getByRole("textbox").last()).toBeVisible();

      await concordia.thread({ project: shop, title: "Fix the basket", messages: ["Start"] });
      await concordia.thread({ project: site, title: "Shorten the intro", messages: ["Start"] });
      const { cli } = makeState(CONCORDIA_HOME);
      const start = ["thread", "start", site, "Study the market", "--title", "Study the market"];
      const agent = ["--provider", "notes-agent", "--model", "default", "--wait", "--json"];
      let started = "";
      // The server reloads its settings a moment later. Retry only before a chat was created.
      for (let attempt = 0; attempt < 8 && !started.includes("threadId"); attempt++) {
        started = (await runPromise(cli([...start, ...agent], [0, 1]))).stdout;
      }
      if (!started.includes("threadId")) throw new Error("Could not start the notes agent.");

      const bell = screen.getByRole("button", /^Needs attention/).first();
      const list = screen.getByRole("dialog", "Needs attention");
      const row = (title: string) => list.getByRole("button", new RegExp(`^${title}`));
      await bell.click();
      await expect(list).toBeVisible();
      await app.screenshot("bell");
      // Finished work asks for nothing, so the bell counts none of it.
      await expect(list.getByText("Nothing waits for you")).toBeVisible();
      await expect(row("Fix the basket")).toBeVisible();
      await expect(row("Shorten the intro")).toBeVisible();
      await expect(row("Study the market")).toBeVisible();

      // The second click shows the page itself.
      await list.getByRole("button", "1 file: market.html").click();
      await expect(screen.getByText("market.html", { exact: true }).first()).toBeVisible();
      await app.screenshot("page");

      await bell.click();
      await expect(row("Study the market")).toBeHidden();
      await row("Fix the basket").click();
      await bell.click();
      await expect(row("Shorten the intro")).toBeVisible();
      await expect(row("Fix the basket")).toBeHidden();
      await row("Shorten the intro").click();
      await bell.click();
      await expect(list.getByText("Nothing waits for you")).toBeVisible();
      await expect(row("Shorten the intro")).toBeHidden();
      await app.screenshot("all-seen");
    } finally {
      await NodeFSP.writeFile(settingsPath, originalSettings);
    }
  },
);
