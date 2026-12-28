# Secrets

Give an agent a password or key without writing it into the chat.

- **An agent asks**: It shows a private card. Enter the value and choose **Save securely**, or **Decline**.
- **You paste a key into a message**: Concordia turns it into a label. Choose **Secure key**, and the agent gets a file instead of the text. **Paste as is** sends the key itself.

A key for one of Concordia's own tools goes only to that tool. Otherwise the agent can read the key from a private file for about 24 hours.

Concordia knows the usual forms of keys and `NAME=value` lines, but not all. Read your message before you send it. `Ctrl+Shift+V` pastes without the check.

## Use 1Password

Concordia can read keys from 1Password when it needs them.

1. Install the [1Password CLI](https://developer.1password.com/docs/cli/) (`op`) on the computer with the server and sign in.
2. Choose **Settings → Accounts & limits → Secrets → Add provider** and enter your account, as `op account list` shows it. This page is a preview and not in every version.
3. Beside a field for a key in Settings, choose the provider instead of **Value** and enter a reference such as `op://vault/item/field`. The check button tests it.

If 1Password is locked, unlock it and click **Refresh** in **Settings → Accounts & limits**.

### Without somebody at the computer

On a server, 1Password cannot ask for approval. Use one of these in the [environment of the server](./background-service.md#configure-the-service-environment), and never both:

| Way                                   | Set up in 1Password                                           | Variables                                |
| ------------------------------------- | ------------------------------------------------------------- | ---------------------------------------- |
| Service account, the simpler one      | **Developer → Service Accounts**, with read access to a vault | `OP_SERVICE_ACCOUNT_TOKEN`               |
| 1Password Connect, on your own server | A Connect server and its token                                | `OP_CONNECT_HOST` and `OP_CONNECT_TOKEN` |

Then restart the server and add the provider as above, with any sign-in address, such as `my.1password.com`. To test it on that computer, run:

```bash
op read --no-newline "op://Automation/provider-token/credential" >/dev/null && echo "Secret read"
```

Agents inherit these variables and can read every vault that the token opens, so give it only the vaults they may see. If a title has special characters, use the ID of the item.
