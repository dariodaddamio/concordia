# Decision register

Settled owner decisions, newest first. Read this before asking the owner a product, architecture or
UI question. Reopen an entry only when new evidence or a later owner answer conflicts with it.
Full decision briefs live in the plan that needed them; this file records the outcome.

## Decision criteria

The owner's standing test for every option (2026-11-29). Settle a choice against these before
asking. Ask only when they do not separate the options.

- Table stakes work fully. No feature exists only on paper.
- No fake functionality, placeholder attachments or controls that cannot do what they show.
- No workarounds and no code strapped together across mismatched contracts.
- Every claim is verifiable and provable by an automated check or a live proof.
- It works at scale and is efficient in time, tokens and machine resources.
- Do not stay loyal to an idea, including one already built. Remove what fails these criteria.

## Decisions

| Date | Decision | Detail |
| --- | --- | --- |
| 2026-11-29 | Provider hooks are a plugin part | A plugin may declare provider hooks. Concordia installs them into the provider homes it owns and proves that each one fires there. Habena's enforcement hooks must work inside Concordia sessions, not only in the user's own provider homes. |
| 2026-11-29 | Locked-code gate removed | The gate could never open (`policyRevision` against `lockRevision`, a 60 s timeout against a 240 s probe), so it was fake functionality. Enforcement belongs to the provider hooks a plugin installs. The harness connect and verify scripts are dropped. See the [brief](plugin-model-brief.md). |
| 2026-11-29 | Plugins are standard parts | A plugin is MCP servers, skills, provider hooks and a settings schema. Plugins run no custom connect scripts. Tools move to MCP so models can call them. |
| 2026-11-29 | Decisions arrive as briefs | Material questions come with current state, history, explored options, a comparison and next steps. A recommendation is included only when the owner asks in that turn. |
| 2026-11-29 | Concordia is a provider augmentor | Concordia sits on top of the providers and connects plugins (Habena, a personal notes vault, a user's browser) to every provider the same way. It ships no browser of its own; the user connects theirs. |
| 2026-11-29 | No goals feature | Goals stay removed (first removed in `192944e`, 2026-11-11). Adoption comes before new features. |
| 2026-11-29 | iced UI at full parity | The UI is rewritten in iced. The grid renderer is replaced only once every current screen is ported. Order: split the core out of `tui/`, build iced screens, then delete the grid renderer. |
| 2026-11-29 | Design work happens in iced | Colour system, settings explanations, tips and onboarding, and component reuse are designed for the iced UI, with options shown before building. |
| 2026-11-29 | Usable before publicity | The repository is public. Promotion (X and other social campaigns) waits until the app is solid for daily use. |
| 2026-11-29 | Concordia's own code is Rust | Tooling moves to `cargo xtask`. The documentation site moves from Astro to Zola. Provider CLIs written in other languages are outside this rule. |
| 2026-11-29 | Windows first | Linux and macOS support is deferred. |
| 2026-11-29 | Memory stays with the provider | Concordia keeps no memory store and overrides no provider memory setting. |
| 2026-11-29 | No remote lock check for now | An agent can push locked-text changes inside one shell command before Lock's post-command check runs; Lock undoes the local commit but not the push. This needs a deliberate bypass, lands only on a branch, shows in the PR diff and reverts with one commit, so a required CI check (self-hosted runner or paid Actions) is not worth its cost today. Lock's own bugs (shell writes to `.git/lock`, unguarded user-config hook files) are fixed in Lock because they break its published promise. |
| 2026-11-29 | Core split into a `concordia-core` crate | Non-UI modules move to a new `concordia-core` crate without `ratatui` or `crossterm`, so the compiler enforces the boundary. The `concordia` package keeps `tui/`, the binary and its tests, and re-exports the core so existing paths keep working; CI, release and 17 binary-driven tests stay keyed to it. See [core split](core-split.md). |
