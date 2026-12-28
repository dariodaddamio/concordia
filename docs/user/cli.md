# CLI reference

The `concordia` command runs the server and controls chats from a terminal. Add `--help` to any command for its options.

| Command                                | What it does                                                                                            |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `concordia [path]`                     | Starts the server and opens the web app                                                                 |
| `concordia serve`                      | Starts the server only (`--lan`, `--tailscale-serve`, `--host`, `--port`, `--base-dir`)                 |
| `concordia app [path]`                 | Opens a folder in the desktop app                                                                       |
| `concordia status`                     | Shows how other devices reach this computer                                                             |
| `concordia pair`                       | Makes a pairing link and QR code (`--tailscale`, `--scope <right>`)                                     |
| `concordia auth`                       | [Lists and revokes access](./remote-access.md#manage-or-revoke-access)                                  |
| `concordia environment`                | Names this environment or [links](./remote-access.md#link-another-environment) another                  |
| `concordia up`, `service`, `uninstall` | Manages the [background service](./background-service.md)                                               |
| `concordia thread`                     | [Starts chats and writes to them](./outside-agents.md#host-scripts-concordia-thread)                    |
| `concordia project`                    | Manages projects                                                                                        |
| `concordia workflow`                   | Runs [workflows](./workflows.md#commands)                                                               |
| `concordia mcp url`                    | Prints the address for [outside agents](./outside-agents.md)                                            |
| `concordia theme`                      | Sets a [theme](./appearance.md#environment-themes) for all clients                                      |
| `concordia policy`                     | Checks and shows a [managed policy](./managed-policy.md)                                                |
| `concordia doctor`                     | [Reclaims disk space](./background-service.md#reclaim-database-space) and names settings it cannot read |
| `concordia browser setup`              | [Prepares Linux](./remote-access.md#browser-host-setup) for the built-in browser                        |
| `concordia browser open`               | Opens an address in the chat's browser                                                                  |
| `concordia trace summary`              | Shows [slow and failed operations](./diagnostics.md#when-something-fails) of the server                 |
| `concordia triage`                     | Starts Claude Code, Codex or Antigravity with instructions to find a problem                            |
