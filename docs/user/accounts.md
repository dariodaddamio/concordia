# Accounts and switching

Use several accounts of the same provider, and choose what a chat does when one reaches its usage limit.

## Add an account

1. Open **Settings → Accounts & limits** and choose Claude or Codex.
2. Choose **Add account** and sign in on the provider's page. If the page picks the wrong account, sign out there first.
3. Check the email that Concordia shows, confirm it and give the account a name.

For other providers, and for a Claude or Codex folder in an unusual place, choose **Add provider**, the **+** beside **Providers**.

A new account ignores API keys in the variables of the computer. Add those it needs on its card under **Environment → Variables**.

To change the account of a chat, pick a model of the other account in the model picker. Your next message starts there with a [map of the chat](./portable-handoffs.md). Codex accounts that [share their sessions](./providers-codex.md#share-sessions-between-accounts) go on without one.

## Go on at a usage limit

Choose in **Settings → Accounts & limits → At a usage limit**:

| Choice                            | What a chat does                                                                             |
| --------------------------------- | -------------------------------------------------------------------------------------------- |
| **Continue with my next account** | Goes on with the next account in your order. This is the default once you have two accounts. |
| **Only with another provider**    | Claude goes on with Codex and Codex with Claude, never with a second account of the same one |
| **Wait for the reset**            | Waits and goes on after the reset                                                            |

- **Order**: Drag the accounts, or take one out with its X. Without changes, accounts of the same provider come first.
- **Cost**: Concordia switches by itself only to an account with a plan and without extra usage or credits. Others are marked **Can cost extra** and wait for your click.
- **Model**: With the other provider, the chat gets a model of the same strength. Choose others under **Stand-in models**.
- **Permissions**: The chat keeps its permission mode. If the new account does not have it, the chat runs in **Supervised**.

A row in the chat names both accounts, the model and the time of the reset. There you can choose **Go back when … is free again** or **Stay on this account**. To go back every time, turn on **Go back to the first account after its reset**. A chat does not go back to an account that can cost extra or has used 90% of a limit.

![A chat in which one account reached its limit and the next one went on](./images/at-a-usage-limit.webp)

| Account                                                               | At its limit                      | Takes over by itself |
| --------------------------------------------------------------------- | --------------------------------- | -------------------- |
| Claude, Codex                                                         | Its chats do what you chose above | Yes                  |
| Codex through a ChatGPT connection                                    | Its chats do what you chose above | No                   |
| OpenCode, Grok Build, Antigravity, Muse Code, Mistral Vibe, Kimi Code | Its chats wait                    | No                   |
| Kiro, Pi, fx, other ACP agents                                        | The turn ends with an error       | No                   |

### What the terms say

The wording of OpenAI and Anthropic, and how we read it, is in [Is the automatic handoff allowed?](https://concordia.dariodaddamio.com/automatic-handoff/).

## Wait for the reset

A waiting chat says when it goes on. Choose **Continue now**, **Do not continue then** or **Another account** in the chat or behind the [bell](./needs-attention.md). It stays stopped if you stop it, archive it or write something else.

If the computer is off at the reset, the chat goes on when Concordia runs again. If the provider names no time, Concordia tries again up to six times, with longer and longer waits.

To decide each time yourself, turn off **Settings → Accounts & limits → Limits in detail → Resume after usage limits**.

## Choose what an account is for

Set **Role** on the card of the account.

|                             | **No role**              | **Lead**                              | **Worker**                          |
| --------------------------- | ------------------------ | ------------------------------------- | ----------------------------------- |
| You can start chats with it | Yes                      | Yes                                   | No                                  |
| Its chats can hand on work  | Yes, to the same account | Yes, to a Worker of the same provider | No                                  |
| Who takes over at a limit   | Accounts without a role  | Another Lead of the same provider     | Another Worker of the same provider |

If no Worker can run the model, the work stays on the Lead account.

## Use the accounts that are already there

**Settings → Accounts & limits → Found on this computer** lists the Claude and Codex accounts in your home folder, also those of other tools.

| Button                     | What it does                                                                        |
| -------------------------- | ----------------------------------------------------------------------------------- |
| **Use**                    | Uses the account where it is, without a new sign-in                                 |
| **Check who is signed in** | Asks Claude or Codex for the email. This can write files into the account's folder. |
| **Stop using**             | Takes the account out of Concordia and keeps its folder                             |
| **Move into Concordia**    | You sign in again, into a new folder. The old chats stay in the old one.            |
| **Remove**                 | Moves the folder with its sign-in, settings and chats to the recycle bin            |

**Remove** is not offered for `~/.claude`, `~/.codex`, folders you named yourself, and folders that another account or `CLAUDE_CONFIG_DIR` or `CODEX_HOME` uses.

Cursor, Grok and Antigravity are listed once you have used them on this computer. Choose **Sign in**, because their sign-in cannot be shared.

## Rules from a program of your own

If a program of yours installs hooks, set `CONCORDIA_RULES_PROGRAM` to its command before Concordia starts, then choose **Turn on rules** on the account's card. The program needs the commands that [`RulesProgramCli.ts`](../../apps/server/src/provider/rules/RulesProgramCli.ts) calls. Codex runs a hook only after you choose **Trust these hooks**.
