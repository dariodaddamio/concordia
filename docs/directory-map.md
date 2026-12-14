# Directory map

Concordia is a Cargo workspace with one product crate. This map describes repository ownership;
provider account data and runtime records live outside it. There is no JavaScript app workspace.

## Tree

| Path | Purpose | Notes |
| --- | --- | --- |
| `crates/concordia/src` | Product, CLI and local coordination | [Architecture](architecture.md) identifies module owners |
| `crates/concordia/src/provider` | Native transport, launch and structured event adapters | Native authentication/approvals remain authoritative |
| `crates/concordia/src/native_history.rs` | Bounded provider-history discovery and reads | Explicit provider/account/session identity; no provider-home writes |
| `crates/concordia-core/src/inbox.rs` | Review inbox items, store and the `inbox` MCP tool | Caller identity from the verified environment; bounded, redacted files |
| `crates/concordia/src/agent_records.rs` | Durable delegated-agent identity and lifecycle records | Exact parent/workspace/run binding; bounded, redacted state |
| `crates/concordia/src/mcp` | Local MCP proxy transports | Stdio and HTTP/SSE bounds; Windows HTTPS uses WinHTTP |
| `crates/concordia/src/tui` | Shared ratatui UI, native window, input and conversation state, including the grouped Agents view | Each conversation tab retains its own App; provider-run rows remain read-only |
| `crates/concordia/src/tui/inbox_ui.rs` | Review inbox list and item views, key and mouse use | Drawing only; item logic, filters and delivery live in `concordia-core` `inbox` |
| `crates/concordia/src/tui/update_ui.rs` | Update progress and diagnostic presentation | Reads the bounded job snapshot; execution stays in `update.rs` and `release.rs` |
| `crates/concordia/src/harness` | Local setup, shared project connections and verification | Native consent stays provider-owned |
| `crates/concordia/assets` | Bundled artwork, icon and model catalog | Asset provenance is recorded beside the files |
| `crates/concordia/tests` | Integration, fixture and opt-in live checks | Support executables are never installed |
| `fixtures/control-plane` | Synthetic transport fixtures | No credentials or personal session data |
| `scripts` | Cargo/PowerShell verification, install and release tooling | Run only the checks applicable to the task |
| `docs` | Current product, operation and architecture references | Start with [PLAN.md](../PLAN.md) and [how it works](how-concordia-works.md) |
| `docs/quality` | Scoped audits and qualifications | Current checks and Git history pointers are in [verification](e2e-status.md) |
| `docs/plans` | Proposed work and acceptance criteria | Backlog, not shipped feature status |
| `docs/archive` | Superseded strategy, campaign and dated records | Historical context only; not current status |
| `docs/agent` | Harness process metadata | Retired task journals are preserved in Git checkpoint `6fea4a9` |
| `packaging` | Windows distribution metadata/templates | Publication remains owner-controlled |
| `skills` | Concordia-owned integration instructions | Separate from provider-native skill stores |
| `vendor/crossterm` | Patched terminal dependency | Not unused just because it is vendored |
| `.github` | Repository workflows | Local checks and remote qualification are distinct |
| `.cursor` | Project rules and host workflow support | Does not add a runtime/package-manager dependency |

`target`, generated artifacts, provider homes, caches and personal recovery data are not source
ownership directories. Keep module moves and this map synchronized; do not create placeholder
folders or remove active work merely to reduce the directory count.
