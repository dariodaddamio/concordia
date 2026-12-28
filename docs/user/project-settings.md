# Settings and project overrides

This page explains for whom a setting applies, how to set something for one project only, and how to clean up worktrees and plan tasks.

## Scope and inheritance

Some settings belong to the device you use, for example the colors and the questions before something is deleted. All others are saved on the environment, the Concordia server that runs your chats, and apply on every device that connects to it. Examples are the settings for chats, worktrees and providers.

At the top of Settings, **Applying settings for …** shows what you are changing. Choose an environment and, if you want, a project there.

- With **All environments**, a change goes to every environment that is connected now. Where they differ, the setting shows **Mixed**. Environments that are offline keep their values.
- With a project, a change applies to this project only. This is called an override. Settings that cannot differ between projects can only be read there.

If a value is set in several places, the first one in this list counts:

1. the override of the project
2. the setting of the environment
3. the file [`concordia.json`](./concordia-json.md) in the repository
4. the default of Concordia

**Inherit** means that the next place in the list decides. Click the layers icon beside a setting to see where its value comes from and which projects differ. **Reset all** there removes the overrides.

You can also turn a provider on or off for one project. Choose the project, then use the switch in **Settings → Accounts & limits**. Turns that run are finished, and no new ones start on a provider that is off.

## Pin and archive projects

Both are in **Settings → Projects & code**. A pinned project comes first in the lists where you choose a project. You can also pin the selected project there with `mod+Shift+P`. `mod` is `Ctrl`, or `Cmd` on a Mac.

An archived project disappears from these lists. Its chats, settings and files stay, and you can bring it back at any time. If a project exists on several machines, all of them have to be connected when you pin or archive it.

## Project icons and multi-repo projects

In **Settings → Projects & code**, you can give a project an icon, an emoji, letters or a picture. It applies to all copies of the project. Without one, Concordia shows two letters of the name, or one character for Chinese, Japanese and Korean names.

A project can also contain [several repositories](./multi-repo-projects.md).

## Worktree settings

A worktree is a second working folder of the same Git repository, on a branch of its own. A chat in a **New worktree** can therefore change files without touching yours. The settings are in **Settings → Projects & code → Worktrees**, for an environment or a project:

| Setting                    | What it does                                                                                                                                                                                                                 |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Worktree branch naming** | A fixed beginning such as `concordia/`, which is the default, one that the model chooses such as `feat/` or `fix/`, or instructions of your own. If no name can be made or it is taken, the branch keeps its temporary name. |
| **Submodules**             | Whether repositories inside the repository are checked out too: all levels, which is the default, **Top level only** or **Skip**. For large ones, less is faster. `concordia.json` can set this with `"worktreeSubmodules"`. |
| **Worktree location**      | The folder for new worktrees on this machine, such as `D:\worktrees` or `~/worktrees`. Existing ones stay where they are, and the cleanup covers both places.                                                                |

If a project folder lies inside a repository but was never committed to it, Concordia cannot make a worktree for it and names the top folder of that repository. Add that folder as the project. Or run `git init` in the project folder and make a first commit.

To check out only a part of a large repository, set `"worktreeSparsePatternsPath"` in `concordia.json` to a file with Git's sparse checkout patterns (non-cone syntax). This needs Git 2.35 or newer and turns on `extensions.worktreeConfig` in the repository. Set **Submodules** to **Skip** if you do not want submodules in the parts you left out.

On macOS, **Settings → Advanced → Labs → Fast worktree checkout** makes new worktrees as copies that share disk space with a local cache. It is a beta, needs Git 2.42 or newer, and falls back to a normal checkout for other drives, sparse checkouts, Git LFS and repositories with filters.

### Storage cleanup

Worktrees need disk space. Concordia can delete those you no longer need, but does nothing until you turn on a rule in **Settings → Projects & code → Worktrees → Cleanup**. The rules run when Concordia starts, when you change them, and every hour.

| Rule                                    | What it deletes                                                                                         |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| **Delete inactive worktrees**           | Worktrees whose chats were not active for the number of days you set                                    |
| **Delete settled worktrees**            | Worktrees that number of days after their chat was settled. `0` means at the next cleanup.              |
| **Delete merged worktrees**             | Worktrees whose pull request is merged, also when GitHub squashed or rebased it into the default branch |
| **Delete unchanged worktrees**          | Worktrees of settled or archived chats, if they have no commits that the default branch lacks           |
| **Delete worktrees with deleted chats** | Worktrees whose last chat you delete                                                                    |

A worktree that an agent works in, or that several chats share, is never deleted by a rule. **Keep worktrees with local changes** protects the others:

| Choice                               | What keeps a worktree                                                                                               |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| **Uncommitted changes**, the default | Changed files and new files. Files that Git ignores, such as `.env` or build results, do not count and are deleted. |
| **Any local files**                  | The same, and also ignored files, except `node_modules`                                                             |
| **Edited tracked files**             | Only changes to files that Git already knows                                                                        |

A project can have its own rules: set **Automatic worktree cleanup** to **Inherit**, **Off** or **Custom**.

The rules for days without activity and for settled chats also delete the folders of [chats without a project](./thread-sidebar.md#start-without-a-project). Nobody can restore those files, because they are not in Git. A folder stays if it contains a Git repository or an active scheduled task uses it.

To run the rules at once, choose **Delete now** in **Settings → Advanced → Maintenance**. The report there says what was deleted, what was kept, and which folders Concordia does not know. It never deletes those. The same page has separate times for pictures from the browser and for old logs.

## Keep the default branch current

Turn on **Settings → Projects & code → Merging → Automatically pull** to bring the default branch of your projects up to date by itself. Concordia only moves a checkout forward that is on the default branch, follows a remote branch, and has no changes, new files or commits of its own.

## Scheduled tasks and webhooks

A scheduled task sends a prompt to an agent at a set time, or when another program calls it. Create and change tasks in **Settings → Extras → Scheduled tasks**. In the list you can edit, pause, run or delete each one. For a chain of several steps, use a [workflow](./workflows.md).

A repeated task uses the time zone of the environment. **Once** uses the time zone of your device. If the environment is offline then, the task runs when it is back.

Choose where the prompt goes:

| Destination                               | What happens                                                             |
| ----------------------------------------- | ------------------------------------------------------------------------ |
| **New chat each run**                     | Every run gets its own chat.                                             |
| **One chat, continuing the conversation** | Every run goes on in the same chat and knows the runs before.            |
| **One chat, fresh session each run**      | The runs are in the same chat, but the agent does not know earlier ones. |

If you delete the chat of a task, the task is deleted too. If you archive the chat, the runs fail, so settle it instead.

When a run continues a conversation and the agent is still working, **Queue** waits for the end of the turn. This is the default. **Steer or start** puts the prompt into the running turn, for an agent that stays in one long turn. It waits as well while an approval or a question is open, while the chat is compacted, while the queue is paused, or if the agent cannot take a message. A waiting prompt shows **Queued**.

A run that succeeds and says nothing, for example a check that found nothing, moves its chat to Settled without a notification. The chat stays where it is if it is pinned or snoozed, never settles by itself, watches a pull request, or waits for you or for work. A later change of that does not settle it afterwards. Replies, errors and questions appear as usual.

### Webhook automations

A webhook is a web address that another program calls when something happens, for example GitHub when a pull request is opened. Choose **On webhook** as the schedule. The address appears after you save, and the other program must be able to reach your Concordia server. **Rotate** replaces the address, and the old one stops working.

The prompt can contain parts of the request: `{{body.path}}`, `{{headers.name}}`, `{{query.name}}`, `{{body}}` or `{{request}}`. A part that is missing stays empty. Concordia marks these parts for the agent as data from outside, inside `<webhook-data-…>` tags. A `$`, `@` or `/` in them cannot start a skill or a command.

You can limit which requests start a run:

- **Require signature** accepts only requests that are signed with a secret you share with the sender. For GitHub, keep `x-hub-signature-256`, hex and the prefix `sha256=`, and enter the same secret there with the type `application/json`.
- **Filters** compare parts of the request, written without braces. For example, `headers.x-github-event` equals `pull_request`, or `body.action` is one of `opened, reopened`. All filters have to match. Other requests are listed as **Filtered**.
- **Duplicate request key**, for example `{{headers.delivery-id}}`, ignores a request with the same key for 7 days.
- **Coalesce key** collects requests with the same key for 10 to 3600 seconds, by default 120, and then runs once with the latest one. More than 60 such requests in a minute are refused with `HTTP 429`.

**Deliveries** in the menu of the task shows the latest requests and the prompts that came out of them.
