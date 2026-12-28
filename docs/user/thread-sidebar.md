# Working with chats

Use a separate chat for each task. Choose **New worktree** when a task needs its own Git branch and working directory; chats sharing a checkout share its branch, so Concordia blocks branch switches while one is running.

## Filter the chat list

On web and desktop, open **Projects** beside Search. If you have multiple environments, expand **All environments** and uncheck the ones you want to hide. This also hides their drafts and search results. Check **All environments** to show everything again.

The app remembers your choices on this device. New environments appear by default. If you hide the last environment that contains your selected project, the filter switches to **All projects**. If you uncheck every environment, the app remembers the project and restores it when you select an environment that contains it.

## Start a chat

- **New chat** opens the project picker when you have multiple open projects (unless the sidebar is filtered to one project). `Shift`-click to start in the current project. To reuse an existing worktree, choose **New chat in this worktree** from the branch toolbar.
- **Defaults**: New chats inherit your last model and mode unless the project sets its own model default.

### Start without a project

Chats don't require a project. Pick **No project** (or press `mod+alt+n` on web/desktop) to start a scratch chat in `~/.concordia/scratch/<date>-<slug>-<id>`.

- Deleting a scratch chat leaves its folder on disk.
- Git branch, worktree, and diff controls are hidden (and scratch chats are unavailable if your Concordia data directory itself is inside a Git repo).
- Choose **Turn into project** from the chat menu to make the folder a project in place. To start a repository, choose **Initialize Git** in [Git actions](./source-control.md#show-git-actions).

### Start in the background and multi-model runs

- **Background start** (web/desktop): Press `Cmd+Enter` (macOS) or `Ctrl+Enter` (Windows/Linux) in a new chat to submit it and immediately open another draft with the same workspace mode and base branch.
- **Send and go to next** (web/desktop): Press the same shortcut in an existing idle chat to send and open the next chat in the list. After the last chat, it opens a new chat. If your send shortcut already requires `Cmd/Ctrl+Enter`, add `Shift`.
- **Same prompt, multiple models** (web/desktop, Git projects): `Shift`-click models in a new chat's model picker to select several. Sending starts a separate chat and worktree for each model.

## Move a chat on the same machine

Choose **Move to project…** from an idle chat's menu or the command palette. The chat keeps its conversation and link. The next message runs in the destination project folder. Files stay in the folder where you left them.

If a turn fails because its workspace folder is missing, Concordia pauses sending and shows recovery options at the end of the conversation. If you restore the folder yourself, use **Check again** to re-enable sending.

- **Change project folder** opens the folder picker on the chat's machine. Chats that use the project folder pick up the new path. For a chat in a missing worktree, **Choose folder** changes that chat's workspace.
- **Continue without project** moves only this chat to an empty folder managed by Concordia. Use **Move to project…** when you want to attach it to a project again.

## Sidebar layout and organization

- **Resize or hide** (web/desktop): Drag the sidebar's right edge past its minimum width to hide it; hover the left window edge and click or drag the handle to bring it back.
- **Drop files onto a chat** (web/desktop): Drag files from your computer onto any chat row to open it and attach them to its composer.
- **Pin and reorder**: Pin a chat from its menu or drag chats between **Pinned**, **Active**, and **Settled** (or drag out of **Snoozed** to wake). Custom order syncs across devices (requires an up-to-date server).
- **Undo** (web/desktop): Unpinning, settling, snoozing, archiving, or discarding a draft shows a 5-second **Undo** toast (`mod+z`).
- **Titles**: Choose **Regenerate title** from a chat's menu, or customize title style in **Settings → Chats → Models and names → Chat title instructions** (global or per-project).

### Working section (beta)

Enabled by default (**Settings → Look → Sidebar → Working section**, per device). Unpinned chats that are actively running—or waiting on subagents, watched PRs, or monitors—collapse into a **Working** section below Active, and return to the top of Active when they finish, fail, or need input. Chats in a group (beta) stay with their group in Active or Pinned.

On web and desktop, drag a chat in **Active** to change its position. When a chat returns from **Working**, it goes to the top of **Active**. The other chats keep their order.

### Chat groups (beta)

Enable **Settings → Look → Sidebar → Chat groups** for each machine. The setting belongs to the machine, so every client follows it. A group keeps chats with a shared goal together in the sidebar. Its chats can be in different projects and on different machines.

**Add to group** and **Move to group** hide a group once all its chats are settled. Reopen a chat to list the group again. Typing a listed group's name joins it. Typing a settled group's name creates a separate group.

- **Add chats** (web/desktop): Open a chat's sidebar menu and choose **Add to group…**. When the menu has more organize actions, it is under **Organize**. In the dialog, pick a group, or type a name and click **Create group**. **Remove from group** takes a chat out.
- **Add several chats** (web/desktop): Select the chats and right-click one of them. Choose **Add to group**, then pick a group or **New group…**. When there is no group to join, **Add to group…** opens the same dialog. In both menus, **Add** becomes **Move** when the chat, or any selected chat, is already in a group.
- **Start a chat in a group** (web/desktop): Choose **New chat in group** in the group's **⋯** menu. It opens a draft that joins the group when you send it. When the group's chats are in more than one project or on more than one machine, pick where the chat starts. The draft is separate from the project's normal new-chat draft.
- **Drag** (web/desktop): In **Pinned** and **Active**, drop a chat on a group's heading or between its chats to add it. Drag a chat out of the group to remove it. Drag the heading to move the whole group. In **Active**, groups list above ungrouped chats.
- **Chats an agent starts**: When a chat starts another chat, the new chat joins its group. If the first chat has no group, both join a new group named after it. This also applies to a chat started on a linked machine when both machines have the setting on. A fork joins the group of the chat you forked, and a chat with no group joins a new group with its first fork. Subagents, side chats, delegated tasks, and workflow steps do not join groups, and a chat one of them starts gets no new group. A chat you take out of a group stays out. If you take the first chat out, the next chat it starts joins a new group with it.
- **Ask an agent**: Agents can read each chat's group and add or remove chats, on this machine and on linked machines. Ask one to organize your chats, or schedule a task that keeps them organized. Agents can also choose an icon for a group.
- **What each row shows**: On web and desktop, grouped rows follow your sidebar row settings and show the provider icon without the model name.
- **Collapse a group**: Click or tap its heading. Groups in **Snoozed** and **Settled** start collapsed. On web and desktop, a collapsed group shows its most urgent chat status in place of the count. Working and waiting chats take priority over unread results. The chat you have open stays visible. Each device remembers which groups you opened or closed.
- **Act on the group** (web/desktop): Right-click the group's heading or open its **⋯** menu. It ungroups the group's chats, or opens **Edit group** to change its name and icon. Pin, settle, reopen, snooze, and wake act on the chats under that heading. **Unpin group** in **Pinned** unpins every pinned chat in the group, also chats in other projects and snoozed chats. Snoozed chats stay snoozed. A group with chats in more than one section has a heading in each. Each chat still has its own menu and hover controls. **Settled** lists a large group one page at a time: a count such as **10+** means more of the group's settled chats are below **Show more**.
- **Order**: A group stays in place while its chats run, ask for input, or finish, also with the **Working** section on. The first chat in the group lists first, and new chats join below the others. Snoozed and settled chats stay in their sections.
- **Snoozed groups**: A chat you add to a group whose open chats on that machine are all snoozed is snoozed with them, until the latest wake time set when it joins. Settled and archived chats do not count, and a chat that waits on you stays awake.

While the setting is off for a machine, its chats list as normal chats on every device, and its agents cannot see or change groups. The chats keep their groups, which show again when you turn the setting on. A group with chats on several machines shows only the chats from machines that have it on.

Chats on a machine with an older server cannot join a group until you update it. Rename and ungroup do not reach archived chats, or older settled chats this device has not loaded.

### Group chats by project (beta)

Enable **Settings → Look → Sidebar → Boring sidebar (group by project)** (per device) to group active chats into collapsible project folders. Pinned chats stay above; Snoozed and Settled stay below. In this mode, the Working section and active chat reordering are disabled (dragging a chat onto the composer on web/desktop still works). On web and desktop, drop a chat on another project's folder to open **Move to project…** with that project chosen.

On web and desktop, set **Settings → Look → Sidebar → Project order** to **Manual**, then drag a project heading onto another heading to move the folder and its chats. Pinned projects stay above unpinned projects.

## Settle, snooze, and archive

| Action      | When to use          | Effect                                                                                                                                                    |
| ----------- | -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Settle**  | Task is done for now | Moves to **Settled**; stays searchable; any new message reactivates it. Closes idle terminals (and stops actions with `stopOnSettle: true`).              |
| **Snooze**  | Defer until later    | Hides until wake time (chat keeps working in the background). Wakes early on approvals, questions, errors, or new messages.                               |
| **Archive** | Out of the way       | Leaves sidebar and search; lives in **Settings → Advanced → Archive**. Refuses new messages (including from agents and scheduled tasks) until unarchived. |

> Tip: If a scheduled task targets a chat, settle it instead of archiving—archiving causes scheduled runs to fail.

### Settlement rules and hooks

- **Automatic settlement** runs even while your apps are closed. By default, the server settles a chat after 7 days of inactivity or when [its PR](#link-a-pull-request) merges or closes. Active work, pending questions or approvals, and background work the agent is waiting for block automatic settlement. Configure rules in **Settings → Chats** (per environment or **All environments**), including **Keep chats with a PR**.
- **Per-chat override**: Click the chat's title above the chat → **Auto-settle behavior → Never** to exempt a single chat.
- **Drag-to-settle** (web/desktop): Press and drag down/up from a chat's **Settle**, **Un-settle**, or **Wake** button to act on a contiguous range (`Esc` cancels).
- **Offline settle/snooze**: Queues locally (**Pending** / **Waiting to sync**) and syncs on reconnect; remote changes take precedence if the chat changed in the meantime.
- **Worktree cleanup on settle**: Enable **Run in the chat's worktree when the chat settles** on a project action (or `"runOnSettle": true` in `concordia.json`), e.g. `cargo clean`, to reclaim disk space automatically in worktree chats.

### Snooze options

Customize presets in **Settings → Chats → Snooze and new projects → Snooze options** (durations like `3 hours` or times like `9:00 PM tomorrow`), or pick **Snooze → Custom…** for an exact date/time or duration. **Snooze → Indefinitely** keeps a chat snoozed until you wake it (it still wakes early on approvals, questions, errors, or new messages). Choose **Wake chat** to bring a chat back early.

## Link a pull request

The server automatically links open PRs matching an unsettled chat's branch. On web/desktop, right-click any PR link in a chat and choose **Link to chat** or **Unlink from chat** to override it.

Merging or closing a PR can settle the chat if you opened it there, checked it out there, or linked it yourself. This also applies to other PRs in the same stack. While any linked PR is open, merging or closing another PR cannot settle the chat.

An agent can also designate a PR for review when it launches a dedicated chat. That PR can settle the review chat even in a separate worktree. A fork keeps the PR link but loses the review designation. Asking for a review in an existing chat or having the agent link a PR for context doesn’t give it that designation.

## Find and reference work

- **Command palette** (`Cmd/Ctrl+K`): Searches chats across connected environments by title, branch, PR, project, and message contents (use `"exact phrase"` for exact matches).
- **Copy reference**: Copies the linked PR URL if one exists, otherwise a chat link that pastes into any composer as a chat chip. Use **Copy link** in the chat menu to force a chat link, or **Copy other → Chat ID** for scripts and the `concordia` command.

## Usage limits, subagents, and chat details

- **Usage limits**: When a provider hits a rate/usage limit (**Limited**), the chat [goes on by itself after the reset](./accounts.md#wait-for-the-reset). Choose **Snooze until reset** to put it away until then, or always do so with **Settings → Accounts & limits → Limits in detail → Snooze until limits reset**.
- **Subagents**: Follow delegated work in the conversation. On web and desktop, you can also use **Lineage** or the right panel's **Subagents** tab. With proactive panels enabled, the tab opens automatically when a new subagent starts. After you dismiss it, it stays closed until another subagent starts or you reopen it. Stopping a parent chat also stops its delegated subagents. Subagents started internally by the provider are read-only. Message the parent chat instead.
- **Running dev servers** (web/desktop): The chat details card lists local servers started by the chat's terminals or Claude agent with their ports. Click one to open it in the browser panel, or **Stop** to end it (macOS/Linux only).
- **Customize chat details**: Right-click the chat details card or open **Settings → Look → Chat details** to show or hide rows. [Git actions](./source-control.md#show-git-actions) is hidden by default on web and desktop.

## Open a chat beside the one you are in

On web and desktop, subagents, side chats, and [chats on linked machines](./remote-access.md#read-a-linked-machines-chats) open as a tab in the right panel by default so your main chat stays visible.

- Hold `Cmd`/`Ctrl` while clicking (or middle-click) to open in the main view instead.
- Change the default in **Settings → Chats → How chats read → Open subagents and side chats in**.
- From a right-panel tab, choose **Open in main view** to promote it.

## Pop a chat out into its own window (beta)

In the desktop app, enable **Settings → Advanced → Labs → Chat pop-out windows**. Then choose **Pop out into window** from the chat's title menu, its right-click menu in the sidebar, or the command palette. You can also bind a key to `thread.popout`. The chat opens in its own window, so you can keep it on another screen while you work in the main window.

- A pop-out shows one chat with its chat details, terminal, and right panel. Files, diffs, pull requests, and commands you open or run there stay in that window. It has no chat list.
- To bring a chat back, choose **Return to main window** from the pop-out's title menu, or **Bring back here** in the main window. Closing the pop-out also returns the chat, and leaves the main window where it is. A running turn and open terminals continue.
- When you follow a link to another chat from a pop-out, its own window comes forward if it has one. Otherwise, the chat opens in the main window. A quote takes you to the quoted text in the window that shows it.
- New chats, Settings, and the command palette open in the main window. The pop-out stays open.
- A browser tab that the desktop app hosts stays in the main window. Its tab in the pop-out offers **Return to main window to view browser**. Side chats and other chats opened as right-panel tabs show again when the chat returns.
- Pop-outs close with the main window.

## Side chats

Ask a quick side question about a chat without polluting its history. A side chat starts with the parent chat's context, folder, model, and permissions while the parent keeps working.

- **Start** (web/desktop): Send `/side <question>` or `/btw <question>`, or choose **Side chat** from the right panel's **+** menu.
- **Ask about a passage** (web/desktop): Select text in an assistant message and click **Ask in side chat**. A new side chat opens with the selection quoted in its composer. Nothing is sent until you send it, and the parent chat's draft stays as it is. The action shows once the chat's worktree is set up, and needs a server that supports side chats.
- **Find later**: Listed under **Side chats** in chat details; hidden from the main sidebar.
- **Bring results back**: Click **Add to chat** in the side chat, or `@`-mention its title in the parent composer (not readable by external OpenCode servers).
- **Lifecycle**: Closing an unused side chat deletes it. Deleting or archiving the parent chat deletes or archives its side chats.
