# Decision brief: plugin model and the locked-code gate

Status: decided on 2026-11-29 against the owner's decision criteria: option 1 (drop the gate),
with provider hooks as a plugin part. Outcomes are in the [decision register](decisions.md).

## Question

Concordia is a provider augmentor that connects plugins to every provider. The proposal was that a
plugin is only standard parts: MCP servers, skills and a settings schema, with the harness's custom
connect and verify scripts dropped. The audit found one capability those parts cannot replace.

## Current state

| Area | What exists | Evidence |
| --- | --- | --- |
| Harness module | 10 files, about 162 KB. It parses manifests, runs connect and verify scripts per account and project, declares user-run tools, holds pinned decisions, and links skills. | `crates/concordia/src/harness/` |
| Locked-code gate | In a project with `docs/quality/locked-code.json`, every write-capable turn is forced to read-only Plan mode. The only way to open it is a harness verify receipt reporting `denied-live-probe`. | `provider/enforcement.rs:150-301`, `harness/verify.rs:48-162`, `provider/turn.rs:280-293` |
| Gate contract | Concordia requires `policyRevision` (the SHA-256 of `locked-code.json`). Habena reports `lockRevision` (the SHA-256 of `.locks/files.json`) and is migrating away from `locked-code.json`. The receipt can never match, so the gate cannot open today. Concordia also times commands out at 60 s, while Habena's live probe defaults to 240 s. | `harness/verify.rs:96-142`, `harness/run.rs:19`, Habena `enforce.ts:521-633`, `lock.ts:222-240` |
| Habena connect | Read-only. It reports whether hooks are installed and never writes the provider home. | Habena `connect.ts:57-60` |
| Habena enforcement | Hooks for Claude, Codex and Cursor, native Lock handlers and Codex hook trust are installed by `habena home install`, which Concordia never calls. They block protected and LOCKED edits, secret reads, direct PR creation and workflow runs, and they enforce the completion gates. They do not block raw `git push`. | Habena `home.ts:480-608`, `hook.ts`, `delivery-policy.mjs:9-13` |
| Claude home path | Concordia uses its isolated Claude home as `CLAUDE_CONFIG_DIR`. Habena connect and home install look for `<home>/.claude/settings.json`, so a Concordia-owned Claude home probably reads as "hooks missing". This was inferred from the code and not run. | `provider/claude.rs:120-124`, Habena `connect.ts:22,74` |
| Grok Build, opencode | Outside the harness. In a locked-code project their turns are always read-only, and Habena does not support them. | `harness/mod.rs:191-194` |
| Other users | No other harness manifest was found. | Searched Concordia, Habena and the owner's other local projects |
| Shared code | Managed Git in `managed_workspaces.rs:218` reuses the harness command runner. It must move, not be deleted. | `managed_workspaces.rs:218` |

What the standard parts already cover: tools become MCP (which also makes them callable by the
model, where today the user runs them), skill linking already exists, and environment variables
and status move into settings and the UI.

What they cannot cover: the gate receipt, provider hook registration, Codex hook trust, the
enforcement those hooks carry, and pinned decisions injected verbatim (a skill is loaded on
demand, which is not a guaranteed prefix; Habena does not use pins).

Not inspected: the `connections.rs` v1 to v2 migration, `tui/integrations.rs`, Habena `sync`, and
other repositories on `D:\` for `concordia-manifest` programs. Nothing was run end to end.

## History

- The harness and gate were built so that Concordia would refuse writes unless a live probe proved
  the provider refuses protected edits.
- The owner decided on 2026-11-29 that Concordia is a provider augmentor and that its own code is
  Rust. A plugin made of standard parts was proposed the same day.

## Options for the gate

| | Option 1: drop the gate | Option 2: keep the gate as a plugin capability | Option 3: Concordia owns the probe |
| --- | --- | --- | --- |
| What it means | Plugins are MCP, skills and settings only. Concordia stops gating turns. Enforcement belongs entirely to Habena's own hooks in the provider. | Plugins are standard parts, plus one optional "enforcement proof" command. Concordia keeps the gate and receipt. The contract is repaired: revision field, timeout and Claude home path. | Plugins are standard parts only. Concordia runs the live probe itself for each provider, with no plugin script. |
| For users | One simple plugin model. Grok and opencode are never forced read-only. Locked projects get no extra guarantee from Concordia. | Locked projects keep a fail-closed guarantee once the contract works. Plugins can run one kind of script. | The guarantee is kept with no plugin scripts. |
| For you | Delete the gate, the receipts and verify; the least code. | Fix a contract that has never worked, and keep a script runner and receipt store. | Concordia must understand Lock and each provider's refusal behaviour; the most code, and coupled to Habena's Lock semantics. |
| Risk | A provider without Habena's hooks edits locked code with nothing stopping it, though that is already true today because the gate cannot open. | Probes take minutes and call real models; the receipt goes stale whenever the lock file changes. | Probe logic has to track changes in each provider CLI. |

## Next steps

- Option 1: remove `provider/enforcement.rs` gating and `harness/verify.rs`, move the command runner
  out of `harness/`, and define the plugin manifest (MCP, skills, settings). Habena documents that
  enforcement comes from `habena home install`.
- Option 2: align the receipt with Habena's `lockRevision`, raise the timeout, fix the Claude home
  path and prove one live receipt per provider, then define the manifest with an optional proof
  command.
- Option 3: design Concordia's own probe per provider, then the manifest.

Follow-up decision for every option: whether provider hooks become a fourth plugin part that
Concordia installs into its isolated homes. Today Habena installs them itself, and it is not
verified whether they reach Concordia's isolated homes.
