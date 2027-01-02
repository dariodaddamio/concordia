// What both stand-in programs of the `showcase` state share: the chat they play, the account they
// are signed in to, and Concordia's own tools, which they call for real.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const home = process.env.SHOWCASE_HOME;
const accountName = process.env.SHOWCASE_ACCOUNT;
const readJson = (file) => JSON.parse(NodeFS.readFileSync(file, "utf8"));

/** Read again each time: every process of an account sees a limit that one of them ran into. */
const usedUpFile = NodePath.join(home, `${accountName}.used-up`);
export const account = () => {
  const { accounts } = readJson(NodePath.join(home, "chats.json"));
  const own = accounts[accountName];
  return NodeFS.existsSync(usedUpFile) ? { ...own, session: 100 } : own;
};
export const useUp = () => NodeFS.writeFileSync(usedUpFile, "");

export const inHours = (hours) => Date.now() + hours * 3_600_000;
/** Slow enough that a turn says "Worked for 3s" and not "344ms". */
export const STEP_MS = 900;
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The steps for a prompt. A prompt can start with a map that quotes earlier ones, so the last counts. */
export function stepsFor(prompt) {
  const { chats } = readJson(NodePath.join(home, "chats.json"));
  let found;
  for (const chat of chats) {
    for (const turn of [...chat.turns, ...(chat.answers ?? [])]) {
      const at = prompt.lastIndexOf(turn.user);
      if (at >= 0 && (found === undefined || at > found.at)) found = { at, chat, turn };
    }
  }
  if (found === undefined) return [];
  const { chat, turn } = found;
  // The computer's list tells the programs of the chats apart by this.
  if (chat.activity !== undefined) {
    NodeFS.writeFileSync(NodePath.join(home, `${process.pid}.activity`), chat.activity);
  }
  return chat.account === accountName ? turn.steps : (turn.goesOn ?? turn.steps);
}

export function writeEdit(cwd, { path, text }) {
  const file = NodePath.join(cwd, path);
  NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
  NodeFS.writeFileSync(file, text);
  return file;
}

/** Pictures are named from the project's folder, and the tool wants full paths. Notes have none. */
export const showInput = (cwd, show) => ({
  ...show,
  items: show.items.map((item) =>
    item.path === undefined ? item : { ...item, path: NodePath.join(cwd, item.path) },
  ),
});

/** Resolves with the tool's result, which for a question comes once the user has answered. */
export async function callTool({ url, headers }, name, input) {
  let session = {};
  const post = async (message) => {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        ...headers,
        ...session,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", ...message }),
    });
    const id = response.headers.get("mcp-session-id");
    if (id !== null) session = { "mcp-session-id": id };
    const body = await response.text();
    if (message.id === undefined) return undefined;
    const lines = response.headers.get("content-type")?.includes("event-stream")
      ? body.split("\n").flatMap((line) => (line.startsWith("data:") ? [line.slice(5)] : []))
      : [body];
    return lines.map((line) => JSON.parse(line)).find((answer) => answer.id === message.id);
  };
  await post({
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "showcase", version: "1" },
    },
  });
  await post({ method: "notifications/initialized" });
  const answer = await post({ id: 2, method: "tools/call", params: { name, arguments: input } });
  if (answer?.result === undefined || answer.result.isError) {
    process.stderr.write(`${name}: ${JSON.stringify(answer)}\n`);
    NodeFS.appendFileSync(
      NodePath.join(home, "errors.log"),
      `${name}: ${JSON.stringify(answer)}\n`,
    );
  }
  return answer?.result ?? { content: [], isError: true };
}
