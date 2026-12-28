# Settings and project overrides

Change a setting for everything or for one project, and set up worktrees and scheduled tasks.

At the top of Settings, **Applying settings for …** shows what you change. Choose an environment, and a project if you want. If a value is set in several places, the first of these counts:

1. the project
2. the environment
3. [`concordia.json`](./concordia-json.md) in the repository
4. Concordia's default

**Inherit** leaves the choice to the next one. **Mixed** means that your environments differ. The layers icon beside a setting shows where its value comes from, and **Reset all** there removes the overrides.

You can also turn off an agent for one project: choose the project and use the switch in **Settings → Accounts & limits**.

## Projects

In **Settings → Projects & code**, you can pin a project, archive it, or give it an icon. An archived project keeps its chats and files.

**Merging → Automatically pull** keeps the default branch up to date, as long as you have no changes or commits of your own on it.

## Worktree settings

A chat in a **New worktree** works in its own folder and on its own branch. These settings are in **Settings → Projects & code → Worktrees**:

| Setting                    | What it does                                                                                                 |
| -------------------------- | ------------------------------------------------------------------------------------------------------------ |
| **Worktree branch naming** | A fixed beginning (`concordia/` by default), one the model chooses, such as `fix/`, or your own instructions |
| **Submodules**             | Checks out all levels (default), **Top level only**, or none with **Skip**                                   |
| **Worktree location**      | The folder for new worktrees                                                                                 |

### Storage cleanup

Concordia deletes worktrees only after you turn on a rule in **Settings → Projects & code → Worktrees → Cleanup**. It checks every hour.

| Rule                                    | When it deletes a worktree                                        |
| --------------------------------------- | ----------------------------------------------------------------- |
| **Delete inactive worktrees**           | So many days after the last activity                              |
| **Delete settled worktrees**            | So many days after the chat was settled                           |
| **Delete merged worktrees**             | Its pull request is merged                                        |
| **Delete unchanged worktrees**          | Its chat is settled or archived, and it has no commits of its own |
| **Delete worktrees with deleted chats** | You delete its last chat                                          |

The first two also delete the folders of [chats without a project](./thread-sidebar.md#start-without-a-project), which Git cannot restore.

A worktree in use is never deleted. **Keep worktrees with local changes** protects others:

| Choice                            | Protects                                                                    |
| --------------------------------- | --------------------------------------------------------------------------- |
| **Uncommitted changes** (default) | Changed and new files. Files that Git ignores, such as `.env`, are deleted. |
| **Any local files**               | Ignored files too, except `node_modules`                                    |
| **Edited tracked files**          | Only changes to files that Git knows                                        |

**Settings → Advanced → Maintenance → Delete now** runs the rules at once and shows what was deleted.

## Scheduled tasks and webhooks

A scheduled task sends a prompt at a set time or when another program calls it. Create it in **Settings → Extras → Scheduled tasks**. Repeated tasks use the time zone of the environment.

| Where the prompt goes                     | What the agent knows                      |
| ----------------------------------------- | ----------------------------------------- |
| **New chat each run**                     | Nothing from earlier runs                 |
| **One chat, continuing the conversation** | All earlier runs                          |
| **One chat, fresh session each run**      | Nothing, but you see all runs in one chat |

If the agent still works, **Queue** waits for the end of the turn and **Steer or start** goes into it. Settle the chat of a task instead of archiving it, because runs in an archived chat fail. A run with nothing to report settles its chat without a notification. If the one chat never got its worktree, the next run starts another chat.

### Webhook automations

Choose **On webhook** and save. Give the address to the other program, which has to be able to reach your server. **Rotate** replaces it.

The prompt can use the request with `{{body.path}}`, `{{headers.name}}`, `{{query.name}}`, `{{body}}` or `{{request}}`. The agent sees these parts marked as data from outside.

| Option                    | What it does                                                                                                     |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| **Require signature**     | Accepts only requests signed with your secret. On GitHub, enter the same secret and the type `application/json`. |
| **Filters**               | Accepts only matching requests, such as `headers.x-github-event` equals `pull_request`                           |
| **Duplicate request key** | Ignores a repeated key for 7 days, such as `{{headers.delivery-id}}`                                             |
| **Coalesce key**          | Waits 10 to 3600 seconds (120 by default) and runs once with the latest request of the same key                  |

**Deliveries** in the menu of the task lists the latest requests.
