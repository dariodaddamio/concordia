# Providers

Provider protocols, account ownership, permissions, and capabilities belong at the
[adapter boundary](../../packages/provider-core/src/server/ProviderAdapter.ts). Orchestration and
clients read declared capabilities, never provider names.

## Identity and integration shape

- **App IDs are primary; provider IDs are refs.** Never match native provider IDs globally without
  provider/session/thread scope, and never let child provider turn completions close a parent run.
- **Route by provider instance, not driver kind.** Session state, catalogs, and credentials belong
  to a provider instance so two accounts on the same driver cannot share mutable state. Strip
  ambient credentials the instance did not configure.
- **Strict ACP compliance for non-first-party agents.** Generic
  [ACP Registry](../user/providers-acp.md) and local ACP commands follow the ACP specification
  strictly—never deviate from the spec or add agent-id checks, vendor extensions, or
  driver-specific workarounds in the shared ACP adapter for non-first-party agents. If an upstream
  ACP agent deviates from or lacks part of the spec, let orchestration degrade through capabilities
  rather than special-casing it here. Dedicated ACP flavors (over `packages/provider-acp`) are
  reserved for first-party drivers that need behavior outside the ACP spec; native
  `ProviderAdapter` adapters are only for non-ACP protocols.
- **Package boundaries.** Providers live in `packages/provider-<name>` (see
  [Pi](../../packages/provider-pi) as reference). Server code imports only
  `@concordia/provider-core/server/*`, contracts, and shared, reaching host capabilities through
  `ProviderHost` rather than `apps/server`. Client definitions (`./client`) must stay browser- and
  React Native-safe.

## Choose the integration shape

The generic ACP integration excludes per-agent branches, private vendor RPC or HTTP calls, and
readers for a vendor CLI's credentials or history. A dedicated driver requires a maintainer's
explicit decision to own that integration. Existing exceptions establish no precedent.

Decline workarounds for agents that violate the ACP spec and ask the author to file an issue with
the agent's maintainer, including a minimal protocol transcript and the relevant spec section.
Missing portable capabilities belong upstream in ACP. Vendor-neutral primitives, including shared
ACP text generation and user-hosted HTTP quota sources, are welcome.

A misleading permission guarantee in Concordia is a Concordia bug. Correct the shared behavior so the capability
and permission claims match what the protocol can enforce.

## Honest capabilities and permissions

- **Declare only what the provider actually supports.** Turn off fork, rollback, steering, or
  subagent capabilities the provider lacks so orchestration degrades cleanly (for example, portable
  context handoff for forks). A capability left enabled that fails at runtime is a bug.
- **Short texts never change provider on their own.** Until the person chooses a text generation
  model, the chat's account writes them, because its company already has the chat. A cheap default in
  `DEFAULT_TEXT_GENERATION_MODEL_BY_PROVIDER` must stay with that company, and an agent whose accounts
  reach many companies belongs in `MULTI_COMPANY_DRIVERS`
  ([accountTextModel.ts](../../packages/shared/src/accountTextModel.ts)). Do not add a fallback to
  another account: fail, and let the caller use what works without a model.
- **A text nobody asked for may never add to a bill.** The brief for a fresh session is written on
  Concordia's own initiative, so it needs an account that says its plan covers everything
  (`paidByPlan`), even when the person chose the model. No switch waits for it either: the handoff
  takes what is stored at that moment, because a slow or failed model must not hold up a message.
  Without an explicit selection, use the small model on the chat's account. The brief shares the
  release map's byte cap. The renderer reduces the index and older turns before cutting the
  brief, and gives the owner's exact messages priority over all three.
- **When a brief is due before a break mirrors when the break ends the session.** `quietBriefDue` in
  the brief service and `readContextFull` in turn start ask the same questions at different times. A
  condition added to one alone pays for briefs nobody gets, or loses them.
- **Command output reaches the brief's writer only through `redactCommandText`,** which runs before
  the text is cut, so that a cut cannot split a key into something the patterns miss. Output is also
  foreign text: it is labelled as such, and the prompt takes no rule or decision from it.
- **Never emulate missing permission modes.** Expose only modes the provider enforces natively; do
  not fake a mode by auto-answering approvals in Concordia. Unoffered stored modes fall back to Supervised.
  Pass native approval and question option IDs through unchanged, and ensure every request can be
  declined.
- **Turn native compaction off only where the switch stays in the session.** Chats go on in fresh
  sessions between turns, so an adapter honors `disableAutoCompaction` when it can do so for that
  session or server alone, and a turn that then runs out of context must fail with a message
  `isContextOverflowMessage` knows, or it is never sent again. Pi's own switch writes the user's
  global settings, so our extension cancels its compactions instead. Codex caps its limit at 90% of
  the window, so there we only put it off. The setting's text, the guide and
  `unaskedCompactionLabels` name who honors it; keep them in step.
- **Only a person's `/compact` runs while fresh sessions are on.** Shipped clients still send their
  own before a message, so the server decides by who asked, and drops or refuses the rest. A check
  in a client would miss the CLI, agents and schedules.
- **Hide plan mode unless it produces proposed-plan cards.**
- **Startup phases come from real signals.** An adapter reports the step a starting turn is on as
  `startupPhase` on its provider session, and only when the protocol says so: a notification or an
  awaited request with one meaning, never a timer. Clear it the moment the provider can be doing
  something else. Clients show it until the run's first output. A session that serves several
  threads names the one it describes with `startupPhaseThreadId`.
  Before a turn opens, even before the server has the send, clients show "Starting" only when the
  session is not live or reports a phase. A live session with no process reports `launch` while no
  turn is open; an open turn, even one being stopped, would read it as starting.
  Nothing an adapter emits during `openSession` is visible, because the session is not attached yet.
  Turn start republishes `runtime.providerSession`, so a phase that spans it must be on that record.
- **Starting while the user types is opted into per driver**, with `startsBeforeMessage`, and only after
  the real provider was watched: until the send, nothing may reach a model or use up an allowance.
  Claude opens its whole process, which connects to its provider before the first prompt but sends
  no message, so opting in rules out model use, not network traffic. Codex opens only the
  app-server, because loading a thread into it lets Codex warm the model connection by itself. The
  managed Codex, Cursor, OpenCode, Pi, Muse and every ACP agent start with the message, as nobody has
  checked them. ACP promises nothing about what `session/load` costs, so the shared adapter cannot
  opt in for its agents.
- **An agent nobody has open ends sooner, if typing brings it back.** Each Claude chat has a process
  of its own, so ten finished chats held ten of them. `unviewedIdleTimeoutMs` shortens the wait only
  for a session without a viewer. What keeps a session for its work is asked the same way in both
  cases, and never more often than before, because on Windows each question starts programs.
- **Reject conversation rollback before touching files** when the provider cannot roll back its
  conversation (see [checkpoints](./01_architecture.md#turn-completion-and-checkpoints)).

## Process, setup, and security boundaries

- **What a person can see stays, helpers go.** On Windows a program an agent started in its own
  window outlives the agent, however the agent ends; everything else the agent started ends with it.
  The window decides because it is the one sign a person shares with us: a detached process or a
  headless browser looks the same to Windows whether it was meant to stay or was forgotten. A tree
  kill cannot make that choice, so an agent held in a job must end through `AgentScope.stop`, never
  by a route of its own. Node's own job would still end those programs with the server, so shutdown
  has to run to its end: ask a Windows server to stop before killing it. Prove changes with
  [`check-windows-cleanup.ts`](../../scripts/dev/check-windows-cleanup.ts), which needs Windows.
  Linux has no such exception: a systemd scope ends everything started inside it.
- **One absolute path per account folder.** Sign-in, sign-out, chats and terminals each run in a
  different directory, so a relative `CLAUDE_CONFIG_DIR` or `CODEX_HOME` would name a different
  login in each. Resolve it against the server once, and give the checks and the command that path.
- **A folder's name proves nothing.** Signing an added account out removes the login in its folder,
  so the server does it only where its own record says it made that folder for that account. Without
  a record it refuses; do not infer one from the path.
- **A sign-in belongs to a window, not to a session.** Tabs share a session, and the flow id lets
  whoever holds it answer or cancel. Confirming an account takes the same lock as signing in and
  out, and names the finished sign-in it is for.
- **Trust in a hook comes from a person and is read back from the provider.** Codex skips a hook
  until its config names the hash of that exact definition. Concordia saves the hash the person was
  shown, never the one on disk at that moment, so a hook swapped in between stays skipped. It goes
  through Codex's app server, not into `config.toml`, and the screen reports what a new Codex says
  afterwards. No MCP tool or scheduled task reaches it: an agent could lift its own restrictions.
  A running Codex keeps the hooks it started with, so its sessions restart before their next turn.
- **What a person trusts is all on screen.** Every field that changes Codex's hash belongs in
  `ProviderHook` and in the hook list. One that Codex hashes but does not return, such as the input of
  an MCP tool hook, makes the hook impossible to trust from Concordia. The hash is also part of what
  puts two accounts on one review, so a field added by a later Codex cannot hide a difference.
- **A rules program's `home install` writes to every home it finds.** For one account it gets an empty home that
  is removed afterwards. Never run it against the user's own home from an account's card.
- **An account folder is removed only by a move that can be undone.** Clients name a found folder by
  id, never by path, and the server looks it up again for every action. Windows deletes for good
  without an error when a folder does not fit the recycle bin, so ask the shell first and never fall
  back to deleting. When it cannot be told whether a program uses the folder, or whether another
  account links into it, it stays.
- **Looking at found accounts starts no provider command.** `claude auth status` and the Codex app
  server write files into the folder they are asked about, which may belong to another program. Only
  a person's request runs them there.
- **Only a named account limit moves a chat to another account.** An adapter sets `accountLimit` on a
  failure when the provider reported the spent allowance in a structured field. The `usage_limit`
  class is wider: it also covers a bare 429, a gateway's cooldown and limits read from text, and
  those must never spend another account. A provider without such a field sets nothing, and its
  chats wait as before.
- **A chat moves by itself only to an account that its provider says costs nothing extra.** The
  driver sets `auth.billing` and `usageLimits.extraUsage`, and silence counts as paid by use. The
  account is read again right before the move, because extra usage can be turned on at any time. A
  person's order does not lift this rule; only picking the account for one chat does.
- **Stand-ins follow model families, not versions.** No catalog names a strength that both providers
  share, so [`modelStandIns.ts`](../../packages/shared/src/modelStandIns.ts) holds the one table. The
  settings, the menu in the chat and the server all read it, so what is shown is what happens.
- **A switch is a server command, not a client action.** The worker decides from stored failures, so
  a restart or a closed window loses nothing, and the command checks the chat again under its lock.
  It goes through the ordinary message dispatch and handoff; do not add a second path for it.
- **An account's role is a rule the server enforces, or it is not a rule.** `accountRoles.ts` in
  shared is the one list of what a role can do. A person's own choice is the only way across roles:
  automatic switching, waiting and going back compare roles each time, and a chat that waits keeps
  its role and provider, because removing the account deletes both. The account of a tool call is
  the one its session was started for. Native subagents, the shell and the CLI are out of reach, so
  do not describe a role as a sandbox.
- **A launch never parks behind a used-up account.** A delegated run whose account is known to be out
  ends before its start with the failure a provider's refusal would leave, so switching, waiting,
  stopping and restart recovery stay one mechanism. Only holds of about a minute wait silently.
  That run still owes its first try: its parent's task stays open, it resumes whatever the
  auto-resume setting says, and it sends the original message, because no account has read it.
- **Health checks must stay passive.** Background status and model probes must never open a session
  that starts MCP servers, runs hooks, or launches a login flow. Reserve heavier probes for explicit
  refresh or setup.
- **Updates run only through a provably owning installer.** Prove ownership from the resolved
  executable path (or use a self-updater that checks its own install); leave ambiguous, pinned, or
  read-only installs (such as Nix) manual-only.
- **Attachments stay outside the project workspace.** Never copy uploads into the project tree to
  bypass a provider's sandbox or approval rules.
- **Concordia MCP tools.** Inject the thread's authenticated MCP server so agents can reach Concordia tools, and
  keep turns working if that server is unreachable.

## Model manifest

The bundled [`model-manifest.json`](../../apps/server/src/provider/model-manifest.json) enables
offline startup while remote fetches from `main` update metadata between releases. A bundled
manifest outranks the cached remote copy by `updatedAt`, so **bump `updatedAt` on every edit**.
Declare broken-version minimums in the manifest policy rather than as driver constants. A Claude
release that Claude Code reports, newer than every manifest model of its family, runs with that
newest sibling's profile until the manifest names it, so the manifest refines new Claude models
rather than gating them. Test catalog
and adapter semantics with synthetic model names so adding a model never requires duplicating config
in tests.

## Cross-provider traps and testing

Prove adapter behavior with replay fixtures recorded from the real provider and replayed through the
real orchestrator, adapter, and projections. Hand-written protocol frames guess at wire behavior; use
unit tests for pure logic and failure paths a real provider cannot trigger on demand. Drive new
adapter tests through `@concordia/provider-testing/adapterHarness`, wire every `ProviderAdapter`
into `@concordia/provider-testing/adapterContract` for shared lifecycle and fault conformance, and
reuse `@concordia/provider-acp/testing` (`makeAcpContractDriver`, `AcpScript`) across ACP flavors
instead of copying runtime stubs or JSON-RPC frame builders.

Traps that have broken multiple adapters:

- **Lazy config advertisement.** Providers often advertise options only after a session opens or a
  model runs. Wait for advertisement before applying settings, and skip unoffered stored options
  rather than failing.
- **`"Default"` is a sentinel, not a model ID.** Never send it to a provider; clear or reset the
  session's model selection instead.
- **Early Stop.** Cancelling before the provider registers the prompt can be ignored or strand a
  session. Gate cancellation on the provider's turn-started signal.
- **Work outliving a turn.** Background tasks, subagents, and provider-initiated continuations can
  report after Concordia's turn settles. Route subagent updates by subagent (not active run), request
  continuations when needed, and report pending background work so idle cleanup does not kill the
  session.
- **Terminal settlement.** Every terminal path (completion, Stop, provider error, process exit) must
  settle open tool calls, subagents, and pending requests.
- **Usage limits.** Classify quota/rate-limit errors as `usage_limit` (with reset time when
  available) rather than generic failures.
- **Symlinked workspaces.** Test symlinked paths (such as macOS `/tmp`); providers that compare
  canonical paths break if cwd handling disagrees.
