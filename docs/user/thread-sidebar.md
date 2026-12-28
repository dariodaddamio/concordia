# Working with chats

Start a chat for each task, and put away the ones that are done.

## Start a chat

Choose **New chat** or press `Ctrl+N`. A new chat uses your last model and mode unless the project sets its own.

| To do this                                    | Do this                                                                                      |
| --------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Keep its changes apart from other chats       | Choose **New worktree** below the message box. The chat gets its own folder and Git branch.  |
| Start several chats in a row                  | Send with `Ctrl+Enter`. The chat starts in the background and the next empty one opens.      |
| Give one task to several models (Git project) | `Shift`-click the models in the model picker. Each gets its own chat and worktree.           |
| Move a chat to another project                | Choose **Move to project…** in its menu while no agent works. Its files stay where they are. |

### Start without a project

Choose **No project** or press `Ctrl+Alt+N`. The chat works in a new folder in `~/.concordia/scratch`, which stays when you delete the chat. Choose **Turn into project** in its menu to keep working there as a project.

## Settle, snooze, and archive

| Action      | When                  | What happens                                                                                                              |
| ----------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| **Settle**  | The task is done      | The chat moves to **Settled** and comes back with the next message. Idle terminals close.                                 |
| **Snooze**  | You want to wait      | The chat is hidden until a time you choose. It keeps working, and comes back early for a question, an error or a message. |
| **Archive** | You don't need it now | The chat leaves the sidebar and the search and takes no messages. Find it in **Settings → Advanced → Archive**.           |

Undo any of these with `Ctrl+Z` within 5 seconds.

A chat settles by itself after 7 days without activity, or when a pull request that was opened or linked in it is merged or closed. It stays while an agent works or something waits for you. Change this in **Settings → Chats**, or for one chat: click its title and choose **Auto-settle behavior → Never**.

Settle a chat that a scheduled task writes to. If you archive it, the task fails.

## Arrange the sidebar

- **Sort**: Drag chats within **Pinned** and **Active**, or between the sections.
- **Settle or wake several**: Press **Settle** or **Wake** on one chat and drag over the others.
- **Attach files**: Drop them on a chat.
- **Hide projects or computers**: Open **Projects** beside the search.
- **Rename**: Press `F2` on a chat, or choose **Regenerate title** in its menu.

These options are in **Settings → Look → Sidebar**:

| Option                                | What it does                                                                             |
| ------------------------------------- | ---------------------------------------------------------------------------------------- |
| **Working section**                   | Collects chats whose agents work, until they need you or finish. It is on by default.    |
| **Chat groups**                       | Lets you put chats with one goal into a group, also across projects and linked computers |
| **Boring sidebar (group by project)** | Shows a folder for each project, without the Working section                             |

### Chat groups

Choose **Add to group…** in the menu of a chat, or drag it onto the heading of a group. Right-click a heading to rename, pin, settle or snooze the group. A chat that another chat starts joins its group, and so does a fork.

## Find a chat

Press `Ctrl+K` and type a title, branch, pull request, project or words from a message. Put an exact phrase in quotes. `Ctrl+F` searches in the open chat.

**Copy link** in the menu of a chat gives you a link to paste into a message. **Copy other → Chat ID** is for the [`concordia` command](./cli.md).

## Side chats

A side chat answers a question without adding to the main chat. It knows the chat so far and uses the same folder and model.

1. Send `/side` and your question, or select text in a reply and click **Ask in side chat**.
2. Click **Add to chat** to bring the answer back.

Side chats are listed in the chat details.

## Two chats at once

[Subagents](./subagents.md) and side chats open beside the chat. `Ctrl`+click opens them in its place, and **Settings → Chats → How chats read → Open subagents and side chats in** makes that the default.

In the desktop app, a chat can have a window of its own. Turn on **Settings → Advanced → Labs → Chat pop-out windows** and choose **Pop out into window** in the menu of the chat. It comes back when you close the window.

## Show less of the agent's work

Click a summary in the chat to see its commands with output and exit code. **Settings → Chats → How chats read → Tool calls in chat** decides how much you see:

| Choice              | What the chat shows                                  |
| ------------------- | ---------------------------------------------------- |
| **Show all**        | Every command, edit and search. This is the default. |
| **Hide successful** | Running and failed ones                              |
| **Hide all**        | None of them                                         |
| **Zen**             | Only your message and the last reply                 |

Approvals, questions and errors always show.
