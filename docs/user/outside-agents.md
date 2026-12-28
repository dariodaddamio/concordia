# Outside agents

Connect external agents (Claude Code or Codex in your terminal, ChatGPT, or any OAuth-capable MCP client) to your Concordia environment over MCP to read projects/chats, launch and message chats, and monitor events.

## Quick setup

Copy this environment's MCP endpoint (`https://<environment-address>/mcp`), add it to your agent as shown below, and approve the agent when its sign-in page opens.

- On the machine you are on, copy it from **MCP URL** in **Settings → Phone & computers**: use `localhost` on the host or a Tailscale HTTPS address that the client can reach. For a saved remote environment, open its menu in **Settings → Phone & computers → Network details → Copy MCP URL**. OAuth requires `https://` or `localhost` (plain `http://` LAN/Tailscale addresses cannot complete OAuth).
- On a headless host, run `concordia mcp url` to print the running server's MCP endpoint.
- To also reach other machines through the same connection, [link them](./remote-access.md#link-another-environment).

### CLI clients and ChatGPT

- **Claude Code**:
  ```sh
  claude mcp add --transport http concordia https://<environment-address>/mcp
  claude mcp login concordia   # add --no-browser on headless hosts
  ```
- **Codex**:
  ```sh
  codex mcp add concordia --url https://<environment-address>/mcp
  codex mcp login concordia    # add --no-browser on headless hosts
  ```
- **ChatGPT / other OAuth MCP clients**: Add a custom remote MCP server pointing to `https://<environment-address>/mcp` with **OAuth** authentication (no client ID or secret needed).

## Approve access and permissions

The first time an outside agent connects, approve its sign-in page (via an already-authorized browser or a one-time pairing code from **Settings → Phone & computers** / `concordia auth pairing create`).

- **Read only**: Inspect projects, chats, providers, and models.
- **Supervised → Full access**: Also launch, message, and stop chats up to the granted permission mode. Managing [workflow runs](./workflows.md) or using approval-skipping agent modes requires **Full access** (or your policy's maximum mode).
- Sign-ins last **30 days**; revoke anytime in **Settings → Phone & computers**.

## Available tools and limits

Tools that act as a running Concordia chat (`delegate_task`, `create_threads`, `request_secret`, `html_render`, `show_beside_chat`, `preview_*`, `device_*`, `worktree_handoff`) only work for agents running **inside** Concordia.

- Use `thread_launch` + `thread_wait` / `thread_read` to run and follow work.
- If a launch reply is lost, call `thread_list` from the same session with the original `clientRequestId`, project and environment. Use `allProjects: true` for Scratch. An empty list can mean the launch is still in flight. Retrying `thread_launch` can start work if the first request never arrived.
- Pass `projectId` or `threadId` explicitly (or `allProjects: true` on `thread_list`).
- **MCP Events (`io.modelcontextprotocol/events`)**: Bots can poll, stream, or subscribe via HTTPS webhooks (up to 1-hour leases; latest 1,000 milestones buffered in memory) for turn, approval, guest, PR watch, and workflow events. For local webhook testing, set `CONCORDIA_MCP_WEBHOOK_ALLOWED_HOSTS=localhost,127.0.0.1` on the server.

## Host scripts (`concordia thread`)

On the server machine itself, drive chats directly without OAuth:

```sh
id=$(concordia thread start . "Find why the tests are slow")
concordia thread send "$id" "Now fix it" --wait
concordia thread show "$id"
concordia thread configure "$id" --provider codex --model gpt-5.5
concordia thread list
```

- Pass `--worktree <base-branch>`, `--title` / `--generate-title`, `--provider <id> --model <slug>`, `--option id=value` (e.g. `reasoningEffort=high` for Codex, `effort=high` for Claude), or `-` to read the prompt from stdin.
- `--wait` prints the reply and exits `1` on failure/stop or `2` when waiting for user input. Add `--json` for structured output including the chat ID.
- `concordia thread configure` prints a chat's provider and model. With `--provider` and `--model` (and `--option`), it saves them right away, as the `thread_configure` tool does. A running turn keeps its model, and the next turn uses the new one. A running turn blocks a provider change.
- `concordia thread list` shows a chat that asked a question as `needs input`. `concordia thread send` answers that question instead of queuing a new turn.
