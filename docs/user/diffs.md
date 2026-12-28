# Diffs and workspace files

See what an agent changed, comment on lines, and read or edit files beside the chat.

Press `Ctrl+D` for the diff, and choose at the top what it shows:

| Choice                     | What it shows                                                                                        |
| -------------------------- | ---------------------------------------------------------------------------------------------------- |
| **Latest turn**, or a turn | What the agent changed while it worked on one message, without files that came in by a pull or merge |
| **Uncommitted**            | Everything that is not committed yet                                                                 |
| **Changes**                | Everything that differs from your base branch                                                        |
| **Commits**                | One of the newest 100 local commits                                                                  |

In a project with [several repositories](./multi-repo-projects.md), choose the repository beside it. `Ctrl+F` searches the diff.

## Comment on lines

Select lines in a diff or file and write a comment. It goes into your next message. You can collect several.

## Open and edit files

Press `Ctrl+P` or click a file in the chat. You can edit files in the chat's folder.

## Settings

These are in **Settings → Look → Diffs**:

| Setting                                                           | What it does                                                                          |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| **Diff layout**                                                   | Old and new lines below each other or side by side                                    |
| **Diff colors**                                                   | Also has colors for color blindness                                                   |
| **Hide whitespace changes**                                       | Leaves out lines where only spaces changed                                            |
| **Default diff file state**                                       | Files start open or folded                                                            |
| **Open subagents, pull requests, and changes panels proactively** | Opens the panel by itself, for changes from 3 files or 50 lines                       |
| **Open pull requests in Concordia**                               | Opens links to pull requests and commits here. `Ctrl`+click always uses your browser. |
