# Projects with several repositories

Let one chat read and change several Git repositories.

Add the folder that contains them as a project. Concordia finds repositories in it one level down, and one level deeper in folders such as `packages/`. The folder itself needs no Git.

| To do this                          | Do this                                                                                                                                              |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| See which repositories belong to it | Open **Settings → Projects & code → Repositories**                                                                                                   |
| Add one from elsewhere              | Choose **Add folder** there, or run `concordia project add <path> --track <folder>`. You can also import a `.code-workspace` file. The limit is 128. |
| Leave one out                       | Add it to `"ignoreRepositories": ["vendor/big"]` in [`concordia.json`](./concordia-json.md)                                                          |

The [diff](./diffs.md) and [Git actions](./source-control.md#show-git-actions) show one repository at a time. Each one has its own pull request.

## Chats in a worktree

With **New worktree**, choose the repositories beside the folder picker before you send. Each one gets a worktree on the branch of the chat. Up to 8 are selected by default, and none if there are more. **Other repositories…** adds one later.

Files outside the repositories are shared by all chats. A worktree that an agent makes for a subagent leaves out the project's other folders. Going back to an earlier message does not restore them.

## Custom worktree layout

To create the folders with a script of your own, add this to `concordia.json` in the project folder:

```json
{
  "worktreeLayout": {
    "create": "./scripts/new-workspace.sh",
    "remove": "./scripts/remove-workspace.sh"
  }
}
```

`create` runs in the project folder for up to 10 minutes and gets these variables:

| Variable                          | Value                                     |
| --------------------------------- | ----------------------------------------- |
| `CONCORDIA_PROJECT_ROOT`          | The project folder                        |
| `CONCORDIA_WORKTREE_ROOT`         | The empty folder to fill                  |
| `CONCORDIA_WORKTREE_PROJECT_PATH` | Where the project folder goes inside it   |
| `CONCORDIA_WORKTREE_BRANCH`       | The branch of the chat                    |
| `CONCORDIA_WORKTREE_BASE`         | The base branch, or empty                 |
| `CONCORDIA_WORKTREE_REPOSITORIES` | The chosen repositories, one in each line |

- Use `git worktree add` with that branch. Clones and other branches are refused.
- `create` can run again when a folder is missing, so it has to accept a branch that exists.
- `remove` is optional and runs before Concordia cleans up.

You have to approve the commands once, and again when they change. Manage this in **Settings → Projects & code → Worktree layout**. Agents cannot approve them and need Full access to use them.
