# What happens behind the scenes

This page says what runs, what an agent is told, what is stored, and what leaves your computer. It also shows how you can check each of these yourself.

- [What runs](#what-runs)
- [What an agent receives](#what-an-agent-receives)
- [What is stored and where](#what-is-stored-and-where)
- [What leaves the computer](#what-leaves-the-computer)
- [How to check a finished claim](#how-to-check-a-finished-claim)

## What runs

| Program                           | What it does                                                                                                                                                                               |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Concordia window                  | The interface. It shows chats and sends your clicks to the server.                                                                                                                         |
| Concordia server                  | Does the work: starts agents, runs Git and terminals, saves chats. The desktop app starts it for you. It listens on port 3873, on this computer only, unless you open it to other devices. |
| The agent's own command line tool | For example `claude` or `codex app-server`. It runs with the folder of the account you chose, and it talks to the provider.                                                                |
| `acp-mcp-bridge`                  | For some agents: a small helper that connects the agent to Concordia's tools.                                                                                                              |
| `t3-resource-monitor`             | Measures memory and CPU for the warnings and for [what the computer is busy with](./computer-load.md).                                                                                     |

An agent runs as you, with your rights. In **Full access** mode, which is selected for new chats unless you choose another mode, nothing asks before a command runs. See [Permission modes](./permission-modes.md).

**Check it.** On Linux, this shows the server with everything it started:

```sh
ps -ef --forest | grep -iE "concordia|claude|codex|acp-mcp|resource-monitor"
```

On Windows, open Task Manager and look at **Details**.

## What an agent receives

At the start of a chat, an agent gets several texts. Concordia writes some of them. The rest comes from the provider's tool and from your own files.

| Text                                                       | Who writes it              | Where to read it                                                                                       |
| ---------------------------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------ |
| Provider's own system prompt                               | The provider               | In the provider's documentation, as far as it is public                                                |
| Your rules, such as `CLAUDE.md` or `AGENTS.md`             | You                        | In your project and in the account's folder. The agent's tool reads them, not Concordia.               |
| Who runs the agent, how to link files and pull requests    | Concordia                  | [`runtimeInstructions.ts`](../../packages/provider-core/src/server/runtimeInstructions.ts)             |
| How to use subagents, other chats, the browser and devices | Concordia                  | [`orchestrationInstructions.ts`](../../packages/provider-core/src/server/orchestrationInstructions.ts) |
| The list of Concordia's tools with their descriptions      | Concordia                  | `tools.ts` in each folder of [`toolkits`](../../apps/server/src/mcp/toolkits)                          |
| The map of the chat, only for a fresh session              | Concordia, from saved data | In the chat: click **Map** on the line                                                                 |
| Your message                                               | You                        | In the chat                                                                                            |

How the text gets there depends on the agent:

- **Claude**: Concordia adds its text to the end of Claude Code's system prompt.
- **Codex**: Concordia sends its text as extra context, in separate parts.
- **Agents that use ACP**: They have no place for such text, so it stands in front of your first message, between `<concordia_instructions>` tags. Concordia sends it again when the mode or the tools change.

Concordia also adds a short note when a message comes from another chat, a schedule or a script and not from you. With [Tell agents the time](./composer.md#tell-agents-the-time) on, a line in front of each message says when it was sent and how long the chat was quiet. After a change of account at a usage limit, a note tells the next agent to check what was already done before it repeats anything that pushes, deploys, sends or deletes.

The map names the account that the chat comes from and the one it goes to. So the provider of the next account sees the name you gave the first one.

The app does not show Concordia's own instructions. **Map** on the line between two sessions shows the map word for word, but not the instructions that go with it. To read those, open the files above.

![The map that the agent received](./images/handoff-map.webp)

Concordia uses a model for some short texts too, such as chat titles, commit messages and the suggested next prompt. For a title, it sends your first message to the model. The chat's own account writes them, and they do not go to another provider, unless you choose a model in **Settings → Chats → Models and names → Text generation model**. They count toward the account that writes them. See [Where the text goes](./text-generation.md#where-the-text-goes).

## What is stored and where

Everything is in `~/.concordia`. On Windows that is `C:\Users\<you>\.concordia`. If you set `CONCORDIA_HOME`, it is there instead.

| Path in `~/.concordia`    | What it holds                                                                                       |
| ------------------------- | --------------------------------------------------------------------------------------------------- |
| `userdata/statev2.sqlite` | All chats, messages, tool calls, questions and answers                                              |
| `userdata/settings.json`  | Your settings. No passwords, unless you typed one into the file.                                    |
| `userdata/secrets/`       | Keys you gave to Concordia, and its own signing keys. Only your user can open the folder.           |
| `userdata/attachments/`   | Files and pictures from chats                                                                       |
| `userdata/logs/`          | Logs. `provider/` has one file per chat, with the time and result of each call to the agent's tool. |
| `userdata/usage-*.json`   | Numbers read from the agents' own history, for the Usage page                                       |
| `caches/`                 | What Concordia last knew about each agent                                                           |
| `worktrees/`              | Separate checkouts of your projects                                                                 |
| `scratch/`                | Folders of chats without a project                                                                  |

Outside this folder:

- **The app window** keeps its size, drafts and browser data in `~/.config/concordia-app` on Linux and `%APPDATA%\concordia-app` on Windows.
- **The accounts** stay in the folders of their command line tools, for example `~/.claude` and `~/.codex`. So do the provider's own copies of your chats.
- **Your Git repositories** get hidden checkpoints, so that you can undo a turn. They are not commits on your branch. `git for-each-ref refs/concordia` lists them. Those under `refs/t3` are from T3 Code, or from an older Concordia.

The database is not encrypted. Anyone who can read your files can read your chats.

## What leaves the computer

Concordia sends no usage statistics and no crash reports. It has no server of its own on the internet, and hosted sign-in is switched off.

Your messages and the code that an agent reads go to that agent's provider. The agent's command line tool sends them. It can also make connections of its own, for updates or statistics. Those are up to the provider and are not listed here.

### Connections Concordia makes on its own

| Address                                  | Why                                                    | How to stop it                                                                 |
| ---------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------ |
| `github.com`                             | Newest version of Concordia, and its download          | A [managed policy](./managed-policy.md#updates) with updates `off`             |
| `registry.npmjs.org`                     | Newest version of Claude Code and other tools          | **Settings → Accounts & limits → Updates and checks → Provider update checks** |
| `downloads.claude.ai`                    | The same, for a Claude Code from Anthropic's installer | The same setting                                                               |
| `api.meta.ai`                            | The same, for Muse Code                                | The same setting                                                               |
| `antigravity-cli-auto-updater-….run.app` | The same, for Google Antigravity                       | The same setting                                                               |

### Connections after you turn something on

| Address                                                            | When                                                                    |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| `raw.githubusercontent.com`, `api.github.com`                      | Model prices, once you allow usage access                               |
| Other providers' usage addresses                                   | Limits of Grok Build, OpenCode and others, once you allow usage access  |
| GitHub, GitLab, Linear, Jira and others                            | When you connect them or open their pages in Concordia                  |
| `cdn.agentclientprotocol.com`                                      | List of more agents                                                     |
| `github.com`, `chatgpt.com`, `claude.ai`, `storage.googleapis.com` | When you install an agent, or when the built-in browser is set up       |
| `github.com`, `api.github.com`                                     | When you send [feedback](./feedback.md), and when its dialog opens      |
| `huggingface.co`                                                   | When you download a speech model                                        |
| OpenAI, xAI, OpenRouter or ElevenLabs                              | When you choose one of them for dictation, reading aloud or short texts |
| `open-vsx.org`                                                     | When you search for themes                                              |
| Your own receiver                                                  | When you set up an [export of logs](./telemetry.md)                     |
| Your other devices                                                 | When you allow [remote access](./remote-access.md)                      |

This list comes from reading the source and from watching a test run of a few minutes. In that run, the server looked up five addresses besides this computer: `registry.npmjs.org`, `api.meta.ai` and the Antigravity address at the start, then `raw.githubusercontent.com` and `api.github.com` after usage access was allowed. With **Provider update checks** off, the server looked up nothing outside after a new start. The app's pages loaded one thing from outside, the icons of two websites that a reply linked to, and they no longer do that. No real account was signed in, and most providers were turned off.

**Check it.** On Linux, this lists the connections that are open right now, with the program:

```sh
sudo ss -tnp | grep -v 127.0.0.1
```

On Windows, open Resource Monitor and look at **Network**.

## How to check a finished claim

An agent can say "done" when it is not. Concordia does not check such sentences for you, and nothing in the chat marks them as proven. These are ways to check.

1. **Look at the command, not the sentence.** Open the work above the reply. Each command shows its full output and its exit code. "All tests pass" needs a test command with exit code 0, after the last file change. See [Activity log](./activity-log.md).
2. **Look at the change.** Open the diff of the turn. It comes from Git, not from the agent. See [Diffs](./diffs.md).
3. **Run it yourself.** Open a terminal in the chat and run the same command.
4. **Ask Git.**

   ```sh
   git status
   git log --oneline -5
   git fetch && git status -sb
   ```

   The last line shows if your branch is really pushed.

5. **Check the pull request on its website**, with the list of checks.
6. **Ask a second agent.** Start a new chat with another provider and give it the claim and the commit. Don't tell it that the work is finished.

### Read the saved record

`concordia thread show` prints the state of a chat and its latest messages. Use the chat's ID from **Copy other → Chat ID** in its menu:

```sh
concordia thread show <chat ID>
```

To see every saved step, read the database. Save this as `steps.mjs`:

```js
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync(process.argv[2], { readOnly: true });
const rows = db
  .prepare(
    "select updated_at, type, status, payload_json from orchestration_v2_projection_turn_items where thread_id = ? order by ordinal",
  )
  .all(process.argv[3]);
for (const row of rows) console.log(row.updated_at, row.type, row.status, row.payload_json);
```

```sh
node steps.mjs ~/.concordia/userdata/statev2.sqlite <chat ID>
```

It only reads. Names in the database can change with a new version.

The provider's tool keeps its own record too, for example in `~/.claude/projects` and `~/.codex/sessions`. If the two differ, trust the provider's record of what the model said, and Git for what changed.
