# Secrets

This page explains how to give an agent a password or key without writing it into the chat, and how to let Concordia read your keys from 1Password.

## When an agent asks for a secret

An agent that needs a key can ask for it with a private card in the chat. Enter the value and choose **Save securely**, or choose **Decline**. If you connected 1Password and the card allows it, you can also choose an entry from there. The value never appears in the conversation.

If the key is for one of Concordia's own tools, only the tool gets it, not the agent. If it is for a command, Concordia writes it into a private temporary file. The card says so. The commands of the agent can read this file for about 24 hours.

## When you paste API keys

In the web and desktop app, Concordia notices when you paste a key into a message. It shows the key as a chip instead of text, so you can decide before anything is sent.

- **Secure key**, or **Secure all** for several, saves each key in a private file on the server. The agent can read the file for about 24 hours. Your message then contains only the names and where the files are.
- **Paste as is** asks you once more and then puts the full key into your message.

Click a chip to check the value, change the name or remove it. If two keys have the same name, rename one or choose **Replace existing**.

Paste one key in each line, alone or as `NAME=value`. Concordia knows the usual forms, such as those of OpenRouter, Anthropic, OpenAI and GitHub. It can miss others, and keys in the middle of a sentence. It leaves out names such as `VITE_*`, because their values are public anyway. Everything it does not recognize stays in the message as text, so read the message before you send it. To paste without this check, press `Ctrl+Shift+V`, or `Cmd+Shift+V` on a Mac.

Some special cases:

- When an agent asks for a secret and its field is empty, a single pasted key goes into that field. You still decide whether to save it.
- When a question needs a certain number of answers, pasted keys stay in your message. Look at them after you answered.
- To continue on another machine, remove the keys from the message and secure them again there.
- A server with an older version pastes everything as text.

## Connect 1Password

With 1Password, your keys stay in its vault, and Concordia reads them only when it needs them.

> **Settings → Accounts & limits → Secrets** is a preview and is not in every version of the app. The card in the chat works everywhere.

1. Install the [1Password CLI](https://developer.1password.com/docs/cli/) (`op`) on the computer that runs the Concordia server, and sign in.
2. Open **Settings → Accounts & limits → Secrets → Add provider**. Each environment has its own list.
3. Enter a name and your 1Password account. You can use its short name, its sign-in address without `https://`, or its ID from `op account list`.

If nobody sits at that computer, 1Password cannot ask for approval there. Use a [service account](./secrets-1password-service-account.md) or [1Password Connect](./secrets-1password-connect.md) instead.

## Use secret references

A reference is the address of an entry in 1Password, such as `op://vault/item/field`. You can use one in the settings wherever Concordia asks for a key: in the variables of a provider, tokens for GitHub and other hosts, keys for usage limits, and tokens of device hosts. Beside the field, choose your 1Password provider instead of **Value** and paste the reference. The check button tests it at once.

Concordia reads the value when it is needed, for example when an agent starts. If 1Password is locked, unlock it on that computer and click **Refresh** in **Settings → Accounts & limits**.

If you remove the provider under **Secrets**, Concordia clears the fields that use it. Nothing changes in 1Password.
