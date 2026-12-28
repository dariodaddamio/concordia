# OpenCode

Run OpenCode **1.14.19+** or **OpenCode 2.0.18+** in Concordia. Install and authenticate OpenCode on the server machine, then enable it in **Settings → Accounts & limits** (see [provider setup](./install.md#providers)).

## OpenCode 1.x vs. 2.x

Concordia detects your installed version automatically. OpenCode 1.x has **Limited support**.

- OpenCode 2 ships as a separate package (`@opencode/cli`, e.g. `npm install -g @opencode/cli`). Concordia's update button upgrades your installed package without switching 1.x to 2.x.
- When you steer an active turn in OpenCode 2, Concordia asks OpenCode to move blocking shell commands and eligible Code Mode scripts to the background. OpenCode can then read your message while the work continues. Queuing a message leaves the work in the foreground.
- Do not run 1.x and 2.x side by side on the same machine—OpenCode 2 converts the shared database on first run. Existing 1.x chats continue on 2.x.

## Local or external server

- **Managed local server** (default): Leave **Server URL** empty. Uses your configured password, `OPENCODE_SERVER_PASSWORD`, or a generated password.
- **External server**: Set **Server URL** and password in provider settings (does not forward local `OPENCODE_SERVER_PASSWORD`).
- **Updating a local service**: When **Server URL** points to a local OpenCode background service (using its exact host/port—`127.0.0.1` for `0.0.0.0`, `[::1]` for `[::]`, not `localhost`), Concordia upgrades the CLI and restarts the service (interrupting active turns; configure service env vars with `opencode service set env <name> <value>`). Other external servers must be restarted manually.

## Where your messages go

Your messages go to the provider of the model you chose for the chat. On a **managed local server**, Concordia switches off OpenCode's own chat titles, because OpenCode sends your first message to another model for them. It does this for that server alone and changes none of your OpenCode files. Concordia names the chat itself, as described in [Where the text goes](./text-generation.md#where-the-text-goes).

An **external server** keeps its own settings, so OpenCode still writes titles there. With each new chat, it sends your first message to:

- the model in `small_model`, if your OpenCode config sets it. This can be another company.
- otherwise a small model of the chat's own provider, or the chat's model if there is none.

To stop this, add `"agent": { "title": { "disable": true } }` to that server's `opencode.json`. This works in 1.x and 2.x.

These follow your OpenCode config on both kinds of server:

- **Summaries**: The chat's own model writes them, unless you gave OpenCode's `compaction` agent another model. It then receives the conversation.
- **Subagents**: They use the chat's model, unless you gave an agent its own or ask for another.
- **Sharing**: Versions before 1.19.1 upload every chat to OpenCode's website if `share` is `"auto"`. Set it to `"disabled"` to rule that out. Later versions no longer share.
- **Web search**: Search words go to a search service. OpenCode 1.x offers search only with models from OpenCode Zen and Go, or if you turned it on. OpenCode 2 asks you before the first search.
- **Lists and downloads**: OpenCode loads its model list from `models.dev` or `models.opencode.ai`, and 1.x loads a package from `registry.npmjs.org`. These requests carry none of your messages.

If Concordia can't read `OPENCODE_CONFIG_CONTENT`, for example because it contains an unquoted `{env:CONFIG}`, it can't switch titles off there. It then gives each chat its name before your first message, so OpenCode has none to write.

## Compaction, approvals, and catalog refresh

- **Automatic compaction** is off while [Fresh session when the context is full](./portable-handoffs.md#when-the-context-is-nearly-full) is on, which is the default. An OpenCode server you run yourself keeps its own setting, and one that was already running keeps it until it restarts.
- **Compaction**: Send `/compact` manually, or configure `compaction` (`auto`, `buffer`, `keep.tokens`) in `opencode.json` on OpenCode 2.
- **Background compaction**: Turn on **Settings → Accounts & limits → Limits in detail → Background compaction** to prepare a summary before the context fills up. Preparing a summary uses tokens even if you never need it.
  - On OpenCode 1.x, Concordia prepares the summary in a copy of the session.
  - On OpenCode 2.3.1+, OpenCode prepares the summary itself. The switch takes effect the next time Concordia starts the OpenCode server. It leaves running sessions alone and respects `compaction.background: false` and `compaction.auto: false`. If you set **Server URL**, configure background compaction on that server instead.
    - If Concordia can't parse `OPENCODE_CONFIG_CONTENT`, for example because it contains an unquoted `{env:CONFIG}` substitution, it passes the value to OpenCode unchanged. Background compaction can stay on even with Labs off. To disable it, set `compaction.background` to `false` in OpenCode's configuration.
  - On OpenCode 2.1.4 through 2.3.0, only OpenCode's experimental `background_compaction` flag controls this feature. Earlier 2.x versions lack it. Upgrade to 2.3.1 or later to use the Labs switch.
- **Approvals**: Follows [permission modes](./permission-modes.md); **Auto** behaves like **Supervised**. Reading `.env` / `.env.local` asks for approval in restricted modes (`.env.example` is allowed). **Allow for workspace** applies across all OpenCode sessions sharing that workspace—use **Allow once** on shared servers.
- **Refreshing provider status**: After upgrading OpenCode outside Concordia or changing credentials or config, select **Refresh provider status**. This lets Concordia detect the new version and settings. Local helper caches clear after 30 seconds of inactivity. External servers may need a restart. Project-specific models in `opencode.json` load when opening that project's model picker.
