# Claude

This page shows how to use Claude Code in Concordia: how to sign in, add more accounts, and choose what happens at a usage limit or in a long chat. Concordia runs the Claude Code that is installed on your computer, with its own sign-in, skills and plugins.

## Set up Claude Code

Click **Set up** next to Claude Code on the Welcome page, or open Claude in **Settings → Accounts & limits**. If Claude Code is missing, Concordia installs it with Anthropic's installer. Then Claude Code's own sign-in opens in your browser.

1. Choose **Claude subscription** if you have a plan, or **Anthropic Console** to pay for each use of the API.
2. Sign in on claude.ai. Concordia never asks for your Claude password.
3. If you signed in on another device, claude.ai shows a code. Paste it into Concordia.

You can also run `claude auth login` yourself. The Welcome page offers **Use a terminal** for that.

## Add another account

Open Claude in **Settings → Accounts & limits** and choose **Add account**. Concordia makes a folder for the new account and starts the same sign-in. The accounts you already have stay signed in.

1. Choose the account on the sign-in page. If claude.ai picks one for you, sign out there first or open the link in a private window.
2. Check the email that Concordia shows and confirm it. The name of the account contains only a part of the email, and you can change it on the account's card.

To use the new account in a chat, choose one of its models in the model picker. It starts with a [map of the chat](./portable-handoffs.md), because it cannot open the session of the first account.

The new account ignores Claude sign-ins, API keys and addresses that are set in the environment of the computer. If it needs one, add it on its card under **Environment → Variables**.

If you reload the window during the sign-in, it goes on there. Other windows only show that it is running. If you cancel, the card says **Not signed in** and offers **Continue** and **Remove**. Removing the account keeps its folder, which you can delete under [Tidy up accounts](#tidy-up-accounts).

## Go on with another account at a limit

When an account reaches its usage limit in the middle of a turn, the chat can go on with your next Claude or Codex account. [Go on at a usage limit](./accounts.md#go-on-at-a-usage-limit) explains the choices and which accounts a chat may use by itself. This section describes the details, which are the same for Claude and Codex.

You set the order in **Settings → Accounts & limits → At a usage limit**. Drag the accounts or use the arrows. Chats of each provider have an order of their own. It starts with the accounts of that provider, and the accounts of the other one come after them. You can move any of them up, or take an account out so that chats never go on with it.

The next account gets a [map of the chat](./portable-handoffs.md) and continues the unfinished turn. It is told to check what was already done before it repeats anything that pushes, deploys, sends or deletes. Waiting messages, files, the folder, the branch, plan mode and the permission mode stay. If the next account does not have that permission mode, the chat runs in **Supervised** and says so. If a question is open, your answer starts the next account.

A row in the chat says which account stopped, which one goes on, on which model, and when the first one resets. When no account is left, the chat waits and names the one that resets first. Choose **Continue then** to let it go on at that time.

### Stand-in models

Between Claude and Codex, the chat goes on with a model of the same strength and the nearest reasoning level. The strongest model takes over for the strongest, and the small, fast one for the small, fast one. Under **Stand-in models** you can choose another one for each model, or **None** if chats on that model should not go to the other provider by themselves.

An account of the same provider that does not offer the chat's model is skipped, unless you choose a stand-in for it. A model that has no room for the files of the unfinished message is skipped too.

### Go back to the first account

Chats stay on the new account. Turn on **Go back to the first account after its reset** if your next message after the reset should start on the first account again, also when the other provider took over. To do this for one chat only, use the buttons in its row. To keep one chat where it is, click its title and choose **At a usage limit → Stay on this account**.

A chat does not go back to an account that can cost extra. It also does not go back to one that has used more than 90% of a limit, so that it does not move back and forth between two accounts that are nearly used up.

Concordia changes the account only at a limit that Claude or Codex itself reports. Other errors, such as a short pause after many requests, never do that. A chat uses the accounts and the order of the computer it runs on.

## Tidy up accounts

**Settings → Accounts & limits → Found on this computer** lists the Claude and Codex accounts on the computer that runs Concordia, also those that other tools made. You see when each one was last used, how large it is and whether Concordia uses it. **Details** shows its folder.

| Button                     | What it does                                                                                                                                                                             |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Check who is signed in** | Asks Claude or Codex about an account that Concordia does not use. This happens only on your click, because the command can save files of its own in that folder.                        |
| **Use**                    | Concordia works with the account where it is. Nothing is copied, and you do not sign in again.                                                                                           |
| **Stop using**             | Takes the account out of Concordia and leaves its folder alone.                                                                                                                          |
| **Move into Concordia**    | You sign in once more, into a new folder that only Concordia uses. The chats in the old folder stay there. Afterwards you can remove the old account.                                    |
| **Remove**                 | Puts the folder with its sign-in, settings and chats into the recycle bin, where you can get it back. Nothing is removed if there is no recycle bin or a program still uses the account. |

Some folders cannot be removed here:

- `~/.claude` and `~/.codex`, because Claude Code and Codex also use them in a terminal.
- A folder that `CLAUDE_CONFIG_DIR` or `CODEX_HOME` names, or that another account in the list links into.
- A folder with a name of its own, such as `~/.claude-work`, because somebody made it by hand. You can still use it.

Concordia looks only in [the usual places](./accounts.md#use-the-accounts-that-are-already-there). A folder somewhere else appears once an account uses it. On macOS, a Claude sign-in can stay in the Keychain after its folder is gone, so sign out first if you want to remove that too.

## Presets and folders of your own

Choose **Add provider → Claude** to set up an account whose folder you made yourself, or a ready-made entry for a router. A router is a service that passes requests on to models of several companies. Enter the folder in **CLAUDE_CONFIG_DIR path**.

- An empty path means the default folder, which your first account uses. Concordia refuses to sign in there from another account.
- Accounts with the same folder share one sign-in. A chat can move between them without a map.
- Put API keys and other addresses in **Environment → Variables**, not in **Launch arguments**. Do not change `HOME` for this, because Claude Code would then look for the system keychain in the wrong place.
- In `--settings` and `--append-system-prompt-file`, `~` means the home folder on the server. Other relative paths start at the folder of the chat.

## Compact long conversations

By default, a Claude chat that gets too long goes on in a fresh session with a map, both [when the context is nearly full](./portable-handoffs.md#when-the-context-is-nearly-full) and [after a break](./portable-handoffs.md#when-you-come-back-after-a-break). Claude then does not compact by itself. To compact means that Claude replaces the conversation with a summary. You can always do it yourself with `/compact`.

If you turn off **Settings → Accounts & limits → Fresh session when the context is full**, these settings decide when Claude compacts:

- **Auto-compact after**, in the settings of the Claude account, takes a number between 100,000 and 1,000,000 tokens. Claude compacts there, and its context stays as large as before.
- **Limits in detail → Background compaction** prepares a summary on a copy of the conversation while you work. Each summary [counts toward your usage](https://code.claude.com/docs/en/settings-reference#precomputecompactionenabled), even if it is never used. To stop only these summaries, set `"precomputeCompactionEnabled": false` in Claude's own settings.
- **Limits in detail → Idle chats** decides what happens to a chat with more than 200,000 tokens after a break. An account can have its own choice.

| Idle chats                          | What happens                                                                                                                                                                                                                                                                                                         |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **When you return**, the default    | Your next message compacts the chat first, once Claude's cache of it has expired. That takes about an hour with a subscription and five minutes with the API, Bedrock or Vertex. A notice above the message box says so. Choose **Keep full history** there, or click the **Compact** chip next to Send, to skip it. |
| **Before the cache expires (beta)** | Concordia sends `/compact` shortly before the cache expires. If that moment is missed, your next message compacts the chat.                                                                                                                                                                                          |
| **Never**                           | A break never compacts a chat.                                                                                                                                                                                                                                                                                       |

A scheduled task that continues the same chat sends `/compact` right after its run, if its next run comes after the cache has expired. **Never** turns this off too.

## Steering, usage limits, and tasks

When you [send a message into a running turn](./composer.md#send-while-the-agent-is-working), Claude reads it after the current step. If a command or a subagent has been running for three seconds, Concordia asks Claude to move it to the background, so that Claude can read your message while the work goes on. Other tools may have to finish first. If Claude ends or loses the message, Concordia sends it as the next turn.

When a turn stops at a usage limit, the chat shows which limit it was and when it resets, and [goes on by itself after the reset](./accounts.md#wait-for-the-reset).

To see Claude's task list in the chat, add the variable `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` under **Environment → Variables** in the settings of the account.

The permission mode **Auto** is Claude Code's own auto mode. It is not available when `disableAutoMode` is set in Claude's settings, whether by you, the project or your organization. See [Permission modes](./permission-modes.md).

## Skills and MCP sign-in

Type `$` to choose a skill. Claude finds skills in the `skills` folder of the account, in `.claude/skills` of the project, and in enabled plugins, such as `plugin:review`. If two have the same name, the one of the account is used. Skills that are marked with `disable-model-invocation` work only one per message.

An MCP server gives an agent more tools. If one needs a sign-in, open **Settings → Accounts & limits → Tools** and choose **Sign in** next to it. Approve it in your browser, paste the address of the last page into Concordia and choose **Finish sign-in**. Connectors that you added on claude.ai sign in there instead.

## Claude in Chrome

With the extension [Claude in Chrome](https://code.claude.com/docs/en/chrome), Claude can use your own browser with your signed-in sites. If the extension is installed in Chrome, Edge, Brave or another common Chromium browser on the machine that runs Claude, new sessions start with it turned on. Ask Claude to use your browser when a task needs it. For ordinary previews, Claude still uses the [built-in browser](./browser.md).

The extension has to be on and signed in to the same Claude account, and that account needs a plan from Anthropic. It does not work with API keys, `setup-token`, Bedrock, Vertex, WSL, or an organization that blocks it. The first connection can ask you to restart the browser. Your permission mode and rules decide when Claude asks before it acts on a site.

Concordia checks only whether the extension is there. Claude Code chooses the browser it connects to. If Concordia does not find your browser profile, add `--chrome` to **Launch arguments**.

To turn it off, do one of these:

- Add `--no-chrome` to **Launch arguments**.
- Set `CLAUDE_CODE_ENABLE_CFC=0` under **Environment → Variables**, or in your own or your organization's Claude settings.
- Turn off **Enabled by default** in the `/chrome` menu of Claude Code.

If you turn off **Settings → Extras → Browser → Agent browser access**, Concordia no longer turns it on by itself, but what you set in Claude still applies. The settings of a project cannot turn it on.

## OpenRouter and local routers

To use Claude Code with OpenRouter, make a separate Claude account with a folder of its own, for example `~/.claude_openrouter`. If that folder has an Anthropic sign-in, run `/logout` first. Then add these under **Environment → Variables**:

| Variable               | Value                                        |
| ---------------------- | -------------------------------------------- |
| `ANTHROPIC_BASE_URL`   | `https://openrouter.ai/api`                  |
| `ANTHROPIC_AUTH_TOKEN` | Your OpenRouter API key, marked as sensitive |
| `ANTHROPIC_API_KEY`    | Empty, but present                           |

Choose **Add custom model** for models that the list does not show. The [guide of OpenRouter](https://openrouter.ai/docs/cookbook/coding-agents/claude-code-integration) has more details. For a router on your own computer, see [Claude Code Router](https://github.com/musistudio/claude-code-router).

## Answers after a break

Concordia closes Claude Code when a chat has been idle for two minutes, or for 45 seconds if you do not have the chat open. It stays open while a background task, a question or a planned wake-up is waiting. It starts again as soon as you type in the chat, so it is usually ready when you send. At that point nothing has gone to the model and nothing counts toward your limits. If you send nothing, it closes again.

At most three chats start early like this at the same time, and none does while the computer is short of memory. Codex starts early in the same way. If you have a `SessionStart` hook, it runs at this start, so it can run for a message you never send.

## Rules

This needs [a rules program of your own](./accounts.md#rules-from-a-program-of-your-own), which installs hooks. A hook is a command that Claude Code runs at certain moments, for example to block something. Choose **Turn on rules** after the sign-in or on the account's card to put the program's hooks into this account.

Claude Code does not ask you to trust hooks. It runs those in its settings right away, also after they changed. **Show hooks** on the card lists what runs. If `disableAllHooks` is on, the card says **Rules installed, but not running**.
