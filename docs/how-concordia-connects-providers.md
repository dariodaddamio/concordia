# Provider processes, accounts, sessions and approvals

This page follows one turn from provider selection to process exit. The source of truth is
`crates/concordia-core/src/provider/`; feature names in older design docs are not assumed to exist.

## Executable discovery and account homes

Concordia checks an explicit executable override, safe absolute PATH entries and known install
locations. Grok Build searches for `cursor-agent` before `grok`. The two binaries use
`CONCORDIA_AGENT_BIN` and `CONCORDIA_GROK_BIN` respectively. Automatic discovery skips the
ambiguous `agent` command and rejects binaries found through a project-local PATH entry.
See [executable discovery](../crates/concordia-core/src/provider/mod.rs).

Built-in accounts point at the user's existing provider homes and are discovered without claiming
ownership. `/use add` creates later accounts below `<state>/homes/<account-id>`, records that exact
home, and opens the provider's own visible login command. Codex receives `CODEX_HOME`; Claude
receives `CLAUDE_CONFIG_DIR`. Grok Build uses `cursor-agent login` for the default Cursor-compatible
home and local API-key folders for extra `cursor-agent` accounts. The `grok` executable receives the
selected `GROK_HOME` and uses `grok login`. Source:
[`accounts.rs` (`builtin_accounts`, `list_all_accounts`)](../crates/concordia-core/src/accounts.rs) and
[`connect.rs` (`pick_slot`, `plan_login`, `add_account_with`)](../crates/concordia-core/src/connect.rs).

The built-in Antigravity account uses the shared profile root and its `.gemini/antigravity-cli`
directory. `CONCORDIA_CODEX_HOME_BASE` overrides the shared root for built-in accounts.
agy 1.5.30 advertises no separate account-home option. For added accounts, Concordia sets
`USERPROFILE` on Windows or `HOME` on Unix for agy and enables file-based credential storage.
Tools that agy starts inherit that environment. Cargo and rustup can look for `.cargo` and
`.rustup` in the isolated profile, and npm can miss the real profile's `.npmrc`. The login window
and the user's shell keep their profile. Setting `AO_ANTIGRAVITY_HOME` to a different profile also
applies the isolation to the built-in account.

Only a plain direct child of Concordia's physical `homes` directory, registered as Concordia-owned
and not shared by another account, is eligible for deletion. Duplicate login identity preserves both
homes and registrations. Explicit deletion removes the directory successfully before unregistering it. A personal/built-in home can be hidden or unregistered, never recursively removed by the
account-removal path. Source:
[`connect.rs` (`is_owned_home`, `removable`, `remove_account`)](../crates/concordia-core/src/connect.rs).

## Standard text transports

The normal planners make one argument vector, keep the prompt last and set the selected home in the
environment. `provider::launch::prepare` then decides whether that final prompt is safe as an
argument. A real executable accepts up to 24,000 prompt bytes through argv; a `.cmd`/`.bat` shim
gets only a conservative 4,000-byte ASCII-safe subset. Other prompts use stdin for Codex/Claude or
bypass a known Cursor shim through its adjacent PowerShell script. No prompt becomes a shell string.
Source: [`provider/launch.rs` (`BATCH_ARGV_MAX`, `EXE_ARGV_MAX`, `prompt_needs_stdin`,
`prepare`)](../crates/concordia-core/src/provider/launch.rs).

| Provider | Standard launch | Session binding | Structured output |
| --- | --- | --- | --- |
| Codex | `codex exec --json ... PROMPT` | `resume SESSION` inside `exec` | Codex JSONL |
| Claude | `claude -p --output-format stream-json --verbose ... PROMPT` | `--session-id UUID` on first turn; `--resume SESSION` later | stream-json |
| Grok Build | `cursor-agent --print --output-format stream-json --stream-partial-output ... PROMPT` | `cursor-agent create-chat`, then `--resume CHAT` with the exact ID | stream-json |
| Antigravity | `agy --output-format stream-json -p PROMPT` or `--print=PROMPT` for a leading dash | `--resume ID` from the native conversation | NDJSON events on stdout |

Antigravity print mode takes prompts up to 24,000 UTF-8 bytes, including any context Concordia
adds. Use `/terminal native` for longer prompts or interactive approvals. Concordia reads up to
8 MiB of Antigravity chat metadata. The chat picker reports when the scan reaches its limit.

Exact construction is in
[`provider/codex.rs` (`plan_turn_argv_with`)](../crates/concordia-core/src/provider/codex.rs),
[`provider/claude.rs` (`plan_claude_turn_with`)](../crates/concordia-core/src/provider/claude.rs), and
[`provider/cursor.rs` (`plan_cursor_turn_with`, `create_chat`)](../crates/concordia-core/src/provider/cursor.rs).

Those are the full-capability planner vectors. Concordia caches bounded `--version`/`--help`
probes per binary revision and validates the required current flags. Unsupported interfaces fail
explicitly; there is no plain-text downgrade or permission-flag removal. Unavailable observations
remain unverified and do not rewrite native arguments. Source:
[`provider/compat.rs` (`detect`, `validate_planned`,
`ensure_plan_supported`)](../crates/concordia-core/src/provider/compat.rs).

If `cursor-agent` cannot create an exact chat ID, its standard turn is refused before dispatch. Source:
[`provider/turn.rs` (`run_provider_turn_inner`, Cursor `create_chat` branch)](../crates/concordia-core/src/provider/turn.rs).

## Native interactive transports

`/native ACCOUNT on` saves a transport preference for future tasks. For `cursor-agent`, `on` selects
ACP and `off` selects standard print mode. The `grok` executable always uses ACP. The preference is
bound to provider, account and home and capped at 16 KiB. Source:
[`native_input.rs` (`Mode`, `default_for`, `load`, `command`)](../crates/concordia-core/src/native_input.rs).

These are not silent fallbacks to a different model path:

- **Grok Build via `cursor-agent`** launches `cursor-agent [trust flags] acp`, negotiates protocol 1,
  creates or loads an exact session, sets mode and model, then sends `session/prompt`. Images use ACP. A missing saved session may fall back to standard print mode only
  for a text-only turn; other ACP failures are reported. Source:
  [`provider/turn_acp.rs` (`acp_argv`, `run`)](../crates/concordia-core/src/provider/turn_acp.rs) and
  [`provider/turn.rs` (`run_provider_turn_inner`)](../crates/concordia-core/src/provider/turn.rs).
- **Grok Build via `grok`** launches `grok agent stdio`, authenticates with the advertised cached-token
  method, creates or loads an exact session, passes `mcpServers`, and uses
  `session/set_config_option` for model selection. See the [Grok provider page](provider-grok-build.md).
- **Codex app-server** is version-gated to the qualified `codex-cli 0.166.0`. It verifies that the
  initialized app-server reports the expected `CODEX_HOME`, starts/resumes the exact thread,
  verifies cwd and approval policy, and sends `turn/start`. A transport failure does not start a
  second fallback turn. Source:
  [`provider/turn_appserver.rs` (`run`)](../crates/concordia-core/src/provider/turn_appserver.rs).
- **Claude native stdio** uses the Agent SDK stdio control protocol and is version-gated by
  `turn_claude::SUPPORTED_VERSION`. It carries native permission/question traffic. In the chat
  window each Claude chat keeps one live process: a turn ends at `result` once Claude reports
  `idle`, later messages are written to the same stdin, and Bash, Monitor and agent work started in
  the background keeps running. When Claude reports `running` with no message from you (for
  example after a background task notification), the chat shows that output as a new turn and the
  header counts the running background jobs. The process is closed when the tab closes, the chat's
  account, model, provider, folder or session changes, a turn fails or is cancelled, or Concordia
  quits; the next message then resumes the session in a new process. Delegated workers keep one
  process per turn and wait for tracked background work to settle. Sources:
  [`provider/turn_claude.rs` (`SUPPORTED_VERSION`, `run`, `attach`, `drive`)](../crates/concordia-core/src/provider/turn_claude.rs)
  and [`provider/turn_claude_live.rs` (`checkout`, `checkin`, `status`)](../crates/concordia-core/src/provider/turn_claude_live.rs).

## Trust and approval translation

Trust modes have an ordered local meaning, but providers do not expose the same controls.

| Concordia mode | Codex standard | Claude | Grok Build via `cursor-agent` | Antigravity |
| --- | --- | --- | --- | --- |
| Plan | `--skip-git-repo-check -s read-only` | `--permission-mode plan` | `--mode plan`; ACP sets session mode `plan` | `--mode plan` |
| Ask | same read-only Codex sandbox (Codex exec has no separate plan/ask flag) | `--permission-mode manual` | no extra print flag; ACP uses agent mode and native permission requests | Selected profile's native mode |
| Edit | `--skip-git-repo-check --approve-for-me` | `--permission-mode acceptEdits` | default workspace sandbox; never `--sandbox disabled` | `--mode accept-edits` |
| Full | `--skip-git-repo-check --dangerously-bypass-approvals-and-sandbox` | `--dangerously-skip-permissions` | `--force` | Same permissions as Edit (`--mode accept-edits`) |

The agy 1.5.30 request-review capture allowed a workspace write without an approval event.
Ask print turns use the configured idle notice and keep running until completion or cancellation.
Use `/terminal native` to answer interactive approvals.

Native trust translation reads planner-owned options before stdin/image transport rewriting. It
excludes the final prompt and consumes model/config/session values as data, including `--flag=value`
forms; literal permission flags in a prompt or model value cannot change the selected trust.

The planners are
[`codex::plan_turn_argv_with`](../crates/concordia-core/src/provider/codex.rs),
[`claude::plan_claude_turn_with`](../crates/concordia-core/src/provider/claude.rs), and
[`cursor::plan_cursor_turn_with`](../crates/concordia-core/src/provider/cursor.rs).

Codex app-server derives a native `sandboxPolicy` and `approvalPolicy` from the final enforced
plan. Read-only uses `approvalPolicy: never`; Edit uses workspace-write plus `on-request` and
keeps the user as reviewer; Full uses danger-full-access. Native requests are scoped to the exact
connection/run/attempt before the UI can reply. Source:
[`provider/turn_appserver.rs` (`run`)](../crates/concordia-core/src/provider/turn_appserver.rs) and
[`provider/interaction.rs` (`NativeEnvelope`, `NativeRequest::respond_owned`)](../crates/concordia-core/src/provider/interaction.rs).

A project containing the locked-code policy can lower a requested write-capable turn to read-only
unless a current Harness verification receipt matches the provider, home and policy revision.
Planning then checks that the resulting CLI argv is genuinely read-only before launch. Source:
[`provider/enforcement.rs` (`effective_trust`, `ensure_read_only`)](../crates/concordia-core/src/provider/enforcement.rs)
and [`provider/turn.rs` (`plan_provider_turn`)](../crates/concordia-core/src/provider/turn.rs).

## Images, documents and PDFs

One message has at most four attachments. Each image is at most 4 MiB; UTF-8 documents share a
64 KiB message budget; each PDF is at most 8 MiB and PDFs share a 16 MiB message budget. Imported
files become hash-named snapshots under `<state>/attachments`, so a later source-file edit cannot
silently change a queued attachment. Source:
[`attachments.rs` (`MAX_IMAGES`, `MAX_BYTES`, `Message::validate`,
`import`)](../crates/concordia-core/src/attachments.rs) and
[`attachment_documents.rs` (`MAX_DOCUMENT_BYTES`, `MAX_PDF_BYTES`,
`MAX_PDF_TOTAL_BYTES`)](../crates/concordia-core/src/attachment_documents.rs).

- Codex standard adds repeated `--image PATH` arguments; app-server sends data-URL image blocks.
- Claude standard converts image/document content to stream-json stdin; native stdio uses content
  blocks. Qualified Claude native transport is required for PDFs.
- Grok Build images require ACP and advertised `promptCapabilities.image`.

Source:
[`provider/turn.rs` (`attach_images`, `pdf_message`)](../crates/concordia-core/src/provider/turn.rs),
[`provider/turn_appserver.rs` (`run`)](../crates/concordia-core/src/provider/turn_appserver.rs),
[`provider/turn_claude.rs` (`run`)](../crates/concordia-core/src/provider/turn_claude.rs), and
[`provider/turn_acp.rs` (`run`)](../crates/concordia-core/src/provider/turn_acp.rs).

## Resume and session safety

Native resume occurs only when provider, normalized home and a nonempty explicit session id all
match. Otherwise the session id is cleared. Claude chooses a UUID before its first turn, Cursor ACP
gets the id from `session/new`, Cursor standard attempts `create-chat`, and Codex reads the explicit
thread id from its structured stream/app-server response. Source:
[`context.rs` (`should_attempt_native_resume`, `plan_continuity_capped`)](../crates/concordia-core/src/context.rs),
[`provider/claude.rs` (`plan_claude_turn_with`)](../crates/concordia-core/src/provider/claude.rs), and
[`provider/turn.rs` (`TurnProgress::Session` emission)](../crates/concordia-core/src/provider/turn.rs).

The runner refuses ambiguous convenience forms: Codex `--last`/`--continue`, Claude
`--continue`/`-c` or valueless `--resume`, and Cursor latest-chat `resume`, `--last`, `--continue`
or valueless `--resume`. Source: each provider's `assert_safe_*_argv` function in the planner files
linked above.

## Cancellation, errors and limits

`RunningTurn` holds a cancellation flag, process id, owned child and wake notification. Cancellation
is idempotent. On Windows `kill_process_tree` invokes `taskkill /PID <id> /T /F` as an argument
array, waits up to two seconds, then kills/reaps the direct child; readers also wake immediately.
Only the pid recorded for that turn is targeted. Source:
[`provider/turn.rs` (`RunningTurn`, `kill_process_tree`, `KILL_GRACE`,
`REAP_TIMEOUT`)](../crates/concordia-core/src/provider/turn.rs).

The standard stream keeps at most 12 stderr lines and bounds an individual output line at 1 MiB.
It requires structured JSON objects; malformed output fails the turn rather than becoming an
assistant reply. Structured terminal-failure events are distinct from a nonzero exit code. Source:
[`provider/turn.rs` (`STDERR_KEEP_LINES`, `LINE_MAX`,
`terminal_failure`)](../crates/concordia-core/src/provider/turn.rs).

Native Codex app-server, Cursor ACP and Claude stdio also bound each line at 1 MiB, but
do not impose a cumulative 16 MiB limit on a running turn. Codex's wire reader uses a
backpressured 16-event channel. The shared stderr reader retains the same 12-line tail.
Application progress and worker event queues each hold at most 64 events and await consumers;
cancellation remains available while blocked. Visible turn/worker text is capped at 4 MiB,
and tool views retain up to 256 cards with 64 KiB details. Explicit omission markers point back
to original native records. Native interactions and artifact payloads remain exact. These are
per-boundary budgets, not a small total-process-memory guarantee or source-availability promise.
Bounded source-history replay and context-capture operations keep their separate read budgets.

`provider::failure::classify_failure` prefers structured provider error codes, then bounded stderr
and result text, and distinguishes usage exhaustion, server overload/capacity, context exhaustion,
authentication and ordinary failure. The TUI pauses queued work, preserves the unfinished request,
and stops automatic continuation for cancellation, uncertain tool completion or storage failure.
Recognized context exhaustion permits one fresh-session rollover with exact-source pointers;
usage-limit account/model handoff is manual by default. Source:
[`provider/failure.rs` (`classify_failure`)](../crates/concordia-core/src/provider/failure.rs) and
[`tui/continuation.rs` (`prepare_usage_continuation`, `resume_deferred_usage`,
`continue_usage`)](../crates/concordia/src/tui/continuation.rs).

Same-provider automatic account rotation is separately opt-in and also requires recorded
provider-specific terms acceptance. Automatic targets are bounded by tried account/model pairs and
a per-account daily cap. Source:
[`tui/continuation.rs` (`continuation_route_inputs`)](../crates/concordia/src/tui/continuation.rs),
[`store.rs` (`same_provider_automatic`, `same_provider_terms_accepted`,
`automatic_handoff_allowed`)](../crates/concordia-core/src/store.rs), and
[`config.rs` (`Continuation`)](../crates/concordia-core/src/config.rs).
OpenCode is available as an ACP provider. See [the opencode provider page](provider-opencode.md) for its confirmed native contract.

Claude Code also accepts a user-owned base-URL profile. Concordia forwards `ANTHROPIC_BASE_URL`, `ANTHROPIC_DEFAULT_OPUS_MODEL`, `ANTHROPIC_DEFAULT_SONNET_MODEL`, and `ANTHROPIC_DEFAULT_HAIKU_MODEL` from the user's environment or selected Claude `settings.json` `env` object. Concordia never stores `ANTHROPIC_API_KEY` or any other token. DeepSeek, Moonshot Kimi, and z.ai GLM are examples of services that document Claude-compatible endpoints. Check each service's current instructions before use. Do not add a `/v1` suffix unless that service explicitly requires it. Remove a leftover `ANTHROPIC_API_KEY` when it conflicts with the selected base URL.
