# Diffs and workspace files

This page explains how to see what an agent changed, comment on single lines, and read or edit the files of a chat. A diff shows the old and the new version of the lines that changed.

## Diff pane

Press `mod+D`, or open the Diff pane in the right panel. `mod` is `Ctrl`, or `Cmd` on a Mac. At the top, choose what you want to see:

| Choice                                   | What it shows                                                                                                              |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| **Latest turn**, or a turn by its number | What the agent changed while it worked on one message. See [Review turn changes](./source-control.md#review-turn-changes). |
| **Uncommitted**                          | Everything in the folder that is not committed yet                                                                         |
| **Changes**                              | Everything that is different from your base branch                                                                         |
| **Commits**                              | One of the newest 100 local commits                                                                                        |

In a project with [several repositories](./multi-repo-projects.md), the picker beside it chooses the repository. Click into a diff and press `mod+F` to [search it](./keybindings.md#find).

## Inline review comments

Select lines in a diff or a file and write a comment. It goes into your message as a [chip](./composer.md#context-in-your-message). You can collect comments from several files and send them to the agent together.

## Workspace files

You can open a file from a link in the chat, from a diff, or with `mod+P`. It opens beside the conversation, and you can edit it there. Files outside the folder of the chat can only be read. A device that was [paired with fewer rights](./remote-access.md#manage-or-revoke-access) needs `filesystem:write` to edit.

[Attached files](./composer.md#attached-files) and [Pages, tables and diagrams](./composer.md#pages-tables-and-diagrams-in-the-file-viewer) describe which kinds of files you can see. A large file on the same computer opens at once. If a file on another machine is larger than the limit for previews, choose **Load anyway**.

## Diff settings

These are in **Settings → Look → Diffs**:

| Setting                                                           | What it does                                                                                                                                         |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Diff layout**                                                   | Old and new lines below each other or side by side                                                                                                   |
| **Diff colors**                                                   | The usual colors, or colors that are easier to tell apart with color blindness                                                                       |
| **Hide whitespace changes**                                       | Leaves out lines where only spaces changed                                                                                                           |
| **Default diff file state**                                       | Whether files start open or folded                                                                                                                   |
| **Open subagents, pull requests, and changes panels proactively** | Opens the right panel by itself for subagents that work, for linked pull requests, or for edits to at least 3 files or 50 lines                      |
| **Open pull requests in Concordia**                               | Links to pull requests and local commits open in Concordia instead of your browser. `Ctrl`+click, or `Cmd`+click on a Mac, always opens the browser. |
