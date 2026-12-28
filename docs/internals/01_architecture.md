# Architecture

Concordia keeps execution in the environment that owns the workspace. Web, desktop, and mobile
clients control it over authenticated RPC. A remote client must never substitute its own filesystem,
provider credentials, or machine state for the environment's. The desktop app bundles a server,
but its renderer follows the same boundary.

## Ownership boundaries

- **Server (`apps/server`).** Owns provider processes, terminals, Git, checkpoints, durable state,
  and project files.
- **Client runtime (`packages/client-runtime`).** Owns shared connection management and domain
  state across web, desktop, and mobile so reconnect and multi-environment behavior do not diverge.
  Clients supply platform services and UI. See [connection runtime](./09_connection-runtime.md) and
  [remote environments](./05_remote.md).
- **Contracts (`packages/contracts`).** The typed wire boundary between independently versioned
  clients and servers. Subscriptions send only the state a client needs. Authentication of a socket
  does not authorize every method on it; see [environment auth](./04_environment-auth.md).
- **Providers (`packages/provider-*`).** Provider-specific protocols and quirks stay behind an
  adapter. Orchestration and clients read capabilities, never provider names. See
  [providers](./03_providers.md).

## Settings ownership

Client preferences live in the current client; environment defaults and project overrides live on
their owning server. An unavailable settings target must never fall back to another environment.
**All environments** is an explicit bulk edit of currently connected servers, not a durable global
default or sync promise.

## Durable intent and side effects

Orchestration state is decided as events, and persisted projections are the source of truth once
applied. The [orchestrator](../../apps/server/src/orchestration-v2/Orchestrator.ts) serializes
commands and decides events without doing I/O.
[EventSink](../../apps/server/src/orchestration-v2/EventSink.ts) commits events, persisted
projections, command receipts, and outbox effects in one database transaction, then notifies
subscribers.

The [effect worker](../../apps/server/src/orchestration-v2/EffectWorker.ts) runs side effects after
commit and feeds results back as commands. A command acknowledgement therefore means intent
committed, not that provider, checkpoint, or follow-up work finished. Never put external I/O in
command decisions or the database transaction. Effects tied to a lost provider process are retired
on recovery rather than replayed. Effects run in separate worker lanes by kind so a hung provider
call cannot hold up a Stop or cleanup, but one thread's effects still run in order across lanes.

The event log retains only a bounded replay window, so projections cannot be rebuilt from scratch
from the log. Retained events must remain decodable across upgrades: schema changes affect stored
history at startup, not just live RPC traffic.

## Turn completion and checkpoints

A provider turn ending and follow-up work settling (checkpoints, diffs, PR sync) are separate
milestones. Late finalization must not keep the client showing provider work as active or extend
recorded provider duration.

A run is `completed` when its provider turn ends; the turn-end checkpoint is captured afterwards as
an outbox effect, ordered behind the thread's earlier effects. Until that capture commits, readers treat the missing
checkpoint as pending, and command decisions still see the run as `waiting`, so steers, queued
turns, rollback and restore line up behind the capture.

Checkpoints use hidden Git refs so workspace snapshots never add commits to the user's branch.
Reverting a checkpoint must coordinate workspace state with the provider conversation: if the
provider cannot roll back its conversation, reject the revert before touching the filesystem.

Thread settlement is server-owned. Clients render persisted settlement state rather than deriving it
from local clocks or PR caches.

## Import from T3 Code

[`T3CodeImport`](../../apps/server/src/t3CodeImport/T3CodeImport.ts) copies from the upstream app,
which is often running, and changes nothing there. These rules are easy to undo by accident:

- **SQLite never opens T3 Code's database.** Even a read-only connection takes shared-memory locks
  that hold back its checkpoints, and can create `-shm` and `-wal` files in its folder. The files
  are read as plain bytes instead, the main file first and the WAL second. A checkpoint writes to
  the main file only pages whose newest version is in the WAL, so replaying the copied WAL repairs
  whatever changed during the copy. That fails only when the WAL restarts meanwhile, which gives
  its header new salts: an unchanged header proves the copy, a changed one means trying again.
  Without a WAL the main file is read twice and compared.
- **Migrations, crash recovery and transcript import run on the copy.** Its layers are the server's
  own, so they are built with `local: true`. Sharing the server's instances would write into the
  live database.
- **Imported chats keep their ids.** T3 Code derives its checkpoint refs from the same ids in the
  same Git repository, so Concordia keeps its own under `refs/concordia`. It reads `refs/t3` and
  never writes or deletes there.
- **Nothing in the copy may start work.** Queued runs come over held, and armed resumes, unread
  agent results and open sessions are ended, because T3 Code still has them and would do the same
  work.
- **The database commit is last.** Files and settings go first with a journal that takes them back,
  also at the next start after a crash.
- **Settings are copied from a list.** A new setting stays behind until someone decides that it
  holds no login and does not make Concordia act on T3 Code's folders.
- **Imported chats still point at T3 Code's worktrees.** T3 Code may use them, so Concordia's
  worktree removal refuses any path in there.

## Desktop process isolation

Native modules never load on the Electron main process startup path. Native capabilities that can
crash or stall (such as accessibility or window-capture helpers) run in isolated child processes or
workers with deadlines, never as top-level imports in main.

See the [glossary](./00_glossary.md) for shared terms and the
[development runbook](../operations/00_development.md) for setup and checks.
