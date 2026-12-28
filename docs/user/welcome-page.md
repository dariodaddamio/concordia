# Welcome page

The Welcome page opens at the first start. It sets up an agent, finds your projects and asks a few questions. Open it again from **Settings → Advanced → About → Welcome page**.

## Set up an agent

An agent is the program that writes code for you, such as Claude Code or Codex. One is enough.

1. Click **Set up**. Concordia installs the agent with the provider's own installer. **Show command** shows what runs.
2. Click **Open** and sign in on the provider's page.
3. If the page shows a code, paste it and click **Finish**. Codex on another device works the other way: enter Concordia's code on the page.

**Other ways to sign in** has API keys and a terminal. If an installation fails, choose **Retry** or **Use a terminal**. Claude and Codex accounts that are already on the computer are listed below, with a **Use** button.

## Questions before the first chat

After **Start**, Concordia asks up to five questions. You can change each answer later:

| Question                                 | In the settings                                                                                |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------- |
| May agents run commands without asking?  | **Chats → New chats → Permissions**, see [Permission modes](./permission-modes.md)             |
| What happens at a usage limit?           | **Accounts & limits → At a usage limit**, see [Accounts](./accounts.md#go-on-at-a-usage-limit) |
| Do you want notifications?               | **Questions & alerts → Alerts**                                                                |
| Should agents know the time?             | **Chats → Writing messages → Tell agents the time**                                            |
| Should Concordia show how much you used? | **Usage access** on the card of each account, see [Usage](./usage.md)                          |

## Bring over your work from T3 Code

If T3 Code is on the same computer, choose **Bring over** on the Welcome page or in **Settings → Projects & code → Bring over your work from T3 Code**. Nothing changes in T3 Code, and it can stay open.

| Comes over                                                   | Stays behind                                                                  |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| Projects, and chats with messages, attachments and subagents | Chats that still work or wait for you. Bring them over later.                 |
| Settings, shortcuts and themes that you have not set here    | Scheduled tasks, workflows, MCP servers, and settings for worktrees and voice |
| Accounts, without keys and sign-ins                          | Keys, sign-ins, paired devices, and connections to other computers and hosts  |
|                                                              | Unsent messages, saved prompts and browser data                               |

- Keep the folder `~/.t3`, even after you remove T3 Code. Your worktrees are in it.
- Continue a chat in one of the two apps only, with the account it used.
- Bringing over again adds what is missing. It does not update chats that are already here.
- If your own hooks, subagents or skills name `mcp__t3-code__…`, change that to `mcp__concordia__…`.

## Find your projects

Concordia lists the folders in which you used Claude Code, Codex or Pi, and brings the chats of the last 30 days along. Choose them with **Review all**, or do it later in **Settings → Projects & code → Import projects and their chats**.

Of each chat, up to 200 messages come over, without tool calls and attachments. One pass reads up to 100 chats for each project.
