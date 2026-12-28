# Codex

This page shows how to use Codex in Concordia: how to sign in, add more accounts, and use the options that only Codex has. Concordia runs OpenAI's Codex command line tool, the Codex CLI, on the computer the chat runs on. It uses the tool's own sign-in.

## Set up Codex

Click **Set up** next to Codex on the Welcome page. Or open **Settings → Accounts & limits**, then **Add provider → Codex → Sign in to Codex**. If the Codex CLI is missing, Concordia installs it. Then you sign in:

- **On the same computer**, OpenAI's sign-in page opens in your browser. Sign in with your ChatGPT account.
- **On another device**, Concordia shows a link and a code. Open the link, enter the code and sign in. Before the first time, turn on device code sign-in in the security settings of ChatGPT.
- **With an API key**, choose **API key** as the sign-in method and paste the key.

You can also run `codex login` yourself on that computer. To use a Codex program or a `CODEX_HOME` folder of your own, choose **Configure manually** when you add the provider.

If a slow computer reports that the check of Codex timed out, set `CONCORDIA_CODEX_PROBE_TIMEOUT_MS=60000` in the [environment of the server](./background-service.md#configure-the-service-environment) and restart it.

## Use multiple accounts

Open Codex in **Settings → Accounts & limits** and choose **Add account**. The new account gets a folder and a sign-in of its own, and your other accounts stay signed in. To go on with it in a chat, choose one of its models in the model picker. It then starts with a [map of the chat](./portable-handoffs.md).

The new account ignores OpenAI sign-ins, API keys and addresses that are set in the environment of the computer. If it needs one, add it on its card under **Environment → Variables**.

These pages describe what is the same for Claude and Codex:

- [Go on with another account at a limit](./providers-claude.md#go-on-with-another-account-at-a-limit)
- [Tidy up accounts](./providers-claude.md#tidy-up-accounts) that are already on the computer

### Share sessions between accounts

Two accounts can also use the same Codex sessions, for example one for work and one for yourself. A chat can then change between them without a map. For this, both use the same main folder, and the second account keeps only its sign-in in another folder, the shadow home.

1. Sign in with the second account in a new, empty folder. Do not copy your Codex folder into it.

   ```bash
   mkdir -p ~/.codex_personal
   CODEX_HOME=~/.codex_personal codex login
   ```

2. Add both accounts with **Configure manually** and enter these folders:

   | Account        | CODEX_HOME path | Shadow home path    |
   | -------------- | --------------- | ------------------- |
   | Codex Work     | `~/.codex`      | _(leave empty)_     |
   | Codex Personal | `~/.codex`      | `~/.codex_personal` |

3. To change the account of a chat, choose a model of the other one in the model picker.

The second account has to keep its sign-in in a file, `auth.json`, and not in the system's keyring. OpenAI explains this in its [guide to credential storage](https://learn.chatgpt.com/docs/auth#credential-storage). If the accounts should not share sessions, give each a **CODEX_HOME path** of its own and no shadow home.

## Features and options

### Models and tools

- **Persistent**, under **Reasoning** in the model picker, lets Codex work longer on a task. It can use up your limits faster. Choose another level to turn it off. You see it only with models and accounts that offer it.
- **Cyber Access** appears for models that belong to such a program and has the values `Standard` and `Daybreak`. It starts with `Daybreak` if your `config.toml` contains `daybreak = true`.
- Codex can make pictures if its version, the model and your account allow it. If this is turned off in the settings of Codex, add `-c features.image_generation=true` to **Launch arguments** of the account. New sessions then have it.

### While Codex works

- Codex can ask a question and go on working. Your answer goes into the running turn, or starts a new one if the turn has ended. You can also dismiss the question, and nothing is sent.
- When Codex wants to use an app outside Concordia, it asks in the chat. Depending on the tool, you can allow it once, for the session or permanently.
- When a turn stops at a usage limit, the chat shows which limit it was and when it resets. With a workspace plan, it also says whether credits or a spending limit have to be changed.
- `/compact` summarizes the conversation. Codex also does this by itself, which cannot be turned off. While [Fresh session when the context is full](./portable-handoffs.md#what-still-compacts-a-chat) is on, Concordia lets it happen only at about 90% of the context, whatever your `config.toml` says.
- `/feedback` with a text, in a chat that Codex has already worked in, uploads the conversation and the logs of Codex to OpenAI. `/feedback` alone opens [Send feedback](./feedback.md) about Concordia.

### Sign in to an MCP server

An MCP server gives an agent more tools. If one needs a sign-in, open **Settings → Accounts & limits → Tools** and choose **Sign in** next to it. Approve it in your browser, paste the address of the last page into Concordia and choose **Finish sign-in**. Your device needs the permission to manage providers.

## OpenAI Chrome extension

Codex can use your own Chrome with your signed-in sites through [OpenAI's Chrome extension](https://learn.chatgpt.com/docs/chrome-extension). The chat needs a connection to that browser. To let it open a page that runs on another computer, forward the port of the page or use an address that your browser can reach. Concordia's [built-in browser](./browser.md) has a separate session and does not use the extension.

## Connect a ChatGPT account

Instead of the Codex CLI's sign-in, Concordia can use a connection to your ChatGPT account and a copy of Codex that it manages itself. Choose **Settings → Accounts & limits → Add provider → Codex → Connect a ChatGPT account instead**. Connections you made earlier keep working.

For most people the normal sign-in is better, because this connection has limits:

- Concordia cannot show its 5-hour and weekly limits. **Manage usage** opens the usage and credits in ChatGPT.
- The speeds Fast and Ultrafast are not available.

If the sign-in does not come back to Concordia by itself, paste the whole `localhost` address from your browser into the sign-in panel. **Use existing CLI** in the settings of the connection changes it to the Codex CLI. If you disconnect, running chats stop, and their history stays.

## Rules

This needs [a rules program of your own](./accounts.md#rules-from-a-program-of-your-own), which installs hooks. A hook is a command that Codex runs at certain moments, for example to block something. After you sign in, Concordia offers to turn on the rules for the new account. You can also do it later from the account's card.

1. Choose **Turn on rules**. The program writes its hooks into the folder of this account and no other.
2. Read the hooks. Codex skips a hook until you trust it, so each one shows when it runs, its exact command and its file.
3. Choose **Trust these hooks**. Concordia then asks Codex again and shows **Rules are on** only if Codex confirms it.

When an update of the program changes its hooks, Codex skips the changed ones. The card then shows **Rules changed, review again**, and the chats of the account show a line above the message field. **Review all** goes through every account that is waiting. Hooks that come from somewhere else are listed apart, and each has a button of its own.

A hook with the note **Runs in the background** cannot block anything, and the program should not write such hooks. Choose **Turn on rules** again to restore its own. A hook that calls an MCP tool can only be trusted with `/hooks` in a terminal, because Codex does not show what the hook sends to the tool. Unusual characters in a command, such as invisible ones, appear as codes like `\u{200b}`.

If the card says **Rules could not be checked**, update Codex. Versions before 0.156 may not be able to list their hooks.
