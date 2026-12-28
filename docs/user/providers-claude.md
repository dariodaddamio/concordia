# Claude

Concordia runs the Claude Code on your computer, with its own sign-in, skills and plugins.

## Set up Claude Code

1. Click **Set up** next to Claude Code on the Welcome page, or open Claude in **Settings → Accounts & limits**. Concordia installs Claude Code if it is missing.
2. Choose **Claude subscription**, or **Anthropic Console** to pay for each use.
3. Sign in on claude.ai. On another device, paste the code it shows into Concordia.

More accounts, and what happens at a limit: [Accounts and switching](./accounts.md).

## Good to know

| Topic                    | What applies                                                                                                                                           |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Your own folder          | Choose **Add provider → Claude** and enter it in **CLAUDE_CONFIG_DIR path**. Accounts with the same folder share a sign-in and their sessions.         |
| API keys and addresses   | Add them on the account's card under **Environment → Variables**                                                                                       |
| Skills                   | From the account's `skills` folder, the project's `.claude/skills` and plugins. Only one skill per message works if it has `disable-model-invocation`. |
| Sign-in to an MCP server | **Settings → Accounts & limits → Tools → Sign in**. Connectors from claude.ai sign in there.                                                           |
| A message during a turn  | Claude reads it after the current step. A command that runs longer than 3 seconds goes to the background for it.                                       |
| Idle chats               | Claude Code closes after 2 minutes and starts again when you type. A `SessionStart` hook runs then, even if you send nothing.                          |

## Claude in Chrome

With the extension [Claude in Chrome](https://code.claude.com/docs/en/chrome), Claude can use your own browser with your signed-in sites. New sessions turn it on when they find it in Chrome, Edge, Brave or a similar browser. It needs the same Claude account with a plan, and does not work with API keys, Bedrock, Vertex or WSL.

If Concordia does not find it, add `--chrome` to **Launch arguments**. To turn it off, add `--no-chrome`.

## Let Claude compact

Normally, a full chat goes on in a [fresh session with a map](./portable-handoffs.md). If you turn off **Fresh session when the context is full** in **Settings → Accounts & limits**, Claude summarizes the chat instead, and these settings apply:

| Setting                                       | What it does                                                                                                                                                    |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Auto-compact after**, on the account's card | Compacts at 100,000 to 1,000,000 tokens                                                                                                                         |
| **Background compaction**                     | Prepares the summary while you work. It counts toward your usage, even if it is never used.                                                                     |
| **Idle chats**                                | For chats over 200,000 tokens: **When you return** (default) compacts with your next message, **Before the cache expires (beta)** earlier, **Never** not at all |

## OpenRouter and local routers

Make a Claude account with its own folder, such as `~/.claude_openrouter`, and add these variables:

| Variable               | Value                                        |
| ---------------------- | -------------------------------------------- |
| `ANTHROPIC_BASE_URL`   | `https://openrouter.ai/api`                  |
| `ANTHROPIC_AUTH_TOKEN` | Your OpenRouter API key, marked as sensitive |
| `ANTHROPIC_API_KEY`    | Empty, but present                           |

If the folder has an Anthropic sign-in, run `/logout` first. **Add custom model** adds models that the list does not show. See also [OpenRouter's guide](https://openrouter.ai/docs/cookbook/coding-agents/claude-code-integration), and [Claude Code Router](https://github.com/musistudio/claude-code-router) for a router on your computer.
