# Welcome page

![The Welcome page with agents and projects](./images/welcome.webp)

The Welcome page opens at the first start. An agent is the program that writes code for you, such as Claude or Codex. One is enough to start; everything else on the page can wait.

- Reopen it anytime from **Settings → Advanced → About → Welcome page → Open**.
- Concordia starts in English. When your computer uses another language that Concordia speaks, the page offers it at the top.
- To import more projects later, open **Settings → Projects & code → Import projects and their chats**. It scans the environment shown there and opens the full project list; pick another environment in Settings to import from it.

## Agents

Claude Code, Codex, and Antigravity are always listed first. Other agents on the computer follow, then **Add more agents** for everything else.

**Set up** opens one agent and walks you through numbered steps. Only one agent is open at a time.

1. **Install**: Installs the official CLI with the vendor's own installer. **Show command** shows what runs. Skipped when the CLI is already installed.
2. **Sign in**: Press **Open** to open the vendor's sign-in page in a new tab. Nothing opens until you press it.
3. **Paste the code**: When the page shows a code, paste it and press **Finish**. On the same computer the page finishes the sign-in by itself, so there is no third step.

Codex on another device shows a code instead: copy it, then enter it on the page that **Open** shows. **Other ways to sign in** lists other methods, such as an API key, and a terminal. **Cancel** stops the agent's install or sign-in.

- **Set up all**: Installs every agent that is not ready at the same time, then opens them one by one. When one is ready, the next one opens.
- **Older servers**: When the computer cannot install or sign in for you, the step opens a terminal with the command typed in.
- **Outdated or other agents**: **Update** or selecting the agent opens its page in **Settings → Accounts & limits**. **Browse** opens a public list of more agents, the ACP Registry.
- **When an install fails**: The step says why. Press **Retry**, or **Use a terminal** to run the same command yourself. After a minute without an end, it says so, and you can cancel and try again.
- **Desktop CLI**: Click **Add to PATH** if the `concordia` command isn't yet on your shell `PATH`.
- **From a chat**: When an agent is not installed or not signed in, its banner offers **Set up**, which opens this page with that agent's setup started.

Chat titles and other short texts go to the account the chat runs on, so signing in to a second agent does not send it anything from your other chats. See [Where the text goes](./text-generation.md#where-the-text-goes).

Projects open once one agent is ready. Click **Start** then, answer up to [five questions](#questions-before-the-first-chat), and write your first message. Without a project you land in a chat without one. **Start without an agent** asks only the first question.

### More accounts on this computer

Under the agents, the page lists the Claude and Codex accounts on this computer that Concordia does not use yet. **Use** adds one, **Use all** adds them all. See [Accounts and switching](./accounts.md#use-the-accounts-that-are-already-there).

When Cursor or Grok is on this computer, **Grok Build** is listed too. These apps and Antigravity keep their sign-in for themselves, so you sign in once more.

## Questions before the first chat

After **Start**, Concordia asks up to five questions, one at a time, with an answer already selected. They are asked once, and you can change every answer later in the settings.

| Question                                                                                                                    | Later in the settings                               |
| --------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| What an agent does when it wants to run a command. See [Permission modes](./permission-modes.md)                            | **Chats → New chats → Permissions**                 |
| What a chat does when its account reaches its limit. See [Accounts](./accounts.md#go-on-at-a-usage-limit)                   | **Accounts & limits → At a usage limit**            |
| Whether you get a [notification and a sound](./needs-attention.md#notifications-and-sound) when a chat is done or needs you | **Questions & alerts → Alerts**                     |
| Whether agents learn when each message was sent. See [Tell agents the time](./composer.md#tell-agents-the-time)             | **Chats → Writing messages → Tell agents the time** |
| Whether Concordia shows how much of your limits is used                                                                     | On the card of each account, and on the Usage page  |

- Press Enter to go on, the arrow keys or a number to choose, and Escape to go back.
- An answer is saved when you go on from its question. If you close Concordia in between, it comes back to the open question.
- A question is left out when it is already answered, for example by the settings from T3 Code, or when an administrator or your permissions leave you no choice.
- The second question needs two accounts that can take over for each other. If you add the second one later, it comes at the end of adding it.
- **Why we ask this** below the answers opens the reason for a question. The same line is in the settings.
- The last one is about the [Usage page](./usage.md) and the list of [cloud agents](./cloud-agents.md). Without it both stay empty. The meter in a chat shows the limits of Claude and Codex either way, because these agents report them by themselves.

## Bring over your work from T3 Code

This step appears only when T3 Code has data on the computer that runs Concordia. It shows how many projects and chats it found. Choose **Bring over** or **Skip**. You can do it later, or again, in **Settings → Projects & code → Bring over your work from T3 Code**. An agent can do it too, when you ask for it.

T3 Code can stay open. The move only reads its files and changes nothing in them.

**What comes over**

- Projects, and chats with their messages, attachments and subagents, also chats without a project. Archived, settled, snoozed and pinned chats stay that way.
- Settings, keyboard shortcuts and themes, where you have not set your own.
- Provider accounts as entries, without their keys and sign-ins. Add those again in **Settings → Accounts & limits**. An account that would use the sign-in of another one without its key comes over turned off. Turn it on once it has its key.

**What stays in T3 Code**

- Keys, tokens, sign-ins, MCP servers, paired devices and guest links.
- Connections to issue trackers, source control hosts and other computers.
- Chats that are still working or wait for your answer. Bring them over when they are done.
- Scheduled tasks and workflows, so that they do not run twice.
- Settings for worktree folders and their cleanup, automatic resuming, voice models and the export of logs.
- What the window of T3 Code keeps for itself: messages you have not sent, saved prompts, open tabs and browser data.
- Usage numbers from before the history that your agents still have.

**Good to know**

- Keep T3 Code's data folder (`~/.t3`), also when you uninstall T3 Code. Worktrees, the folders of chats without a project, and projects that T3 Code created are in it, and your chats go on using them there. Concordia does not remove these worktrees.
- You can go on working in Concordia meanwhile. A message that you send while the chats are added gets its answer when the move is done. With a year of work that took about 20 seconds.
- Bringing over a second time adds only what is missing. It does not update a chat that is already here with newer messages from T3 Code.
- To continue a chat, sign in with the account it used. Continue it in one app only: both would write to the same conversation of the agent.
- A message that waited in a queue comes over unsent. Send it when you want it.
- When the folder of a project is gone, you can read its chats but not continue them until the folder is back.
- Quiet chats settle after a while, as all chats do in Concordia. The number of days is under **Settings → Chats**.
- If something goes wrong, or Concordia closes in the middle, nothing is brought over and you can start again. When Concordia says that T3 Code is newer or older than it can read, update that app and try again.

## Projects and conversation import

Concordia scans directories used by Claude Code, Codex, and Pi (turn on Pi under **Add more agents** to include Pi sessions).

- Git repositories active in the last 30 days with at least three conversations are pre-selected (excluding already-added projects, Codex scratch directories, and `Downloads`). Use **Review all** to customize the selection.
- Conversations active in the last 30 days are imported so you can continue them in Concordia.

### Import limits

Conversation import is best-effort:

- Keeps the first user prompt and the most recent visible user/assistant messages (up to 200 messages total), omitting tool activity and attachments.
- Skips malformed/empty sessions, files over 4 GiB, sessions over 32 MiB of kept text/metadata, or sessions with over 100,000 records.
- Each import pass reads up to 100 conversations and 4 GiB per project. Reopen the Welcome page and select the project in **Review all** to continue importing a larger batch; already-imported conversations are skipped.
