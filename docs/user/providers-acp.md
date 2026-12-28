# Other agents

Set up Grok Build, Kiro, Pi, Muse Code, fx, or any agent that speaks ACP, a common language between agents and apps.

Install the agent on the computer that runs the Concordia server and sign in. Then turn it on in **Settings → Accounts & limits**. If Concordia does not find it, set **Binary path**.

| Agent                                           | How to install and sign in                                                                                                                                  | Needs at least             |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| [Grok Build](#grok-build)                       | Choose **Sign in** in Concordia, or set `CURSOR_API_KEY`                                                                                                    | Node.js 22.13, a paid plan |
| [Kiro](https://kiro.dev/docs/cli/)              | `curl -fsSL https://cli.kiro.dev/install \| bash`, on Windows 11 `irm 'https://cli.kiro.dev/install.ps1' \| iex`. Then `kiro-cli login`, or `KIRO_API_KEY`. |                            |
| [Pi](https://pi.dev)                            | `npm install -g --ignore-scripts @earendil-works/pi-coding-agent`. Then `pi` and `/login`.                                                                  | Pi 0.84.3, Node.js 22.19   |
| [Muse Code](https://dev.meta.ai/docs/muse-code) | Meta's installer. Then `muse login`, or `META_API_KEY` in the settings of the account.                                                                      |                            |
| [fx](https://fx.sh)                             | `curl -fsSL https://fx.sh/setup.sh \| bash`. Then `fx login`.                                                                                               | fx 0.0.13                  |

What each one may do without asking is in [Permission modes](./permission-modes.md#what-each-agent-supports).

## Add any other agent

1. Open **Settings → Accounts & limits → Add provider → Show more**.
2. Search the ACP Registry and click **Add**. Or choose **Local ACP command** and enter a program with its arguments, one in each line.
3. Click **Sign in** on its card. API keys go into **Environment**.

These agents are made by others, so look at the source and license first. Concordia keeps them up to date. **List sessions** on the card brings in chats that the agent already has.

An agent added this way cannot go back in its own memory. After **Edit from here**, it starts a fresh session with the messages you kept.

## Grok Build

Grok Build runs through the Cursor SDK, so its files and variables have Cursor's name.

- **MCP servers** come from `~/.cursor/mcp.json`, and in Full access also from the project's `.cursor/mcp.json`. If one needs a sign-in, install the [Cursor Agent CLI](https://cursor.com/install) and run `agent mcp login <server>` in the project. The Grok CLI also has a command `agent`. If you have both, use `~/.local/bin/agent`.
- **Windows**: Files are not protected by a sandbox, and **Auto-accept edits** does not work.

## Kiro

Choose one of Kiro's own agents or one from `~/.kiro/agents` under **Agent** beside the model. Those in the project's `.kiro/agents` are not listed.

## Pi

Pi keeps its models, extensions, skills and sessions. If it leaves out the files of a project, run `pi` in that folder, then `/trust`, and start a new chat.

## Muse Code

Concordia cannot see whether you are signed in. If turns fail, run `muse login`. Skills work, but are not listed under `$`. A chat cannot go back to an earlier message.

## fx

Each of fx's services appears under its own heading in the model picker. Its subagents cannot ask you, so use **Auto** or **Full access** with them. A new message stops the running turn. Setting a mode in Concordia also changes fx's own default from version 0.0.14.
