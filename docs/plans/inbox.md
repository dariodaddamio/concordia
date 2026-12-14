# Review inbox: design note

Status: proposal, 2026-12-13. Owner decisions that bind this note: build now on the current
renderer; an item is anything an agent wants the owner to look at; the owner replies on the item and
can point at part of it; the answer reaches the asking agent even after its turn ended; captains run
inside Concordia, so the inbox shows only Concordia's own agents; every item has a severity.
Product and taste choices are in [Questions](#questions-for-the-owner) and are not decided here.

## Implemented in the review stack

Ctrl+N includes live entries from every open tab. Opening an entry from another tab switches to the
asking chat. Number keys and clicks select options. Ctrl+Enter submits the reviewed revision.

An inbox answer stays saved until the owning chat or worker accepts it. The destination saves the
item ID with its queue before Concordia records delivery. Dispatch checks the original native
session, account and run. The prompt queue skips replies waiting for their original session.
Delete returns a queued reply to the inbox, where `r` retries it. A finished worker can receive a
reply if its original session can be recovered, including after failure or cancellation. The item
shows what is blocking worker delivery.

`list` returns an `items` page. `status` returns item metadata and a `content` fragment of the
serialized item, with the answer on the first page when it fits. Use `next_offset` to continue and
pass the first status page's `revision` on later requests. Concatenate the fragments before parsing.

GIF playback uses frame delays from the file and maps delays below 20 ms to 100 ms. The decoder
resizes frames and prepares thumbnails before playback. Video items appear while FFmpeg renders
up to eight seconds as a GIF in the background. The system player opens a local copy made from the
validated video. File previews check their saved workspace each time Concordia opens them. Links
use HTTP or HTTPS.

## Item model

All logic lives in `concordia-core` (`inbox` module). The renderer only draws it and maps keys and
mouse to core calls, so the later iced port redoes drawing only.

| Field | Meaning |
| --- | --- |
| `id` | UUID, assigned by Concordia. |
| `project` | Project folder name, from the verified `CONCORDIA_PROJECT_DIR` of the caller. |
| `kind` | `question`, `decision`, `review`, `pr`, `report`, `approval`, `notice`. |
| `severity` | `urgent`, `blocking`, `soon`, `whenever`. Shown as a pill; sorts the list. |
| `title`, `body` | Plain text and Markdown. Everything needed to answer is in the item. |
| `previews` | Up to 8 entries: `text`, `markdown`, `diff` or `image`, each a bounded inline string or a file path inside the project. |
| `links` | Up to 8 labelled links: PR URLs or file paths. Opened on request, never fetched. |
| `options` | Up to 9 numbered answers, each with a label and an optional `recommended` flag. |
| `status` | `open`, `answered`, `delivered`, `dismissed`, `withdrawn`. |
| `asker` | `conversation_id` and `run_id` from the verified caller environment. |
| `answer` | Reply text, chosen option, quoted selections, time. |
| `created`, `updated` | Times. |

Severity meaning, from the owner: Urgent is security or data at risk; Blocking is work stopped until
the owner answers; Soon is the agent using a default until told otherwise; Whenever is taste or
nice-to-have. The tool description repeats these four lines so agents pick consistently.

## Storage

One JSON file per item under `<state root>/inbox/<id>.json`, written with `state_io::write_atomic`,
read with the same size cap and owner checks that `agent_records` uses. Files persist across
restarts and are shared by every Concordia process on the machine. Answered items stay on disk as a
decision log until the owner removes them. Preview images are referenced by path, not copied.
Inbox views and delivery share a per-state-root index. Directory changes trigger a refresh on a
background thread.

## The agent tool

One new action family on the existing `agents` MCP tool would overload it, so the proposal is one
new tool, `inbox`, registered next to `agents` in `mcp.rs` and served by the same `concordia mcp`
process.

| Action | Effect |
| --- | --- |
| `create` | Makes an item. Returns `id`. Caller identity comes from the verified environment; arguments cannot set it. |
| `update` | Changes title, body, severity, previews or options of the caller's own open item. |
| `withdraw` | Marks the caller's item withdrawn, for example when the agent no longer needs the answer. |
| `status` | Returns one of the caller's items with its answer, if any. |
| `list` | Returns the caller's items. |

An agent cannot read another agent's items or any answer not addressed to it.

## How an answer reaches the agent

1. The owner answers in the item view. Core stores the answer and sets `status` to `answered`.
2. Core writes a delivery message for the asker's conversation: the reply, the chosen option, and the
   quoted parts, prefixed with the item title and id so the agent can match it.
3. The chat that owns `asker.conversation_id` takes the message and puts it in its prompt queue. The
   queue already sends a prompt when the current turn ends, so an agent whose turn has ended gets a
   new turn with the answer. If that chat is not open, the message waits in the file and is taken
   when the chat is next opened or restored. Delivery marks the item `delivered`.
4. An agent still mid-turn can call `status` and read the answer without a new turn.

A conversation id that no longer exists leaves the item `answered` and shows "asker gone" in the view.
Concordia never replays a message it could not confirm was queued.

## Views on the current renderer

**List.** Replaces the Ctrl+N picker, with the same key. Rows sorted by severity, then age. Grouped
by project with a header row per project. Each row: severity pill, kind, title, age. Filter by kind
with `f`, by project with `p`; `/` searches titles. The header badge counts open Urgent and Blocking
items.

**Item.** Opens with Enter. Title and pill on top, then body, previews and links, then options and
the reply box. Text, Markdown and diffs reuse the file pane renderers; images use the existing image
painting. Everything scrolls as one column.

**Keys.** Up and Down move; Enter opens; Esc goes back; `1` to `9` choose an option; `r` or typing
focuses the reply; Ctrl+Enter sends; `d` dismisses; `o` opens a link. **Mouse.** Click selects and
opens a row; click an option to choose it; drag over body, preview or diff text to select; a
selection is added to the reply as a quote with the "Quote" key (`q`) or by pressing Enter on the
selection. A region of an image is selected by drag and quoted as its path and pixel box.

## Today's "needs you" items

`needs_you.rs` holds an in-memory queue per process. Its kinds map as: `Question` and `Approval` to
`question` and `approval` (Blocking), `InterruptedRequest` and `PausedQueue` to `notice` (Soon),
`WorkerResult` to `report` (Soon), `SignedOut` to `notice` (Blocking), `IdleNotice` stays a
transient hint and is not stored. Live questions and approvals keep answering through their present
panel; the inbox item mirrors them and closes when they close. Slice E does the move.

## Slices

B core store and tool; C list and item view; D reply, quotes and delivery; E migrate Ctrl+N.
C to E build on B. Items that depend on a question below are marked.

## Questions for the owner

1. **Tool shape.** (a) A new `inbox` tool; (b) extra actions on `agents`. Recommended: (a). `agents`
   already has seven actions and one purpose, starting and controlling workers.
2. **Who may answer.** (a) Only the owner, in Concordia; (b) also another agent, such as the main
   captain, through a second tool action. Recommended: (a) now.
3. **Severity set by.** (a) The asking agent, owner can change it; (b) always the agent. Recommended:
   (a).
4. **Answered items.** (a) Kept as a decision log, searchable; (b) deleted after delivery.
   Recommended: (a), with a clear-all key.
5. **Quote format in the reply to the agent.** (a) Markdown block quote under a "Re:" line; (b)
   structured JSON; (c) both. Recommended: (a); agents read it best.
6. **Header badge.** (a) Counts Urgent and Blocking only; (b) counts all open items. Recommended: (a).
7. **Whenever items.** (a) Listed but never raise a notification; (b) notify like the rest.
   Recommended: (a).
8. **Option keys past nine.** (a) Cap at nine options; (b) allow more with letter keys.
   Recommended: (a).
9. **Not built until answered:** nothing in slices B to E is blocked; the defaults above are used and
   each is one constant or one branch to change.
