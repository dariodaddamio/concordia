# Project configuration (`concordia.json`) and actions

Put `concordia.json` into the top folder of a repository to share actions and defaults with everyone who opens it in Concordia. Your [settings](./project-settings.md) count more than the file.

```json
{
  "iconPath": "assets/logo.svg",
  "defaultThreadEnvMode": "worktree",
  "scripts": [
    { "name": "Setup", "command": "pnpm install", "runOnWorktreeCreate": true, "async": false },
    {
      "name": "Dev",
      "command": "pnpm dev",
      "previewUrl": "http://localhost:3000",
      "autoOpenPreview": true,
      "stopOnSettle": true
    }
  ]
}
```

## Fields

| Field                        | What it does                                                                                     |
| ---------------------------- | ------------------------------------------------------------------------------------------------ |
| `iconPath`                   | The icon of the project                                                                          |
| `defaultThreadEnvMode`       | New chats start in the project folder (`"local"`) or a new worktree (`"worktree"`)               |
| `worktreeSubmodules`         | `"recursive"` (default), `"top-level"` or `"none"`                                               |
| `worktreeSparsePatternsPath` | A file with Git's sparse checkout patterns (non-cone), to check out only a part. Needs Git 2.35. |
| `ignoreRepositories`         | Repositories to leave out of a [project with several](./multi-repo-projects.md)                  |
| `worktreeLayout`             | Your own commands to [create worktrees](./multi-repo-projects.md#custom-worktree-layout)         |
| `scripts`                    | Up to 50 actions                                                                                 |

## Actions

Run an action from the chat details, the command palette or a [shortcut](./keybindings.md#edit-the-configuration-file). You can also add actions in **Settings → Projects & code → Actions**, or import those of the file there.

| Field                 | What it does                                                                       |
| --------------------- | ---------------------------------------------------------------------------------- |
| `name`, `command`     | The name, and the command that runs in a terminal in the project folder            |
| `icon`                | `"play"` (default), `"test"`, `"lint"`, `"configure"`, `"build"` or `"debug"`      |
| `runOnWorktreeCreate` | Runs in each new worktree. When an agent makes the worktree, it needs Full access. |
| `async`               | With `false`, the agent waits until that command is done                           |
| `stopOnSettle`        | Stops the action when its chat settles                                             |
| `runOnSettle`         | Runs when a chat in a worktree settles, for example to clean up                    |
| `previewUrl`          | The page the action serves                                                         |
| `autoOpenPreview`     | Opens that page beside the chat                                                    |
