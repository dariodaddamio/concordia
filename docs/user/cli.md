# CLI reference

The `concordia` command runs and manages Concordia servers, background services, remote access, chats, workflows, and diagnostics. Run `concordia --help` or `concordia <command> --help` for full flags.

See [Install Concordia](./install.md) to build from source. Release downloads and CLI updates are unavailable.

## Running and connecting

| Command                                | Description                                                                                                  |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `concordia [path]` / `concordia start` | Start a foreground server and open the web app (optionally in a project directory).                          |
| `concordia serve`                      | Start the server without opening a browser (`--lan`, `--tailscale-serve`, `--host`, `--port`, `--base-dir`). |
| `concordia app [path]`                 | Open a directory as a project/chat in the running desktop app.                                               |
| `concordia status`                     | Show how other devices can reach this host (`--json`).                                                       |
| `concordia pair`                       | Generate a one-time pairing URL / QR code (`--tailscale`, `--scope <scope>`).                                |

## Background service

| Command               | Description                                                                                                                                         |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `concordia service`   | Manage the background service (`install`, `status`, `restart`, `uninstall`, `protect [--undo]`). See [Background service](./background-service.md). |
| `concordia uninstall` | Remove the launcher, background service, and downloaded versions (keeps `~/.concordia/userdata` and `service.env`).                                 |

## Chats, projects, and workflows

| Command              | Description                                                                                                                                                            |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `concordia thread`   | Start, send to, inspect, configure, and list chats. See [Host scripts](./outside-agents.md#host-scripts-concordia-thread).                                             |
| `concordia project`  | Manage projects on the host (e.g. `concordia project add <path> --track <folder>`).                                                                                    |
| `concordia workflow` | Start and steer durable workflows (`start`, `list`, `show`, `resume`, `cancel`, `questions`, `signal`, `withdraw`, `hooks`, `store`). See [Workflows](./workflows.md). |

## Environments, auth, themes, and policy

| Command                 | Description                                                                                                                               |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `concordia environment` | Name this environment or link another one with a pairing code.                                                                            |
| `concordia theme`       | Manage server-published themes (`set <id>`, `clear`, `show`). See [Appearance](./appearance.md#environment-themes).                       |
| `concordia policy`      | Validate, inspect, and generate MDM/GPO templates for [managed policies](./managed-policy.md) (`check`, `show`, `settings`, `templates`). |

## Diagnostics and maintenance

| Command                   | Description                                                                                                |
| ------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `concordia doctor`        | Inspect database size and reclaim disk space (`--dry-run`, `--fix`); names a settings file it cannot read. |
| `concordia browser setup` | One-time Linux host setup (AppArmor sandbox profile, libraries, fonts) for the headless preview browser.   |
| `concordia browser open`  | Open a URL in the chat's built-in browser or the default browser; Linux terminals use it as `BROWSER`.     |
| `concordia trace summary` | Summarize local server trace latency and errors (`--since 30m`, `--limit 50`).                             |
| `concordia triage`        | Launch Claude Code, Codex, or Antigravity in your terminal with a local diagnostic playbook.               |
