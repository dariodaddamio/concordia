# Concordia docs

## Using Concordia

New to Concordia? Start with the **[User Guide & Index](./user/README.md)** for how Concordia works, prerequisites, expectations, and the complete directory of feature guides.

### Essentials

- [What Concordia is](./user/about-concordia.md) · [What happens behind the scenes](./user/behind-the-scenes.md) · [Status](./status.md)
- [Install Concordia](./user/install.md) · [Welcome page](./user/welcome-page.md) · [FAQ](./user/faq.md)
- [Accounts and switching](./user/accounts.md) · [Usage and limits](./user/usage.md) · [How a fresh chat gets its map](./user/portable-handoffs.md)
- [Decision cards](./user/decision-cards.md) · [Cloud agents](./user/cloud-agents.md) · [Reviews](./user/reviews.md) · [Needs attention and recap](./user/needs-attention.md)
- [Working with chats](./user/thread-sidebar.md) · [Messages and context](./user/composer.md) · [Permission modes](./user/permission-modes.md)
- [Diffs and workspace files](./user/diffs.md) · [Source control](./user/source-control.md) · [Subagents and delegation](./user/subagents.md)
- [Settings and project overrides](./user/project-settings.md) · [Project config (`concordia.json`)](./user/concordia-json.md) · [Multi-repo projects](./user/multi-repo-projects.md)

### Workspace tools & automation

- [Built-in browser](./user/browser.md) ([import sessions](./user/browser-import.md) · [default browser](./user/default-browser.md)) · [Devices](./user/devices.md)
- [Terminal](./user/terminal.md) · [What agents show you](./user/html-renders.md) · [SnapShots](./user/snap-shot.md) · [Voice input](./user/voice-input.md)
- [Workflows](./user/workflows.md) · [Text generation models](./user/text-generation.md) · [Prompt links](./user/prompt-links.md) · [MCP servers and skills](./user/tools.md)
- [Activity log](./user/activity-log.md) · [Appearance and themes](./user/appearance.md) · [Keybindings](./user/keybindings.md) · [Keyboard focus](./user/keyboard-focus.md)

### Remote, security & operations

- [Outside agents (MCP)](./user/outside-agents.md) · [Secrets](./user/secrets.md) ([1Password service account](./user/secrets-1password-service-account.md) · [1Password Connect](./user/secrets-1password-connect.md))

### Providers

[Codex](./user/providers-codex.md) · [Claude](./user/providers-claude.md) · [Grok Build](./user/providers-grok.md) · [Antigravity](./user/providers-antigravity.md) · [OpenCode](./user/providers-opencode.md) · [Kiro](./user/providers-kiro.md) · [Pi](./user/providers-pi.md) · [Muse Code](./user/providers-muse.md) · [fx](./user/providers-fx.md) · [ACP providers](./user/providers-acp.md)

---

## Working on Concordia

Start with the [development runbook](./operations/00_development.md),
[contribution policy](../CONTRIBUTING.md), and [trademark policy](../TRADEMARK.md). Everything in
this repository is public: see [Working in public](./operations/00_development.md#working-in-public).

Internal docs preserve architectural decisions, trust boundaries, conventions, and cross-cutting
traps that the source alone does not explain. Most code changes do not need an internal
documentation update. Follow the [documentation rules](../AGENTS.md#documentation) before adding
anything.

### Internals (in reading order)

- [00 · Glossary](./internals/00_glossary.md)
- [01 · Architecture](./internals/01_architecture.md)
- [02 · Effect services](./internals/02_effect-services.md)
- [03 · Providers](./internals/03_providers.md)
- [04 · Environment auth](./internals/04_environment-auth.md)
- [05 · Remote environments](./internals/05_remote.md)
- [09 · Connection runtime](./internals/09_connection-runtime.md)
- [10 · Web UI](./internals/10_web-ui.md)
- [14 · Translating the UI (i18n)](./internals/14_i18n.md)
- [15 · Testing](./internals/15_testing.md)
- [16 · Performance regression checks](./internals/16_performance-regressions.md)
- [17 · Scripts](./internals/17_scripts.md)

### Runbooks

- [00 · Development and local builds](./operations/00_development.md)
- [01 · Dev container](./operations/01_devcontainer.md)
- [03 · See and use the interface without a window](./operations/03_headless-interface.md)
- [04 · Observability](./operations/04_observability.md)
- [05 · Releases](./operations/05_releases.md)
