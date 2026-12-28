---
slug: index
---

# Concordia User Guide

Concordia is a desktop and web app that runs coding agents such as Claude Code and Codex on your computer, with your own accounts.

1. [Install Concordia](./install.md) on the computer that has your code.
2. Set up an agent on the [Welcome page](./welcome-page.md).
3. Open a project and [start a chat](./thread-sidebar.md#start-a-chat).

![Desktop, web and phone connect to the Concordia server on your computer, which runs the agents. The agents talk directly to their provider.](./images/how-it-works.svg)

| Word         | What it means                                                                                                           |
| ------------ | ----------------------------------------------------------------------------------------------------------------------- |
| Agent        | A program that writes code for you. You need your own account with its provider.                                        |
| Server, host | The Concordia server starts the agents and saves the chats. The computer it runs on is the host, and has to stay awake. |
| Environment  | One Concordia server with its settings. An app or browser can connect to several.                                       |
| Project      | A folder that agents work in                                                                                            |
| Chat         | The conversation about one task. You can change its agent or account at any time.                                       |
| Worktree     | A second working folder of the same Git repository, on its own branch                                                   |

Shortcuts are written for Windows and Linux. On a Mac, press `Cmd` instead of `Ctrl`.

## Documentation index

### Getting started

- [Install Concordia](./install.md)
- [Welcome page](./welcome-page.md): Set up an agent, find projects, bring chats from T3 Code.
- [FAQ](./faq.md): Short answers, and how to send feedback.
- [What happens behind the scenes](./behind-the-scenes.md): What runs, what is stored, what leaves the computer.
- [Status](../status.md)

### Work with an agent

- [Working with chats](./thread-sidebar.md)
- [Messages and context](./composer.md)
- [Permission modes](./permission-modes.md)
- [Needs attention](./needs-attention.md): What waits for you in all chats.
- [Decision cards](./decision-cards.md): Answer an agent's questions.
- [Allow a blocked command once](./blocked-commands.md): For your own hooks.
- [Review several things at once](./reviews.md)
- [Board](./board.md): Questions, answers and decisions of a chat.
- [Voice input](./voice-input.md)

### Look at the results

- [Diffs and workspace files](./diffs.md)
- [Source control](./source-control.md)
- [What agents show you](./html-renders.md)
- [Built-in browser](./browser.md)
- [Terminal](./terminal.md)
- [Devices](./devices.md)

### Accounts and limits

- [Accounts and switching](./accounts.md)
- [Usage and limits](./usage.md)
- [How a fresh session gets its map](./portable-handoffs.md)

### Providers

- [Claude](./providers-claude.md)
- [Codex](./providers-codex.md)
- [OpenCode](./providers-opencode.md)
- [Antigravity](./providers-antigravity.md)
- [Grok Build, Kiro, Pi, Muse Code, fx and others](./providers-acp.md)

### Several agents and automation

- [Subagents and delegation](./subagents.md)
- [Cloud agents](./cloud-agents.md): Agents that Claude runs on Anthropic's computers.
- [Scheduled tasks](./project-settings.md#scheduled-tasks-and-webhooks)
- [Workflows](./workflows.md): Scripts with several steps, agents and approvals.
- [Outside agents](./outside-agents.md): Control Concordia from another agent or a script.

### Projects and settings

- [Settings and project overrides](./project-settings.md)
- [Project configuration (`concordia.json`)](./concordia-json.md)
- [Projects with several repositories](./multi-repo-projects.md)
- [MCP servers and skills](./tools.md): Give agents more tools.
- [Text generation models](./text-generation.md): Who writes titles and commit messages.
- [Secrets](./secrets.md)

### Make it yours

- [Appearance and themes](./appearance.md)
- [Keybindings](./keybindings.md): Shortcuts, keyboard use and screen readers.
- [Prompt links](./prompt-links.md): A link that opens a prepared message.
- [Custom frontends on desktop](./custom-frontends.md)

### Other devices and servers

- [Remote access](./remote-access.md)
- [Running Concordia in the background](./background-service.md)
- [CLI reference](./cli.md)

### Problems and administration

- [What the computer is busy with](./computer-load.md)
- [Maintenance, power, and diagnostics](./diagnostics.md)
- [Managed policy](./managed-policy.md): Settings for everyone on a computer.
