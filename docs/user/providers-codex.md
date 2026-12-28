# Codex

Concordia runs OpenAI's Codex CLI on your computer, with its own sign-in.

## Set up Codex

1. Click **Set up** next to Codex on the Welcome page, or choose **Add provider → Codex** in **Settings → Accounts & limits**. Concordia installs the CLI if it is missing.
2. Sign in with your ChatGPT account in the browser, or choose **API key**.

On another device, Concordia shows a link and a code. Turn on device code sign-in in ChatGPT's security settings first.

More accounts, and what happens at a limit: [Accounts and switching](./accounts.md).

## Good to know

| Topic                    | What applies                                                                                                             |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| **Persistent**           | A choice under **Reasoning** for longer work, with some models and accounts. It uses up limits faster.                   |
| **Cyber Access**         | Appears for models of that program. It starts with a Daybreak program if `config.toml` contains `daybreak = true`.       |
| Pictures                 | If Codex can't make them, add `-c features.image_generation=true` to **Launch arguments**                                |
| Compacting               | Codex does it by itself at about 90% of the context. This cannot be turned off.                                          |
| `/feedback` with a text  | Sends the chat and Codex's logs to OpenAI                                                                                |
| Sign-in to an MCP server | **Settings → Accounts & limits → Tools → Sign in**                                                                       |
| Your own Chrome          | Use [OpenAI's Chrome extension](https://learn.chatgpt.com/docs/chrome-extension)                                         |
| The check times out      | Set `CONCORDIA_CODEX_PROBE_TIMEOUT_MS=60000` for the [server](./background-service.md#configure-the-service-environment) |

## Share sessions between accounts

Two accounts can use the same Codex sessions, so a chat changes between them without a map.

1. Sign in with the second account in a new folder:

   ```bash
   mkdir -p ~/.codex_personal
   CODEX_HOME=~/.codex_personal codex login
   ```

2. Add both accounts with **Configure manually**:

   | Account        | CODEX_HOME path | Shadow home path    |
   | -------------- | --------------- | ------------------- |
   | Codex Work     | `~/.codex`      | _(leave empty)_     |
   | Codex Personal | `~/.codex`      | `~/.codex_personal` |

The second account has to keep its sign-in [in a file](https://learn.chatgpt.com/docs/auth#credential-storage), not in the keyring.

## Connect a ChatGPT account

**Add provider → Codex → Connect a ChatGPT account instead** uses a Codex that Concordia manages. The normal sign-in is better for most people: this one shows no 5-hour and weekly limits and has no Fast or Ultrafast speed. **Use existing CLI** changes it to the normal one.

If the sign-in does not come back by itself, paste the `localhost` address from your browser into Concordia.
