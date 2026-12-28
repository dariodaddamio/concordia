# Usage and limits

Track token usage, cache hit rates, estimated API-equivalent costs, and the limits of each account across all connected environments.

- **Open Usage**: Click **Usage** in the sidebar or press `mod+u` outside terminals.
- **Quick shortcuts** (web/desktop on Usage): `C` (Cost), `T` (Tokens), `L` (Limits), `mod+Shift+1/2/3/4` (24h / 7d / 30d / 90d), `Esc` (back).

## Understand your usage

Usage aggregates history across Codex, Claude Code, Grok Build, OpenCode, Antigravity, Pi, and Muse Code from your selected environments. Estimates reflect API-equivalent rates (not your subscription bill); **Premium** shows Fast/Ultrafast surcharge, and **Other** shows unsplit provider-reported costs.

- **Usage access**: Concordia reads an agent's local history only for agents you have turned on and allowed. The first time you open Usage, it asks which agents to include; change your answer per agent in **Settings → Accounts & limits → Usage access** (web/desktop). Grok Build, OpenCode Go, and Antigravity limits, matching Claude limits to your account, and the list of [cloud agents](./cloud-agents.md) use the agent's sign-in, so they also wait for this permission.
- **Retention**: Servers keep scanned usage history for **92 days** by default (preserving Claude history after Claude's 30-day cleanup). Change `usageHistoryRetentionDays` in `~/.concordia/userdata/settings.json` (e.g. `365` or `"unlimited"`; views show up to 90 days).
- **Legacy Grok Build ACP**: Usage history stays visible for instances previously granted usage access.
- **Custom data directories**: Honors `CODEX_HOME`, `CLAUDE_CONFIG_DIR`, `GROK_HOME`, `PI_CODING_AGENT_DIR` / `PI_CODING_AGENT_SESSION_DIR`, `OPENCODE_DATA_DIR`, `ANTIGRAVITY_DATA_DIR`, and `XDG_DATA_HOME` (Muse). Use absolute or `~/` paths. Set `CONCORDIA_HOST_ID` to pin a container's host identity.
- **Exclusions**: Codex and Claude Code 2.0.63+ text-generation runs (titles, commits, PR text, review guides) are not included.

## Custom model prices and filtering

- **Custom prices & model mapping**: Open the environment dropdown on **Usage → Model prices** (or click **Set price** on an unpriced model) to set USD per million input/output/cache tokens, or set **Map to** to merge a preview/alias model ID into a target model's totals.
- **Filter models**: Add `usageModelFilter` to `~/.concordia/userdata/settings.json` (applied before **Map to**):

```json
{
  "usageModelFilter": {
    "include": [{ "provider": "claude", "model": "orbit-1" }, { "model": "orbit-2" }],
    "exclude": [{ "model": "drift-9" }]
  }
}
```

## Subscription limits

![Two accounts with their 5-hour, weekly and monthly limits](./images/usage-limits.webp)

**Usage → Limits** lists one row per account, with its 5-hour, weekly and monthly limits. An account signed in on two machines appears once for each, and accounts with the same name are numbered. Percentages show what is used; turn off **Settings → Accounts & limits → Show usage consumed** to see what is left instead.

- **Usage meter**: The top right of a chat shows the fullest limit of the account the chat runs on. Click it, or type `/usage`, for that account's limits, then **Show all usage limits** for the others. **Details** adds cost, tokens and cache for the last 30 days. A Claude limit that covers one model only counts in chats on that model, and extra spend does not count while the plan's own limits apply. A chat that runs through a hub shows no percentage, because the hub does not say which of its accounts the chat uses; click the meter to see all of them.

  <img src="./images/usage-meter.webp" alt="The open usage meter of a chat" width="480">

- **Usage credits**: An account that reports paid credits or extra usage has one more line, with the balance, **Unlimited**, or what is used of the limit, in the provider's own amounts. **Limit reached** alone means the provider says the credits are used up but gives no amount, as Codex does for some ChatGPT workspaces. This works for Codex and Claude accounts, also through a CLIProxyAPI hub. An account without credits has no such line.
- **Emails** are blurred. Click one to read it.
- **Old readings**: When a check fails, Concordia keeps the last reading, shows it in gray with its age and says **Couldn't check**. Use **Check again** to retry. Concordia reads Codex accounts one at a time, on its own at most every 15 minutes each; **Check again** does not wait for that.
- **Pace**: The line on a bar marks where even spending would be now. Hover the limit to see it as a number. When a weekly limit is used up, the 5-hour limit says how long it stays blocked.
- **In chat**: Run `/usage-limits` in the composer to view the current model's snapshot without running the agent, or enable **Settings → Look → Chat details → Usage limits** (web/desktop). Drag the grip at an item's left edge to move it on the chat details card.
- **Codex resets**: Redeem a banked reset from the account's row via **Use reset**. Before you confirm, Concordia shows what that reset gives back. Afterwards the row can take a moment to show the new limits, because the provider updates them late.
- **Claude resets**: Concordia does not see them, because that would take your Claude sign-in key, which it never reads. Use one on [claude.ai](https://claude.ai/settings/usage) under **Settings → Usage → Reset for free**, signed in to the account that needs it, or type `/limit-reset` in Claude Code. Anthropic explains [what a reset gives back](https://support.claude.com/en/articles/17007452-what-is-a-limit-reset). A reset counts everywhere, so the bars here show it soon after.
- **Agents**: Agents can read these limits too, so you can ask one to spread work over your accounts or to say when an unused reset expires. They do not see the e-mail addresses, and only you can use a reset.
- **Provider notes**:
  - **OpenCode**: OpenCode 2 servers with usage reporting show Go allowances and Console budgets for the connected workspace. Local servers can also report Go usage from a Go API key (`OPENCODE_API_KEY`).
  - **Grok Build**: Reports monthly Auto + API quotas via `CURSOR_AUTH_TOKEN` or default-endpoint sign-in/`CURSOR_API_KEY`.
  - **Antigravity**: Google sign-ins report the Gemini and Claude/GPT 5-hour and weekly limits through `agy usage`, which needs Antigravity 1.5.22 or newer.
  - **Muse Code**: Reports session/weekly limits after running in a chat (not persisted across restarts).
  - Pure API-key accounts generally do not report subscription limits.

## Connect a CLIProxyAPI hub

Open **Settings → Accounts & limits → Limits in detail → Usage providers → Add hub**, choose the environment, and enter the hub URL and management key. Lists its Codex, Claude, and Grok accounts under **Usage → Limits** (including Codex **Use reset**). Configure the provider's endpoint to the same URL if you want chats to display that hub's limits.

## Connect an HTTP quota source

Open **Settings → Accounts & limits → Limits in detail → Usage providers → Add HTTP source** with a GET endpoint (and optional bearer token) returning:

```json
{
  "version": 1,
  "accounts": [
    {
      "id": "primary",
      "label": "My coding plan",
      "providerInstanceId": "work-codex",
      "windows": [
        {
          "id": "monthly",
          "kind": "monthly",
          "label": "Monthly budget",
          "usedPercent": 35,
          "resetsAt": "2026-12-01T00:00:00Z"
        }
      ]
    }
  ]
}
```

`kind` is `session`, `weekly`, `monthly`, or `other`. Setting `providerInstanceId` binds the quota windows to that instance's chat details card.
