# Concordia: where it is, where it is going

One page for the owner. Status as of 2026-12-12. Settled decisions are in the
[decision register](decisions.md); the refactor detail is in [core split](core-split.md).
Sections 2 to 4 are a draft: nothing in them is decided until the owner answers.

## 1. Where Concordia is today

Concordia is a Windows desktop app (a native window that draws a character grid, plus a terminal
mode) that runs Claude, Codex, Cursor, Grok and opencode through their own command-line tools, with
one chat UI, shared accounts and usage, and plugins on top. Installed build: 0.0.4.

### Frontend refactor: stage

The plan (decided 2026-11-29) has three steps: split the logic out of the UI code, build the new
UI in iced screen by screen, then delete the current grid renderer.

| Step | State |
| --- | --- |
| Split, slices 1, 2, 3a, 3b, 3c | Done and merged (#209 to #215). Logic outside the UI lives in `concordia-core`; drawing no longer changes app state. |
| Split, slice 3d (input becomes semantic actions) | Not started. Planned as 6 worker-sized parts (pickers, composer, navigation, Home, panes, questions). |
| Split, slice 3e (app state moves into the core) | Not started. Planned as 4 parts. Needs 3d first. |
| iced UI | Not started. No iced screen exists. The owner picks the first screen and approves 2 or 3 visual options before any is built. |
| Delete the grid renderer | After every screen is ported. |

So: 5 of 7 split slices are done, nothing is in progress, and the visible UI is still entirely the
old renderer. Since 2026-12-11 the work has gone into making the current UI usable (model
switching, `/fast`, colour, click-through failures, flaky tests), not into the refactor.

### What works today

| Need | Works today | Does not exist |
| --- | --- | --- |
| See what agents are doing | Agents view (Ctrl+G): a tree of the agents a chat started, with status, task and elapsed time; Enter shows provider, model, account and recent activity. A worker strip in the chat. Usage meters per account on Home and in `/usage`. A local output feed (`concordia feed`). | Agents started outside Concordia are invisible (on 2026-12-12 every captain ran from Claude Code and the provider CLIs). No view across projects. No machine load (CPU, memory, running builds). |
| Control a captain | A captain is an ordinary chat using the `orchestrator` role. You can type to it, queue a message, stop its turn (Esc), answer its questions with number keys, and change its model, effort, account and permission mode. Agents can start, check, cancel and follow up their own children through the `agents` tool. | The owner cannot stop, redirect or resume one child agent from the Agents view. No budget or load limits per captain. No pause-everything control. No way to see or edit a captain's standing instructions in the UI. |
| Review work | A "needs you" list (Ctrl+N) and a header badge for questions and approvals inside this Concordia. File panes with preview. Edit cards in the transcript. `/worktree review` and `integrate` for managed Git workspaces. | No inbox of things to look at. Screenshots, PR links, reports and decisions live in files (`D:\dev\BOARD.md`, captain notes) that the owner opens by hand. Nothing is collected across projects. No one-key approve or reject of a piece of work. |

The "works today" column is from the docs and source, not a fresh click-through of each item.

## 2. Product vision (draft)

From the owner (2026-12-11 and 2026-12-12): Concordia should be a usable tool "better than Claude
desktop, Claude Code, Codex"; captains move into it once it is usable; it is "the tool that does
this bringing up to me, and space for orchestrating and seeing what agents are doing etc, with full
control over captain"; the owner will never open design docs and wants what they must look at
brought to them in one place, as part of Concordia; it is "the primary way I'll be working".

Concordia is the owner's one window onto all agent work, in three parts. Lines ending in a
question mark are inferences, not the owner's words.

**A review inbox.** Agents bring work to the owner instead of the owner opening files.
- Each item is one thing to look at or decide: a question with options, a set of screenshots, a
  PR, a report, a blocked step.
- Each item shows a preview in place, a link to the real thing, and its answers as single keys.
- Is the inbox one list across all projects, with a project filter?
- Do answered items stay as a searchable decision log, replacing today's decision register and
  board?
- Can approving an item make Concordia do the follow-up itself, such as merging the PR?

**An orchestration view.** The owner sees and steers every agent.
- Who is running, in which project, on what task, started by whom, for how long.
- Usage per account and the load on the machine.
- Stop, redirect and resume for each agent.
- Does this include agents that were not started from Concordia, such as a Claude Code session in
  a terminal?
- Should Concordia enforce the machine limits itself (at most N heavy jobs), instead of agents
  following a written rule? The PC was overloaded twice on 2026-12-12.

**A fully controllable captain.**
- The owner talks to one captain; that captain runs track captains and workers.
- Does "full control" mean: see its plan and standing instructions, change them, pause or stop
  any part of its tree, set which accounts and models it may use, and cap what it may spend?
- Is the captain a built-in Concordia feature, or does it stay a chat with a role, with a plugin
  (Habena) supplying the rules?

### North-star scenario: a multi-project day, run entirely inside Concordia

The owner (2026-12-12): "eventually this entire ordeal is done flawlessly through concordia. i
think a demo of that would be super sick to post on x/linkedin." The "ordeal" is the run of
2026-12-11 and 12: seven project captains, workers on several accounts, about a day of work, done
from Claude Code, provider CLIs and hand-kept files. Proposal only.

| Step | In Concordia today | Missing | What hurt on 2026-12-12 outside Concordia |
| --- | --- | --- | --- |
| 1. The owner states the goals to one captain | A chat with the `orchestrator` role takes the brief | A saved brief the captain and its track captains all read | The brief lived in three hand-written files that each captain had to be told to read |
| 2. The captain starts one captain per project | The `agents` tool starts children with a role, provider, account and model; the Agents view shows the tree | Children pinned to a project folder and shown per project; captains of captains more than one level deep are not proven | Captains were separate Claude Code sessions; nobody could see all seven at once |
| 3. Captains hand volume work to workers on several accounts | Roles hold a default account and model; a limit offers an account picker | Choosing the account by remaining usage; spotting that two accounts are the same login before work starts | Codex accounts were out of quota, `claude` and `claude-1` turned out to be one login, and the usage limit stopped every captain at about 07:30 |
| 4. The machine stays usable | Nothing | A cap on heavy jobs, held by Concordia; a load view | The PC was overloaded twice, memory ran out once, and a stray hook started 350 to 800 processes; slots were lock files that agents had to remember |
| 5. Test windows and browsers stay out of the owner's way | Concordia's own test windows open off-screen and take no focus | The same guarantee for anything an agent launches | Test windows opened file dialogs and error boxes on the owner's screen |
| 6. An agent needs a decision | A question panel with numbered options, a needs-you list and a header badge, for chats in this Concordia | One inbox across projects; questions that wait after the asking turn ended; options with a recommendation | Questions were written into `BOARD.md`; the owner was left out of some decisions and found others hours later |
| 7. An agent wants work looked at | File panes, edit cards, image painting | A review item with screenshots, a diff or a PR link, shown in place | Screenshots sat in folders by path; the owner will not open them |
| 8. The owner answers with one key | Works for a live question | The answer reaching an agent that is no longer running, and being kept as a decision | Answers went through the main captain by hand |
| 9. Work is merged | `/worktree review` and `integrate` for managed workspaces | Merge on approval, with the repo's gates, from the inbox | The permission check refused every agent merge and PR for most of the day; PRs waited in a list |
| 10. A captain is cut off or the app restarts | Chats, drafts and queued messages are restored; agent records persist | Resuming a whole tree where it stopped, with its notes | Two Concordia captains were cut off by the limit and replaced by one who had to rebuild state from worktrees |
| 11. The day ends with one report | Nothing | A per-project summary built from the inbox: done, not done, proof links, open questions | The report was assembled by hand from seven hand-backs |

**Shortest path to a recordable demo.** The clip needs steps 2, 6, 7, 8 and 9 to be real; the
rest can be out of frame.

1. Run one captain and two project captains inside Concordia on small fixture repos, with fake or
   cheap models, and show the Agents tree (works today; needs a check that two levels hold up).
2. Build the review item and its list (G1), with one image preview and one PR link (the smallest
   part of G2).
3. Make one-key answers reach the asking agent (G3) and record the decision.
4. Merge on approval for a managed workspace (step 9), using what `/worktree integrate` does.
5. Record it with the `craft-clip` skill: one take, real input, no staged frames.

That is G1, a slice of G2, G3 and one merge action: about 6 to 9 worker slices on the current
renderer, or the same work as the first iced screens if the owner picks that order (question 1).
Is a demo on fixture repos acceptable, or must it be a real working day?

This vision goes beyond two settled decisions, so both need the owner's word before any build:
"Concordia is a provider augmentor" and "No goals feature. Adoption comes before new features"
(both 2026-11-29).

## 3. Gaps between today and the vision (proposals, none started)

Sizes: S = one worker slice, M = 2 to 4 slices, L = more than 4, or needs a design round first.

| # | Gap | Proposal | Size |
| --- | --- | --- | --- |
| G1 | Nothing brings work to the owner | A review item that agents create through one MCP tool (title, project, kind, preview files, link, answer options), and a list view for it. Needs-you questions become one kind of item. | L |
| G2 | Previews | Show images, diffs and Markdown in the item view. Image painting and file panes exist; a gallery and diff review do not. | M |
| G3 | One-key answers that reach the agent | The answer goes back to the asking agent, also when it asked hours ago and its turn has ended. | M |
| G4 | Agents outside Concordia are invisible | Either run captains inside Concordia (the owner's stated direction), or read other sessions' state from the providers' own files. | L |
| G5 | The owner cannot stop, redirect or resume one agent | Add the three controls to the Agents view; the `agents` tool already has cancel and follow-up. | M |
| G6 | No load view or limits | Show running agents and builds with CPU and memory; let Concordia hold the heavy-job slots. | M |
| G7 | Captain control | A captain panel: its tree, instructions, allowed accounts and models, spend so far, pause. | L |
| G8 | No cross-project view | One Home that lists every project's open items and agents; today Home lists chats by folder. | M |
| G9 | The UI itself | Finish split slices 3d and 3e, then build iced screens. The inbox and orchestration view could be the first iced screens instead of porting Home first. | L |
| G10 | Daily-use defects | Listed in section 5. | S each |

## 4. Questions for the owner

1. **Build order.** (a) Finish the refactor and the iced port first, then the inbox; (b) build the inbox and orchestration view now on the current renderer; (c) build them as the first iced screens. Recommended: (c), so new work lands in the new UI and nothing is built twice.
2. **Where captains run.** (a) Inside Concordia only, and Concordia shows only its own agents; (b) Concordia also shows sessions started elsewhere, read-only; (c) both, with control only over its own. Recommended: (a) first: it is the stated direction and the smallest.
3. **What an inbox item is.** (a) Only questions and approvals; (b) anything an agent wants looked at: questions, screenshots, PRs, reports; (c) the same plus a daily summary per project. Recommended: (b).
4. **What approving does.** (a) Records the answer and tells the agent; (b) also performs the action, such as merging the PR. Recommended: (a) first.
5. **"Full control over the captain".** Which parts: see its plan; edit its instructions; pause or stop any agent in its tree; set allowed accounts and models; cap spend; all of them. Recommended: stop and redirect first, then limits.
6. **Machine limits.** (a) Concordia enforces a maximum number of heavy jobs; (b) it only shows load; (c) leave it to Habena's hook. Recommended: (a) once captains run inside Concordia.
7. **Earlier decisions.** The vision adds an inbox and an orchestration view to a product decided to be "a provider augmentor" with "adoption before new features". (a) Reopen both decisions; (b) keep them and ship these as a plugin; (c) keep them and wait. Recommended: (a).
8. **Question panel provenance.** The panel shows "codex / codex · session 00000000…" and the full session ID. (a) Keep it; (b) show the account name and move the ID behind a key; (c) remove it. Recommended: (b).

## 5. Ledger

Status as of 2026-12-12. Captain notes under `D:\dev\_captains\concordia\` can be deleted once
this page and the open PRs are reviewed.

### Cleanup / reconcile left

| Item | Notes |
| --- | --- |
| Open PRs from the overnight run | Merge order when ready: flaky tests, then UI round 3 (stacked), then this docs page. Do not merge from workers. |
| `fix/r3-panes` worktree | Partial copy of the UI pane fixes; drop after UI round 3 lands. |
| `archive/concordia-crash-diagnostics` | Probe-only branch; keep for history, do not merge. |
| Dev chat pollution | Test traffic left titles like `C:/Program Files/Git/use/use` and `/crew` prompts; owner may delete those chats. |
| Duplicate Claude login | `claude` and `claude-1` share one `accountUuid`; re-login `claude-1` on the other account if two are needed. |
| Unchecked click-through items | 169 of 406 still unchecked (`unchecked-final.md`); 10 need an unlocked desktop for Ctrl/Alt chords. |

### Planned but not finished or not checked

| Item | Notes |
| --- | --- |
| Frontend split 3d / 3e | See [core-split.md](core-split.md). Not started. |
| iced screens | Not started; owner picks the first screen and approves visual options. |
| Model-switching leftovers M1–M5 | Per-chat model (needs owner), delegated effort normalisation, stale effort on empty catalog, opencode model in Standard mode, delegated `fast`. |
| Fixture "already open in another tab" | Blocks many audit-shots-extra captures. |
| Screen checks for UI round 3 | Code and unit tests only; re-shoot after merge (owner away or unlocked desktop). |

### New features / improvements (need the owner's decision)

| Item | Notes |
| --- | --- |
| Review inbox + orchestration + captain control | Section 2 and questions 1–7. Proposals only. |
| Question panel session provenance | Question 8. |
| Meter design beyond tone colours | Grey blocks without tone were fixed; further design belongs with iced. |
| Dockable workspace | Older backlog below; still owner-held. |

### Older backlog (paused 2026-11-09, not reprioritised)

- Inspect retained duplicate-chat display snapshots without opening a second chat owner or
  dispatching a provider turn.
- Broaden provider/version and Windows host verification for approvals, workers, input/output and
  lifecycle behavior. Verify native hook trust and real denial separately for each supported binding.
- Recheck supported Cursor capacity/usage signals and omitted numeric credit balances. Missing
  signals remain unknown; do not infer them from estimates.
- Qualify the intended release candidate and exact artifact. The source preservation checkpoint
  `6fea4a9` is complete; it is not full release qualification.
- Add the requested dockable workspace described below.

OS-enforced workspace confinement and public publication remain owner-held. Scope, audience,
support and priorities will follow the product interview. No overall completion percentage is
claimed: implemented slices have different provider and host verification limits.

### Dockable workspace

Requested 2026-11-09; planned, not implemented. Replace fixed file splits and the separate worker
sidebar with one Photoshop-style layout system. Keep chat as the default main surface.

- Add/remove panels through a Panels menu. Drag, dock/undock, resize, tab-stack and collapse them.
  Save named layouts per project and restore placement, size and visibility after restart.
- Prompt context shows skills, instructions, files and references bound to the request. Distinguish
  available, explicitly attached and provider-confirmed used skills; unreported usage stays unknown.
- Goals show objectives, progress, blockers and completion criteria. Agents show native subagents
  and Concordia workers with their tasks, status and results.
- Tools/approvals show activity, pending decisions and unresolved effects. Files, terminal and usage
  can use the same layout system.

Layout owns presentation. Existing chat, worker, goal, document and approval owners retain runtime
state. Moving or hiding a panel must preserve drafts, active runs, pending decisions and exactly one
owner per chat. Hidden pending decisions need a visible attention indicator. Verify actual input,
restart and small-window behavior; keep host limitations explicit.

### References

[Context handoff design](context-handoff-plan.md) records target behavior, not current qualification.
Earlier campaign plans and audit detail are preserved at Git checkpoint `6fea4a9`. Reconcile them
against the implementation and the owner's settled direction before reprioritizing features.
