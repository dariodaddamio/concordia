# Accounts and switching

You can use several accounts of the same provider next to each other. Each chat runs on one of them.

![The accounts in Settings, Accounts & limits](./images/accounts.webp)

## Add an account

1. Open **Settings → Accounts & limits** and choose Claude or Codex.
2. Choose **Add account**.
3. Sign in on the provider's own page.
4. Check the email that Concordia shows and confirm that it is the right account.

Each account gets its own folder. The provider's command line tool keeps its sign-in there. Concordia never asks for your password.

The account is named after its email, but only a part of the email is shown, because agents can read account names. You can change the name.

**Add account** exists for Claude and Codex. For the other providers, choose **+** next to **Providers** and set up a second instance.

Details: [Claude](./providers-claude.md#add-another-account), [Codex](./providers-codex.md).

## Choose what an account is for

An account can have a role. You choose it when you add the account, or later on its card in **Settings → Accounts & limits → Role**.

|                                              | No role                                | Lead                                      | Worker                                      |
| -------------------------------------------- | -------------------------------------- | ----------------------------------------- | ------------------------------------------- |
| You can pick it for a new chat               | Yes                                    | Yes                                       | No                                          |
| Its chats can hand work to other agents      | Yes                                    | Yes                                       | No                                          |
| Work it hands on goes to, unless you say who | The same account                       | A Worker account of the same provider     | –                                           |
| Who takes over at a usage limit              | Accounts without a role, in your order | Another Lead account of the same provider | Another Worker account of the same provider |

- An account without a role works as it did before there were roles.
- If no Worker account can run the model, the work stays on the Lead account.
- A Worker's chat can still answer the chat that gave it work, and schedule messages to itself.
- You can still move a chat that has started to any account by hand, and choose a Worker account for a scheduled task.
- If every account is a Worker, you cannot start a new chat in the app.

A role is a rule for Concordia's own tools, not a lock. It does not stop an agent from using its provider's built-in subagents, which run on the same account, or from starting programs in a terminal, including the `concordia` command.

## Use the accounts that are already there

**Found on this computer** in the same settings, and the [Welcome page](./welcome-page.md#more-accounts-on-this-computer), list the Claude and Codex accounts on this computer, also those of other tools. In the settings you can use, move or remove them. See [Tidy up accounts](./providers-claude.md#tidy-up-accounts).

Concordia looks in these places, by name, and opens no sign-in file:

- `~/.claude` and `~/.codex`, and folders beside them such as `~/.codex-2` or `~/.claude-work`. A folder with a name of its own counts only when Claude or Codex has worked in it.
- `~/.config/claude` and `~/.config/codex`, also with such an ending.
- Folders in your home folder without a dot, such as `~/claude-work`, when Claude or Codex is signed in there.
- The folders in `CLAUDE_CONFIG_DIR` and `CODEX_HOME`, also when only the profile of your shell sets them. These take a few seconds longer to appear.
- The folders that Concordia made, now or in an older version.

An account gets the name of its folder, so `~/.claude-work` becomes **Work**. A numbered folder has no name of its own: `~/.codex-3` gets a part of its email, or **Codex 3** when nobody is signed in there.

**Cursor, Grok and Antigravity** show up when you have used them on this computer. They keep their sign-in for themselves. Choose **Sign in** and sign in once more: with an account of Cursor or Grok for [Grok Build](./providers-grok.md), with your Google account for [Antigravity](./providers-antigravity.md).

**An account is missing?** Choose **Add account** to sign in again. To keep working in a folder that is somewhere else, choose **+** next to **Providers**, pick Claude or Codex, and enter the folder.

## Rules from a program of your own

If a program on your computer installs hooks that hold your rules, the card of a Claude or Codex account can turn them on for that account and show which hooks run. Concordia comes with no such program and no rules. Without one, the card shows nothing about them.

To use it, set the environment variable `CONCORDIA_RULES_PROGRAM` to the program's command before Concordia starts. The program needs the commands `version`, `home install` and `home status` with `--json` output, as [`RulesProgramCli.ts`](../../apps/server/src/provider/rules/RulesProgramCli.ts) calls them. See [Claude](./providers-claude.md#rules) and [Codex](./providers-codex.md#rules).

## Change the account of a chat

Open the model picker and choose a model of the other account. Your next message starts there. The new account gets a [map of the chat](./portable-handoffs.md), because it cannot open the session of the first one.

## Go on at a usage limit

When an account reaches its limit, its chats go on with the next account: first one of the same provider, then one of the other provider with an equally strong model. A row in the chat says which account stopped, which one goes on and on which model, and when the first one resets. The chat waits only when every account is used up.

![The order of the accounts at a usage limit](./images/at-a-usage-limit.webp)

- **You choose what happens**, at the first start, when you add a second account, or in **Settings → Accounts & limits → At a usage limit**:
  - **Continue with my next account** is what this page describes. It also applies while you have not chosen, as soon as you have two accounts. Then the list behind the [bell](./needs-attention.md) offers the question.
  - **Only with another provider** lets Claude continue with Codex, and Codex with Claude, never with a second account at the same company. An account with a [role](#choose-what-an-account-is-for) goes on only inside its provider, so its chats wait.
  - **Wait for the reset** keeps every chat on its account.
- With each choice you can still move a chat to any account by hand. An older version of Concordia does not know the second choice and waits instead.
- New accounts join the order by themselves.
- **It costs no more than your plans.** A chat goes by itself only to an account that is signed in with a plan and has no extra usage or credits turned on. An API key, or an account that does not say how it is paid, is used only when you choose it, even if it is in your order. The settings mark such an account with **Can cost extra**.
- **To go back**, choose **Go back when … is free again** in the row. Your next message after the reset then starts on the first account, unless that account can cost extra or is nearly used up again.
- Concordia reacts only to a limit that the provider itself reports. It does not guess from words in a reply.
- If no account is left, or you have only one, the chat waits and [goes on by itself](#wait-for-the-reset).
- A chat on an account with a [role](#choose-what-an-account-is-for) goes on by itself only with its own account or one of the same role and provider. If none is free, it says so and waits. Choose **Another account** to let an account of another role go on; the menu shows each account's role. The chat then stays on it.
- A [task that an agent delegates](./subagents.md#when-the-account-of-a-task-is-used-up) to an account that is already used up follows the same rules.
- To choose for yourself, open **Another account** in a chat that waits. It lists your free accounts of every provider, with the model the chat would go on with.
- To keep an account out, remove it from the order with its X.
- To keep one chat where it is, choose **Stay on this account** in the row, or click the chat's title and choose **At a usage limit → Stay on this account**.

### What the terms say

This is what we found on 27 December 2026. It is not legal advice, and the providers can change their terms.

- **What Concordia does**: It starts the provider's official command line tool with the folder of another account that you signed in to yourself, and gives it a map of the chat. It does not copy or share a sign-in.
- **No rule names it.** We looked at the [consumer terms of Anthropic](https://www.anthropic.com/legal/consumer-terms) and the [terms of use of OpenAI](https://openai.com/policies/row-terms-of-use/). We found no rule about how many accounts a person may have, or about going on with a second one at a limit.
- **OpenAI forbids getting around its rate limits and restrictions.** Its terms do not say whether a second account of your own does that. OpenAI could see it that way.
- **Anthropic does not mention this case.** Its terms forbid bypassing its protective measures, and it says that the limits of its plans assume [ordinary, individual use](https://code.claude.com/docs/en/legal-and-compliance). Anthropic could apply that to this.
- **What can happen**: Both providers can suspend or end an account. The use of your accounts is your own risk.

Two accounts with different providers do not raise this question in the same way, because each provider sees only its own account. If you want to be sure, choose **Only with another provider** or **Wait for the reset**, or ask the provider.

### What each provider can do

| Provider                           | Can go on for another                                                     | Is noticed when at its limit                                  |
| ---------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Claude                             | By itself on a plan without extra usage, otherwise when you choose it     | Yes, its chats go on with another account                     |
| Codex                              | By itself on a ChatGPT plan without credits, otherwise when you choose it | Yes, its chats go on with another account                     |
| Codex through a ChatGPT connection | When you choose it, because Concordia cannot see its credits              | Yes, its chats go on with another account                     |
| OpenCode                           | When you choose it                                                        | Yes, its chats wait                                           |
| Grok Build                         | When you choose it                                                        | Yes, its chats wait                                           |
| Antigravity                        | When you choose it                                                        | Yes, its chats wait                                           |
| Muse Code                          | When you choose it                                                        | Yes, its chats wait                                           |
| Kiro, Pi, fx                       | When you choose it                                                        | No, the turn ends with the provider's error                   |
| ACP agents                         | When you choose it                                                        | Only Mistral Vibe and Kimi Code, their chats wait. Others: no |

Concordia does not know how the other providers are paid or how strong their models are, so it never picks one for you. A chat of theirs that waits offers your Claude and Codex accounts under **Another account**.

Stand-in models, waiting and going back to the first account are described in [Go on with another account at a limit](./providers-claude.md#go-on-with-another-account-at-a-limit).

## Wait for the reset

A turn that a limit cut off goes on by itself after the reset. This works for every provider. The chat says when, also when that is days away, and nothing runs until then.

- Choose **Continue now**, **Do not continue then** or **Another account** in the chat, or in the list behind the [bell](./needs-attention.md).
- It does not go on if you stop the chat, write something else, or archive it.
- Chats that wait for the same reset start one after the other.
- If the provider names no reset, or the limit is still there afterwards, Concordia tries again and waits longer each time. After six tries the chat says so and waits for you.
- If the computer slept or Concordia was closed at the reset, the chat goes on when Concordia runs again.
- To decide each time yourself, turn off **Settings → Accounts & limits → Limits in detail → Resume after usage limits**. Chats that already wait then stay where they are, except those you told to continue.

## What happens with your sign-ins

- Every chat runs the provider's official command line tool, with that account's own folder.
- Concordia does not copy a sign-in from one account to another.
- To show usage limits, Concordia can read the sign-in of some providers and ask that provider with it. This needs your permission first. See [what leaves the computer](./behind-the-scenes.md#what-leaves-the-computer).
