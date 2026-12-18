# Concordia

Concordia is an independent Windows app for running coding agents, delegating tasks, and continuing
work across provider sessions. Use your own authorized account or seat with the provider's installed
CLI. The provider handles sign-in, approvals, tools and billing.
[Features](site/src/content/docs/features.md) · [Provider terms and release audit](docs/provider-terms.md)

Local source candidate `2026-11-18b` adds a steer-or-queue choice for plain text during Codex
app-server turns. A draft clears only after acceptance. Cursor 2026.11.17 usage works again through
its local screen without a model prompt. Earlier Claude question and host-context changes remain;
explicit saved off is respected. Codex verification uses fixtures; installed distribution is pending.

Source candidate `2026-11-17b` exposes `ask_user` in Cursor's default transport through a
session-local plugin. Questions, partial answers and notes survive turn completion and restart.
They follow an explicit account/provider handoff with their original source visible; replies
enter the existing FIFO only after recovery storage succeeds. Native approvals remain run-bound.

The candidate uses each ACP session's advertised slash commands in suggestions
and shared-command choices. Lists refresh on connection and cannot carry into another account
or chat. Before discovery, ACP suggestions identify availability as not yet reported.

## Install

From a source checkout, run this in Windows PowerShell:

```powershell
.\scripts\install-dev.ps1 -Install
```

This builds and installs the local executable on your user PATH. See the [installation guide](site/src/content/docs/install.md).

## Quick start

```text
concordia
/use
Ask your question and press Enter
/usage
/resume
/model
```

On a fresh setup, press Enter on Home to choose a provider to connect. Use `/doctor` to see why a
saved chat is unavailable on Home and find the repair command.

Click the permissions chip in the chat footer to review permission modes while keeping your draft visible.
When the prompt queue is focused, its edit/selection acknowledgement stays visible beside the footer controls.
`/use remove` shows connection status using the same login check as `/doctor`.

<!-- COMMANDS:START -->
| Command | Arguments | Description | View |
| --- | --- | --- | --- |
| `/terminal` | `[open\|native\|help\|hide\|close]` | open the local terminal or the selected provider's native interface | everyday |
| `/use` | `ACCOUNT\|add PROVIDER\|remove ACCOUNT` | switch, add or remove accounts | everyday |
| `/model` | `[MODEL]` | choose the model | everyday |
| `/effort` | `[LEVEL]` | choose reasoning effort | everyday |
| `/fast` | `[on\|off]` | turn fast mode on or off | everyday |
| `/rename` | `[TITLE]` | rename the current chat | advanced |
| `/config` | `[KEY VALUE]` | settings: display, permissions, accounts and behavior | everyday |
| `/mode` | `[plan\|ask\|edit\|full]` | how much the agent may do without asking | everyday |
| `/usage` | `[all\|refresh]` | limits for every account | everyday |
| `/new` | `` | start a fresh chat | everyday |
| `/resume` | `` | continue an earlier chat | everyday |
| `/harness` | `ACTION` | integrations and agent tools | advanced |
| `/worktree` | `[list\|create BASE\|inspect ID\|delegate ID ACCOUNT TASK\|review ID ACTION\|integrate ID RECEIPT\|reconcile ID\|cancel]` | create, delegate into, review and explicitly integrate managed Git workspaces | advanced |
| `/skills` | `[list\|install [PATH]\|remove PATH]` | inspect skills and toggle their availability | advanced |
| `/hooks` | `[list]` | inspect native hooks | advanced |
| `/mcp` | `[add\|remove\|on\|off\|import] [NAME]` | manage Concordia-wide MCP servers | advanced |
| `/open` | `[PATH]` | preview files mentioned in this chat | everyday |
| `/copy` | `` | copy the last reply | everyday |
| `/doctor` | `` | check your setup | everyday |
| `/update` | `` | update Concordia | everyday |
| `/whats-new` | `` | read changes in the installed build | everyday |
| `/exit` | `` | exit Concordia | everyday |
<!-- COMMANDS:END -->

`/model` lists only models reported for the selected account. Choosing a model with multiple effort
levels opens its effort choices next; Enter applies the model and effort together, and Esc keeps
the previous pair. `/effort` opens those choices for the current model, or `/effort high` applies a
reported level directly. The header model and effort controls have dropdown arrows and a hand cursor.
Codex sends the standard `model_reasoning_effort` setting and app-server `effort` field, Claude
uses native cached `--effort` capability (with the provider's supported-value cap), while Grok Build retains the
provider's model-variant IDs. This is a projection of provider catalogs, not a universal effort API.

`/fast` switches the provider's own fast mode for the selected account: Claude runs with
`--settings '{"fastMode":true}'`, which Claude bills to extra usage, and Codex asks for the `priority`
service tier (the tier its model catalog names Fast) through `-c service_tier="priority"` or the
app-server `serviceTier` field. Grok Build exposes fast model variants through
`/model`. The header effort control shows `fast` while it is on, and the effort dropdown has a row to
switch it. Every provider's model, effort and fast flags are built in one place,
`provider/turn_options.rs`.

In `/config` under Models and roles, choose a role to set its model and reported effort for the
current provider account. Worker result delivery is saved directly from its General setting;
no removed worker-return command is advertised. Ctrl+O expands the last collapsed
item in the latest message, while Ctrl+Shift+O expands every item there.

During `/update`, the progress page shows the actual Prepare, Build/Download, Verify, Install and
Restart stages. Warnings stay separate from progress; press D for compiler details and Esc to cancel.

Ctrl+G opens recovery for native agent reports and Concordia worker runs. The `/delegate` recovery
view inspects or retries a selected run.

## Providers

| Provider | CLI or connection |
| --- | --- |
| Claude Code | `claude` |
| Codex | `codex` |
| Grok Build | `cursor-agent` preferred, with `grok` as the fallback |
| opencode | `opencode` |
| Antigravity | `agy` |
| Grok Bot | Optional routine webhook |

Policy information checked December 16, 2026.

### What is allowed

Several paid accounts of your own: Anthropic's and OpenAI's terms do not mention it ("Not stated"),
OpenCode's hosted plans bar it to get around usage limits, and for Google Antigravity only forum
answers address it. "Not stated" means the provider's text does not address it. Quotes, links and
the full rows are in [what is allowed](docs/provider-terms.md#what-is-allowed).

| Question | Anthropic Claude Code | OpenAI Codex | Cursor | Grok Build | OpenCode hosted plans | Google Antigravity |
| --- | --- | --- | --- | --- | --- | --- |
| Own several paid accounts | Not stated | Not stated | Not stated | Not stated | Not allowed to get around limits | Allowed (forum answer*) |
| Use another person's account | Not allowed | Not allowed | Not stated as a ban | Not allowed | Not allowed | Not allowed |
| Continue on your next account after a limit, manually | Not stated | Not stated | Not stated | Not stated | Not allowed | Forum answers* disagree |
| Continue on your next account after a limit, automatically | Not stated | Not stated | Not stated | Not stated | Not allowed | Not allowed (forum answer*) |
| Continue on another provider with a handoff | Not stated | Not stated | Not stated | Not stated | Not stated | Not stated |
| Unattended or scripted runs | Allowed (`claude -p`) | Allowed (`codex exec`) | CLI page invites it; the AUP bars automated access | Allowed (headless mode) | Allowed (`opencode acp`) | Allowed (headless CLI) |
| CI | Allowed | Allowed with an API key; ChatGPT sign-in only on trusted private runners | CLI page invites it; the AUP bars automated access | Allowed | Allowed with a provider API key | Allowed after an interactive `agy` sign-in |

\* Forum answers come from Google developer forum members titled "Regular", not Google staff, and
are not part of Google's terms. A 19 October answer allows switching by hand between your own paid
accounts. A 9 December answer says accounts may not be pooled or cycled to bypass usage limits.

Concordia supports continuing on your own next paid Anthropic or OpenAI account, by hand or with
opt-in automatic handoff. Neither provider's terms mention one person holding several accounts.
Both forbid sharing an account with another person, and both have general clauses against
bypassing limits or protective measures, quoted in the full rows.

| Tool/client | Backend/provider | Interface used | Subscription auth | API/metered auth | Required conditions | Evidence/status |
| --- | --- | --- | --- | --- | --- | --- |
| Claude Code | Anthropic | `claude -p`, stream JSON or native stdio | Native Claude sign-in for ordinary individual use | Native API billing or a configured inference provider | Keep sign-in in Claude Code. Product distribution has Commercial Terms conditions. | [Claude Code](docs/provider-terms.md#claude-code) |
| Codex | OpenAI | `codex exec` or local App Server | Codex-managed ChatGPT sign-in | Native OpenAI API-key login | Subscription CI is limited to documented trusted private runners. App Server auth has never been permitted for commercial or hosted services. | [Codex](docs/provider-terms.md#codex) |
| Legacy Cursor Agent | Anysphere / applicable Grok Build plan | `cursor-agent --print` or ACP | Native login in the default home | Local key file injected as `CURSOR_API_KEY` | Verify the client channel and plan. | [Cursor Agent](docs/provider-terms.md#legacy-cursor-agent) |
| Native Grok Build | xAI / SpaceXSI | `grok agent stdio` (ACP) | Native Grok sign-in | Provider documents `XAI_API_KEY`. Concordia clears it on this route. | Use the installed Grok CLI and its own account home. | [Grok Build](docs/provider-terms.md#native-grok-build) |
| OpenCode | Direct API, Console, gateway or local model | `opencode acp` | Depends on backend and login method | Configure authorized billing in OpenCode | Check the actual model service, account and data terms before handoff. | [OpenCode](docs/provider-terms.md#opencode-and-its-backends) |
| Grok Bot | SpaceXSI Grok Bot | Routine webhook and optional MCP callback | User-owned eligible Bot plan and routine | Per-routine webhook key | The webhook sends task data. The callback needs its own access setup. | [Grok Bot](docs/provider-terms.md#grok-bot) |
| Antigravity | Google | `agy` CLI | Native Antigravity sign-in | Concordia clears `GEMINI_API_KEY`, `GOOGLE_API_KEY`, `AGY_LLM_GATEWAY_API_KEY` and `GOOGLE_APPLICATION_CREDENTIALS` when the account home is isolated, and not otherwise. | Google authorizes specified uses of its installed runtime. | [Antigravity](docs/provider-terms.md#google-antigravity) |

Codex Edit sessions and workers have network access by default. Set `sandbox_workspace_write.network_access = false` in Codex config to disable it.

The app groups `cursor-agent` and `grok` under Grok Build. Their transports and account homes are
distinct. See the [provider guide](site/src/content/docs/providers.md).

### What a handoff sends

At a usage stop, Concordia can pause for your choice or send the stopped request to another account
or model. Automatic mode can try other accounts when the preferred one is not free. The new chat can
get the original request and its files, a short map of recent work, file paths, pointers to the
native history, and open questions or answers. The history files stay local. A later tool call can
bring short excerpts into a turn. The handoff card shows what was prepared but does not wait for you.

By default Concordia pauses at a limit and asks you what to do. Automatic handoff to your own next
account stays off until you turn on **Continue on another account of the same provider** in
`/config`, which also sets **When a limit is reached** to automatic. Concordia supports this for
your own paid Anthropic and OpenAI accounts. Keep it off for OpenCode's hosted plans; the switch
does not yet stop you turning it on there. Send work to another provider only if it may see your
code, prompts and past output. Check the
[release blockers and deployment limits](docs/provider-terms.md#release-blockers) before enabling
automatic routing, running in CI, or distributing an integration.

Needs attention uses the taskbar status and Windows notifications for actionable questions and
approvals. Each item is notified once across focus changes and restarts. `/config` can turn off
Windows notifications while keeping the taskbar status.

## Site

- [Overview](site/src/content/docs/index.md)
- [Features](site/src/content/docs/features.md)
- [Quick start](site/src/content/docs/quick-start.md)
- [Windows security warnings](site/src/content/docs/install.md#windows-security-warnings)
