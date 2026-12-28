# Managed policy

As an administrator, set and lock settings for everyone who uses Concordia on a computer.

1. Write a policy. Everyone on the computer can read it, so it must not contain secrets.
2. Check it with `concordia policy check policy.json`.
3. Put it in [its place](#where-the-policy-goes).
4. Restart Concordia and run `concordia policy show`.

Concordia does not start with a policy that it cannot read or does not know completely. Update Concordia before you use newer keys.

```json
{
  "schemaVersion": 1,
  "organization": "Example Corp",
  "supportUrl": "https://it.example.com/concordia",
  "settings": {
    "defaultRuntimeMode": { "value": "approval-required", "locked": false },
    "enableAgentBrowserAccess": { "value": false, "locked": true }
  },
  "limits": {
    "maxRuntimeMode": "auto-accept-edits",
    "clients": ["desktop", "local-browser"],
    "providers": { "allowedDrivers": ["claudeAgent", "codex"] },
    "updates": { "mode": "off" }
  }
}
```

`schemaVersion` and `organization` are required.

## Where the policy goes

Use one place only. With two, Concordia does not start.

| System  | File                                                     | Or                                                                                                                   |
| ------- | -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Windows | `C:\Program Files\Concordia App\policy.json`             | Group policy, or `Policy` (`REG_SZ`) with the JSON in one line under `HKLM\SOFTWARE\Policies\Concordia\ConcordiaApp` |
| Linux   | `/etc/concordia/policy.json`                             |                                                                                                                      |
| macOS   | `/Library/Application Support/Concordia App/policy.json` | A configuration profile for `io.github.dariodaddamio.concordia`                                                      |

For group policy, `concordia policy templates <dir>` writes the ADMX and ADML files. Set **Organization** in them.

## Settings

`concordia policy settings` lists what you can set. `"locked": false` sets a default, `"locked": true` forces the value.

- A locked object also locks the fields you leave out, at their defaults.
- Lock `worktreeCleanup` together with the worktree rules of `storageCleanup`.
- `observability` cannot be managed.

## Limits

| Key                               | What it does                                                                                                                                                                                                     |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `maxRuntimeMode`                  | The highest [permission mode](./permission-modes.md): `approval-required`, `auto-accept-edits`, `auto` or `full-access`. Users then cannot change how agents are started, so set `binaryPath` and the like here. |
| `clients`                         | Who may connect: `desktop`, `local-browser`, `remote`. Without `remote`, paired devices, LAN and Tailscale are off.                                                                                              |
| `providers.allowedDrivers`        | `codex`, `claudeAgent`, `cursor` (Grok Build), `opencode`, `antigravity`, `fx`, `kiro`, `pi`, `muse`, `acpRegistry` (any other agent)                                                                            |
| `providers.instances`             | Sets or locks fields for all accounts of a provider                                                                                                                                                              |
| `webhookTasks`: `false`           | No webhooks for scheduled tasks and workflows                                                                                                                                                                    |
| `browserCookieImport`: `false`    | No import from other browsers                                                                                                                                                                                    |
| `previewTunnel`: `false`          | No tunnel to `localhost` on the host                                                                                                                                                                             |
| `worktreeLayoutCommands`: `false` | No [worktree commands](./multi-repo-projects.md#custom-worktree-layout) from a repository                                                                                                                        |
| `linkedEnvironments`: `false`     | No [links](./remote-access.md#link-another-environment) between computers, also none that exist                                                                                                                  |
| `updates`                         | See below                                                                                                                                                                                                        |

### Updates

| Field                 | What it does                                           |
| --------------------- | ------------------------------------------------------ |
| `mode`                | `"auto"`, or `"off"` when you install updates yourself |
| `feedUrl`             | An `https` address with the files of a GitHub release  |
| `allowNightly: false` | No [Early channel](./install.md#update)                |

## What a policy does not cover

- The agents' own programs. Limit them with their own managed settings.
- A server that somebody starts inside WSL. It reads `/etc/concordia/policy.json` there.
- Users who are administrators, and port forwarding with other programs.
