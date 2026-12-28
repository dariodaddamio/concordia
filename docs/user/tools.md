# MCP servers and skills

An MCP server gives agents more tools. Add one here, and every agent that supports it can use it from its next session on.

1. Open **Settings → Accounts & limits → Tools** and add a server, or ask an agent to do it.
2. Mark keys as **Secret**, so that they go into Concordia's secret store.
3. If it needs a sign-in, choose **Sign in**.

**Found in your agents** lists servers from the agents' own settings. **Add** copies one for all agents, without its keys.

| Agent                                  | Gets these servers                             |
| -------------------------------------- | ---------------------------------------------- |
| Claude, Codex, Grok Build              | Yes                                            |
| OpenCode                               | Yes. Version 1.x not on a server of your own.  |
| Kiro, Antigravity and other ACP agents | Yes. Some support only servers with a command. |
| Muse Code, Pi                          | No                                             |

With **MCP gateway** on, Concordia signs in to the servers for all agents. Without it, only Claude and Codex use a sign-in with an OAuth client of your own.

## Edit the file

Servers are in `~/.concordia/userdata/settings.json`:

```json
{
  "mcpServers": {
    "playwright": { "command": "npx", "args": ["@playwright/mcp@latest"] },
    "github": {
      "url": "https://api.githubcopilot.com/mcp/",
      "headers": { "Authorization": "Bearer ${GITHUB_TOKEN}" }
    },
    "gmail": {
      "url": "https://gmailmcp.googleapis.com/mcp/v1",
      "oauth": {
        "clientId": "1234-abc.apps.googleusercontent.com",
        "clientSecret": "${GMAIL_CLIENT_SECRET}"
      }
    }
  },
  "disabledSkills": ["grill-me"]
}
```

- **Names** have up to 48 lowercase letters, digits, `-` and `_`, and start with a letter. `concordia` and `concordia-direct` are taken.
- **Keys** come from variables: `${NAME}`, `${NAME:-default}` or `${env:NAME}`. If one is not set, the server is left out, and the server log says so.
- `"valueRedacted": true` marks a key in the secret store. Leave that line as it is. After you rename a server, set its keys again.
- `"enabled": false` turns a server off.
- `"disabledSkills"` hides skills from Claude, Codex and OpenCode. Others cannot hide one.

If the file has an error, Concordia uses its default settings until you fix it.

For one project, put the same fields under its ID:

```json
{
  "projectSettingsOverrides": {
    "<project id>": {
      "mcpServers": { "linear": { "enabled": false }, "tracker": { "command": "tracker-mcp" } },
      "disabledSkills": { "grill-me": false, "prepare-pr": true }
    }
  }
}
```
