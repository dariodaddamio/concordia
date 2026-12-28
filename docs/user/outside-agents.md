# Outside agents

Let an agent outside Concordia, such as Claude Code in your terminal or ChatGPT, read and start chats here. Or use a [script](#host-scripts-concordia-thread).

## Connect an agent

1. Copy **MCP URL** in **Settings → Phone & computers**. On a server without a window, run `concordia mcp url`. The address has to start with `https://` or be `localhost`.
2. Add it to the agent:

   | Agent           | How                                                                                                              |
   | --------------- | ---------------------------------------------------------------------------------------------------------------- |
   | Claude Code     | `claude mcp add --transport http concordia https://<environment-address>/mcp`, then `claude mcp login concordia` |
   | Codex           | `codex mcp add concordia --url https://<environment-address>/mcp`, then `codex mcp login concordia`              |
   | ChatGPT, others | Add a remote MCP server with this address and **OAuth**, without a client ID                                     |

   Without a browser on that computer, add `--no-browser` to the login.

3. Choose on the page that opens what the agent may do: **Read only**, or start and stop chats up to a [permission mode](./permission-modes.md). Changing workflow runs needs Full access.

The sign-in lasts 30 days. Revoke it in **Settings → Phone & computers**.

## What it can use

`thread_launch` starts a chat, and `thread_wait` and `thread_read` follow it. Give `projectId` or `threadId` every time. If an answer to `thread_launch` gets lost, call `thread_list` with the same `clientRequestId` before you try again.

Tools that need a chat of their own, such as `delegate_task`, `show_beside_chat` and `preview_*`, work only for agents inside Concordia.

A bot can subscribe to events with MCP Events (`io.modelcontextprotocol/events`), also over HTTPS webhooks.

## Host scripts (`concordia thread`)

On the computer with the server, you need no sign-in:

```sh
id=$(concordia thread start . "Find why the tests are slow")
concordia thread send "$id" "Now fix it" --wait
concordia thread show "$id"
concordia thread configure "$id" --provider codex --model gpt-5.5
concordia thread list
```

| Option                                             | What it does                                                                   |
| -------------------------------------------------- | ------------------------------------------------------------------------------ |
| `--worktree <base-branch>`                         | Works in a new worktree                                                        |
| `--title`, `--generate-title`                      | Names the chat                                                                 |
| `--provider <id> --model <slug> --option id=value` | Chooses the model, for example with `effort=high`                              |
| `--wait`                                           | Prints the reply. Ends with `1` after a failure and `2` if the agent asks you. |
| `--json`                                           | Prints data for programs                                                       |
| `-` instead of the message                         | Reads it from standard input                                                   |

If a chat has asked a question (`needs input` in the list), `send` answers it.
