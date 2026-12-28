---
slug: index
---

# Concordia User Guide

This page explains what you need to start with Concordia and lists every guide, in the order a new user is likely to need them.

## How Concordia works

Concordia is an app for Windows and Linux that runs coding agents. An agent is a program that writes code for you, such as Claude Code or Codex. Concordia starts the agents that are installed on your computer and shows their work in one window. It contains no model of its own.

![Desktop, web, and phone clients connect to the Concordia server on your host, which drives the coding agents installed there; agents talk directly to your provider](./images/how-it-works.svg)

### Core concepts

| Word            | What it means                                                                                                                                                                                                                      |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Provider        | The agent program and the company behind it. Concordia works with Claude Code, Codex, Grok Build, Google Antigravity, OpenCode, Kiro, Pi, Muse Code, fx, and any agent that speaks [ACP](./providers-acp.md).                      |
| Server and host | The Concordia server starts the agents and saves the chats. It runs on the host, the computer that has your code and the agent programs. The desktop app starts it for you.                                                        |
| Environment     | One Concordia server with its settings. The desktop app, a browser and your phone can each connect to several environments.                                                                                                        |
| Project         | A folder on the host that agents work in: a Git repository, a [folder with several repositories](./multi-repo-projects.md), or a plain folder. You can also [chat without a project](./thread-sidebar.md#start-without-a-project). |
| Chat            | The conversation about one task. You can change the provider or model in the middle of it, and its agent can hand work to other agents.                                                                                            |
| Worktree        | A second working folder of the same Git repository, on a branch of its own. Start chats in a **New worktree** when several agents should work at the same time without changing each other's files.                                |
| Permission mode | Decides whether the agent of a chat asks before it acts. New chats start in **Full access**, which asks nothing. See [Permission modes](./permission-modes.md).                                                                    |

## Prerequisites and expectations

- **An account with a provider.** Concordia sells no access to models. You need at least one agent that is installed and signed in, with your own subscription or API key. The Welcome page can install Claude Code, Codex and Antigravity and start their sign-in.
- **A host that stays awake.** When the host sleeps, its agents stop working until it wakes up, also for a phone that is connected to it.
- **Git, for some features.** Branches, worktrees, the changes of a turn, and pull requests need a Git repository. Pull requests also need an [account with the site that hosts it](./source-control.md#connect-an-account).

Your code and messages go from the host to the provider you chose. Concordia has no servers on the internet. [What leaves the computer](./behind-the-scenes.md#what-leaves-the-computer) lists every connection.

Concordia is made for the agents above, not for running local models. A local model can still write [chat titles and other short texts](./text-generation.md).

Look, sounds and other preferences belong to the device you set them on. Settings of providers, chats and worktrees belong to the environment, and a project can [override many of them](./project-settings.md).

## Quickstart

1. [Install Concordia](./install.md) on the computer that has your code.
2. Set up an agent on the [Welcome page](./welcome-page.md), which opens at the first start.
3. Open a project and [start a chat](./thread-sidebar.md#start-a-chat).
4. If you want, [open Concordia on your phone](./remote-access.md#open-it-on-your-phone).

## Documentation index

### Getting started

- [Install Concordia](./install.md): Install, update and remove the app, or build it yourself.
- [Welcome page](./welcome-page.md): Set up agents, find your projects and bring over earlier chats.
- [What Concordia is](./about-concordia.md): What the app does and how it differs from T3 Code.
- [FAQ](./faq.md): Short answers to common questions.
- [What happens behind the scenes](./behind-the-scenes.md): What runs, what agents are told, what is stored and what leaves the computer.
- [Status](../status.md): What is finished and what is missing.

### Work with an agent

- [Working with chats](./thread-sidebar.md): Start, sort, snooze, settle and archive chats.
- [Messages and context](./composer.md): Write messages, attach files, and send more while the agent works.
- [Permission modes](./permission-modes.md): Decide when an agent has to ask you.
- [Needs attention](./needs-attention.md): See everything that waits for you, in one list.
- [Decision cards](./decision-cards.md): Answer questions that come with their evidence.
- [Files in question answers](./question-attachments.md): Attach files and pictures to an answer.
- [Review several things at once](./reviews.md): Give a verdict and comments on several pictures, pages, texts or files.
- [Board](./board.md): Look up the questions, answers and decisions of a chat.
- [Activity log](./activity-log.md): See which commands and tools an agent used.
- [Voice input](./voice-input.md): Dictate messages.

### Look at the results

- [Diffs and workspace files](./diffs.md): Read changes, comment on lines and edit files.
- [Source control](./source-control.md): Connect GitHub and other hosts, and work with pull requests and issues.
- [What agents show you](./html-renders.md): Pages, pictures, videos and diagrams beside the chat.
- [Built-in browser](./browser.md): Try a web app beside the chat, alone or together with the agent.
- [Import browser sessions](./browser-import.md): Bring the sign-ins of another browser into the built-in one.
- [Terminal](./terminal.md): Run commands on the host.
- [Devices](./devices.md): Use iOS simulators, Android emulators and Android phones beside a chat.
- [SnapShots](./snap-shot.md): Attach a picture of any window to a message.

### Accounts and limits

- [Accounts and switching](./accounts.md): Use several accounts, and choose what happens at a usage limit.
- [Usage and limits](./usage.md): See tokens, estimated costs and the limits of each account.
- [How a fresh chat gets its map](./portable-handoffs.md): What a new session is told about the chat so far.

### Providers

- [Claude](./providers-claude.md): Set up Claude Code and its accounts, skills and browser extension.
- [Codex](./providers-codex.md): Set up Codex and its accounts and options.
- [Grok Build](./providers-grok.md): Set up Grok Build, which also takes over from the earlier Cursor provider.
- [Antigravity](./providers-antigravity.md): Set up Google's agent.
- [OpenCode](./providers-opencode.md): Use OpenCode 1.x or 2.x, or a server of your own.
- [Kiro](./providers-kiro.md): Set up the Kiro CLI and its custom agents.
- [Pi](./providers-pi.md): Use your Pi installation with its extensions.
- [Muse Code](./providers-muse.md): Set up Muse Code.
- [fx](./providers-fx.md): Set up fx.
- [ACP providers](./providers-acp.md): Add any other agent that speaks the Agent Client Protocol.

### Several agents and automation

- [Subagents and delegation](./subagents.md): Let one agent hand work to others.
- [Cloud agents](./cloud-agents.md): See the agents that Claude runs on Anthropic's computers.
- [Scheduled tasks](./project-settings.md#scheduled-tasks-and-webhooks): Start a prompt at a set time or from another program.
- [Workflows](./workflows.md): Chain agents, code and approvals into one run with several steps.
- [Outside agents](./outside-agents.md): Let an agent outside Concordia read and start chats.

### Projects and settings

- [Settings and project overrides](./project-settings.md): Set something for every project or for one, and clean up worktrees.
- [Project configuration (`concordia.json`) and actions](./concordia-json.md): Share setup scripts and defaults in the repository.
- [Projects with several repositories](./multi-repo-projects.md): Let one chat work in more than one repository.
- [MCP servers and skills](./tools.md): Give agents more tools, or hide skills from them.
- [Text generation models](./text-generation.md): Choose who writes titles, branch names and commit messages.
- [Secrets](./secrets.md): Give agents keys without writing them into the chat.
- [1Password service account](./secrets-1password-service-account.md) and [1Password Connect](./secrets-1password-connect.md): Read secrets on a host where nobody can confirm a prompt.

### Make it yours

- [Appearance and themes](./appearance.md): Change colors, fonts and motion.
- [Keybindings](./keybindings.md): Look up and change keyboard shortcuts.
- [Keyboard focus](./keyboard-focus.md): Move through the app without a mouse.
- [Prompt links](./prompt-links.md): Share a link that opens a prepared message.
- [Use Concordia as your default browser](./default-browser.md): Open links from other apps in Concordia, on macOS only.
- [Custom frontends on desktop](./custom-frontends.md): Use your own version of the interface.

### Other devices and servers

- [Remote access](./remote-access.md): Use Concordia from a phone or another computer, and link several machines.
- [Running Concordia in the background](./background-service.md): Keep a host reachable without an open window.
- [CLI reference](./cli.md): Look up the `concordia` commands.
- [Guest links](./guest-links.md): Not available in Concordia, and what to use instead.

### Problems and administration

- [What the computer is busy with](./computer-load.md): Find out what makes the computer slow.
- [Maintenance, power, and diagnostics](./diagnostics.md): Keep the computer awake, and find the cause of errors.
- [Send feedback](./feedback.md): Say what went wrong or what you would like.
- [Test with friends](./test-with-friends.md): Let others try Concordia.
- [Chats from older Concordia versions](./thread-migration.md): What happens to chats from version 1.
- [Managed policy](./managed-policy.md): Set and lock settings for everyone on a computer.
- [Telemetry](./telemetry.md): There is none, but you can send logs to a receiver of your own.
- [Open source licenses](./open-source-licenses.md): Find the licenses of the software inside Concordia.
