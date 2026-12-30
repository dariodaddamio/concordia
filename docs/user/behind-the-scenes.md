# What happens behind the scenes

What runs on your computer, what an agent is told, what is stored, and what leaves the computer.

## What runs

| Program                           | What it does                                                                                                               |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Concordia window                  | Shows the chats                                                                                                            |
| Concordia server                  | Starts agents, runs Git and terminals, saves chats. It listens on port 3873, on this computer only unless you change that. |
| The agent's own command line tool | For example `claude` or `codex app-server`. It talks to the provider.                                                      |
| `acp-mcp-bridge`                  | Connects some agents to Concordia's tools                                                                                  |
| `t3-resource-monitor`             | Measures memory and processor for [Computer load](./computer-load.md)                                                      |

An agent runs as you, with your rights. See [Permission modes](./permission-modes.md).

## What an agent receives

| Text                                                       | Written by                                                           | Where to read it                                                                                       |
| ---------------------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| The provider's system prompt                               | The provider                                                         | In its documentation, as far as it is public                                                           |
| Your rules, such as `CLAUDE.md` or `AGENTS.md`             | You                                                                  | In your project and the account's folder                                                               |
| Who runs the agent, how to link files and pull requests    | Concordia                                                            | [`runtimeInstructions.ts`](../../packages/provider-core/src/server/runtimeInstructions.ts)             |
| How to use subagents, other chats, the browser and devices | Concordia                                                            | [`orchestrationInstructions.ts`](../../packages/provider-core/src/server/orchestrationInstructions.ts) |
| Concordia's tools                                          | Concordia                                                            | `tools.ts` in each folder of [`toolkits`](../../apps/server/src/mcp/toolkits)                          |
| The [map](./portable-handoffs.md), in a fresh session      | Concordia, and a model its [brief](./portable-handoffs.md#the-brief) | Click **Map** in the chat                                                                              |

Claude gets Concordia's texts at the end of its system prompt, Codex as extra context, and ACP agents in front of your first message. A short note marks messages that come from another chat, a schedule or a script.

The map contains the names you gave your accounts, so the next provider sees them.

A model also writes [titles and other short texts](./text-generation.md#where-the-text-goes) from your messages. For the brief it reads up to 280,000 characters of the chat, with commands and the end of their output, on the chat's own account unless you chose another model. Passwords and keys that Concordia recognizes are left out.

## What is stored and where

Everything is in `~/.concordia`, on Windows `C:\Users\<you>\.concordia`, or where `CONCORDIA_HOME` points. It is not encrypted.

| Path in `~/.concordia`    | What it holds                                                                |
| ------------------------- | ---------------------------------------------------------------------------- |
| `userdata/statev2.sqlite` | Chats, messages, tool calls, questions and answers, briefs                   |
| `userdata/settings.json`  | Settings                                                                     |
| `userdata/secrets/`       | Keys you gave to Concordia, and its own. Only your user can open the folder. |
| `userdata/attachments/`   | Files and pictures from chats                                                |
| `userdata/logs/`          | Logs                                                                         |
| `userdata/usage-*.json`   | Numbers for the Usage page                                                   |
| `caches/`                 | What Concordia last knew about each agent                                    |
| `worktrees/`              | Separate checkouts of your projects                                          |
| `scratch/`                | Folders of chats without a project                                           |

| Outside this folder                                                      | What it holds                                                                    |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| `~/.config/concordia-app` on Linux, `%APPDATA%\concordia-app` on Windows | Window size, drafts and browser data                                             |
| The folders of the agents, such as `~/.claude` and `~/.codex`            | Sign-ins, and the provider's own copies of your chats                            |
| Your Git repositories                                                    | Hidden checkpoints to undo a turn. `git for-each-ref refs/concordia` lists them. |

To make a backup, close Concordia and copy `~/.concordia/userdata`.

## What leaves the computer

Concordia sends no usage statistics and no crash reports, and has no server on the internet. Your messages and the code an agent reads go to the agent's provider. The agent's own tool sends them, and can make connections that are not listed here.

### Connections Concordia makes on its own

| Address                                  | Why                                                    | How to stop it                                                                 |
| ---------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------ |
| `github.com`                             | Newest version of Concordia, and its download          | A [managed policy](./managed-policy.md#updates) with updates `off`             |
| `registry.npmjs.org`                     | Newest version of Claude Code and other tools          | **Settings → Accounts & limits → Updates and checks → Provider update checks** |
| `downloads.claude.ai`                    | The same, for a Claude Code from Anthropic's installer | The same setting                                                               |
| `api.meta.ai`                            | The same, for Muse Code                                | The same setting                                                               |
| `antigravity-cli-auto-updater-….run.app` | The same, for Google Antigravity                       | The same setting                                                               |

### Connections after you turn something on

| Address                                                            | When                                                                                                        |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| `raw.githubusercontent.com`, `api.github.com`                      | Model prices, once you allow usage access                                                                   |
| Other providers' usage addresses                                   | Limits of Grok Build, OpenCode and others, once you allow usage access                                      |
| GitHub, GitLab, Linear, Jira and others                            | When you connect them or open their pages in Concordia                                                      |
| `cdn.agentclientprotocol.com`                                      | List of more agents                                                                                         |
| `github.com`, `chatgpt.com`, `claude.ai`, `storage.googleapis.com` | When you install an agent, or when the built-in browser is set up                                           |
| `github.com`, `api.github.com`                                     | When you send [feedback](./faq.md#how-do-i-send-feedback), and when its dialog opens                        |
| `huggingface.co`                                                   | When you download a speech model                                                                            |
| OpenAI, xAI, OpenRouter or ElevenLabs                              | When you choose one of them for dictation, reading aloud or short texts                                     |
| `open-vsx.org`                                                     | When you search for themes                                                                                  |
| Your own receiver                                                  | When you set up an [export of logs](./diagnostics.md#export-diagnostics-to-your-own-opentelemetry-receiver) |
| Your other devices                                                 | When you allow [remote access](./remote-access.md)                                                          |

The lists come from the source and from a short test run without real accounts.

## Names from T3 Code

The old names of T3 Code's files, commands and variables still work. These stay, because other programs depend on them:

- Agents such as Codex see `T3 Code` as the app that starts them.
- Messages from other chats and schedules start with `[T3 Code: …]` for the agent.
- The helper is called `t3-resource-monitor`.
