# Permission modes

The permission mode decides whether an agent asks you before it runs a command or changes a file.

Press `Ctrl+Shift+A` in a chat to change it. The default for new chats is in **Settings → Chats → New chats → Permissions**, for everything or for one project.

| Mode                  | In the setup     | What the agent does                                                             |
| --------------------- | ---------------- | ------------------------------------------------------------------------------- |
| **Full access**       | **Just do it**   | Asks nothing. This is the default.                                              |
| **Auto**              | **Ask if risky** | The provider's own check allows routine actions, and you are asked about others |
| **Auto-accept edits** |                  | Changes files without asking, and asks before commands                          |
| **Supervised**        | **Always ask**   | Asks before commands and file changes. Some agents read files without asking.   |

An agent runs as you, with your rights.

## What each agent supports

| Agent                    | **Auto**                              | **Auto-accept edits** | Good to know                                                                                     |
| ------------------------ | ------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------ |
| Claude                   | Yes, unless its settings turn it off  | Yes                   | Its own rules can still ask in Full access. A reply you type while it asks declines the request. |
| Codex                    | Yes                                   | Yes                   | Your organization's rules can remove modes                                                       |
| Grok Build               | Yes                                   | Yes, not on Windows   | On Windows, no mode has a sandbox for files                                                      |
| Antigravity              | Depends on the account                | Yes                   | Can ask in Full access too                                                                       |
| Muse Code, fx            | Yes                                   | No                    | Full access needs fx 0.0.14                                                                      |
| OpenCode                 | No                                    | Yes                   | Asks before it reads `.env` files, except in Full access                                         |
| Pi                       | No                                    | Yes                   |                                                                                                  |
| Kiro                     | No                                    | No                    | In Supervised, it also asks you to review the changes of a turn                                  |
| Agents added through ACP | Approves everything, like Full access | Yes                   | They can have rules of their own                                                                 |

A mode that an agent does not have works like **Supervised**. If your organization also removes **Supervised**, the chat uses the broadest mode left that allows no more than the one you chose. If there is none, the turn stops and names the rule. Choose another mode then.

## Approvals that Concordia remembers

If Codex asks to use one of Concordia's tools, **Always allow in this project** saves the answer. Take it back in **Settings → Accounts & limits → Tools → Concordia tools**.

## Git hooks

Below Full access, Concordia asks every time before it opens a pull request for an agent and the push would run your Git hooks. If the agent runs `git push` itself, the rules above apply.
