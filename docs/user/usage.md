# Usage and limits

See how much of each account's limits is used, and what your agents cost in tokens and dollars.

## In a chat

The meter at the top right shows the fullest limit of the account the chat runs on. Click it, or type `/usage`, for its other limits. **Show all usage limits** lists the other accounts.

<img src="./images/usage-meter.webp" alt="The open usage meter of a chat" width="480">

## All accounts

Click **Usage** in the sidebar or press `Ctrl+U`, then choose **Limits**.

![Two accounts with their 5-hour, weekly and monthly limits](./images/usage-limits.webp)

- **The line on a bar** shows where you would be with even use.
- **Couldn't check** means that the last reading is shown in gray. Choose **Check again**. By itself, Concordia reads a Codex account at most every 15 minutes.
- **Percent left** instead of percent used: turn off **Settings → Accounts & limits → Show usage consumed**.
- **Codex resets** you have saved up: choose **Use reset** in the row of the account.
- **Claude resets**: use them on [claude.ai](https://claude.ai/settings/usage) or with `/limit-reset` in Claude Code.

Agents can read the limits too, without your email addresses.

## Cost and tokens

**Cost** and **Tokens** cover up to 90 days. The cost is what the same work would cost through the API, not your bill. Set or correct a price under **Model prices**.

## Allow it

Concordia asks before it reads an agent's history and limits. Change the answer for each account with **Usage access** in **Settings → Accounts & limits**. The meter in Claude and Codex chats works without it.

| Provider                 | Shows limits                               | Shows tokens and cost |
| ------------------------ | ------------------------------------------ | --------------------- |
| Claude, Codex            | Yes                                        | Yes                   |
| Grok Build               | Monthly                                    | Yes                   |
| Antigravity              | With a Google sign-in, from version 1.5.22 | Yes                   |
| OpenCode                 | Go and Console, if the server reports them | Yes                   |
| Muse Code                | After its first turn in a chat             | Yes                   |
| Pi                       | No                                         | Yes                   |
| Kiro, fx, others         | No                                         | No                    |
| Accounts with an API key | Usually no                                 | Yes                   |

## Settings in the file

These go into `~/.concordia/userdata/settings.json`:

| Setting                     | What it does                                                                                                                        |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `usageHistoryRetentionDays` | How long the numbers are kept: `92` by default, or `"unlimited"`                                                                    |
| `usageModelFilter`          | Counts or leaves out models, for example `{ "exclude": [{ "provider": "claude", "model": "orbit-1" }] }`. `include` works the same. |

## Other sources of limits

Add them in **Settings → Accounts & limits → Limits in detail → Usage providers**.

- **Add hub** connects a CLIProxyAPI hub by its address and management key, and lists its accounts.
- **Add HTTP source** reads a `GET` address that returns this:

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

`kind` is `session`, `weekly`, `monthly` or `other`. `providerInstanceId` shows the limit in chats of that account.
