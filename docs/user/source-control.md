# Source control

This page explains how to connect GitHub or another host, get your code into Concordia, look at changes, and work with pull requests and issues. A host is the site that keeps your repository. GitLab calls a pull request a merge request; this page says pull request for both.

## Connect an account

Concordia uses the sign-in on the computer that runs its server. Install Git there, sign in to your host in one of the ways below, and click **Rescan** in **Settings → Projects & code**.

| Host            | How to sign in                                                                                                                                                                                                                                       |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub          | Run `gh auth login` with [GitHub CLI](https://cli.github.com/) 2.81.0 or newer, with `--hostname` for GitHub Enterprise. Or save a token in the settings, or set `GH_TOKEN`. For Enterprise, set `GH_ENTERPRISE_TOKEN` and `GH_HOST`.                |
| GitLab          | Run `glab auth login` with [GitLab CLI](https://gitlab.com/gitlab-org/cli).                                                                                                                                                                          |
| Forgejo, Gitea  | See [Forgejo and Gitea](#forgejo-and-gitea).                                                                                                                                                                                                         |
| Bitbucket       | Save a token in the settings. See [Bitbucket tokens](#bitbucket-tokens).                                                                                                                                                                             |
| Azure DevOps    | Install [Azure CLI](https://learn.microsoft.com/en-us/cli/azure/), run `az extension add --name azure-devops`, then `az login`.                                                                                                                      |
| GitCafe         | Save a token in the settings, or set `CAFE_TOKEN` and, if needed, `CAFE_HOST`. Or install `@gitcafe/cli` and run `cafe auth login --host https://git.cafe/api`. You cannot comment on lines yet.                                                     |
| Cursor Origin   | Run `origin auth login` with [Origin CLI](https://cursor.com/docs/origin/cli), and `origin auth setup-git` if a push asks for a password. It works with private repositories over HTTPS. Pull requests that are mirrored from GitHub stay on GitHub. |
| TanStack Source | Save a token in the settings, set `SRC_TOKEN`, or run `src auth login --web`. It also shows the output of running checks, private pull requests on public repositories, and issues.                                                                  |
| Linear, Jira    | Only for issues. See [Issues](#issues).                                                                                                                                                                                                              |

You save tokens under **Settings → Projects & code → Hosts and accounts**. Variables such as `GH_TOKEN` belong in the [environment of the server](./background-service.md#configure-the-service-environment).

These sign-ins let Concordia read and write pull requests and issues. For clone, fetch and push, Git uses its own SSH key or password on the server.

## Start, clone, or publish a project

- **To begin something new**, choose **New project** in the command palette (`Ctrl+K`, or `Cmd+K` on a Mac). Concordia makes a repository in `~/.concordia/projects` with a README, an icon and a first commit. It can also create a private repository on GitHub.
- **To clone a repository**, choose **Add project** and pick a host, or paste its Git address or web page. Cloning goes on in the background, so you can already write your first message. If SSH is refused, Concordia tries HTTPS. For GitHub, it also tries SSH when HTTPS is refused. You turn on hosts other than GitHub in **Settings → Projects & code**.
- **To publish a repository that is only on your computer**, choose **Publish repository** in [Git actions](#show-git-actions). Concordia creates it on the host, adds it as `origin` and pushes your commits.

If you want clones sorted into folders like `<host>/<owner>/<repo>`, turn on **Settings → Chats → Snooze and new projects → Clone into host folders**.

## Show Git actions

The row **Git actions** has the buttons to commit, push and open a pull request for a chat. It is hidden at first. Right-click the details card of a chat and turn it on, or use **Settings → Look → Chat details**.

**Cancel** stops a push that is running. Commits that are already made stay, and a push that the host has already accepted is not undone.

## Review turn changes

The [Diff panel](./diffs.md) shows what changed. A turn is the work an agent does on one message. Its diff holds only the edits, commits and solved conflicts, and leaves out files that came in with a pull, merge or rebase. To see everything that is different from your base branch, choose the comparison of the branch.

Choose **Commits** at the top of the panel to go through the latest 100 local commits one by one. A link to a local commit also opens there, unless you turn off **Settings → Look → Diffs → Open pull requests in Concordia**. `Ctrl`+click, or `Cmd`+click on a Mac, opens it in your browser.

In a project with [several repositories](./multi-repo-projects.md), choose the repository in the Diff panel.

## Create, review, and merge pull requests

Commit, push and open a pull request with [Git actions](#show-git-actions), or ask the agent to do it. A model writes the commit messages and descriptions. **Settings → Projects & code → Commit and pull request writing** decides how: like the repository does it (**Repository conventions**) or with **Custom instructions**.

Open **Pull requests** in the sidebar to see the changes, comments, checks and commits, to ask for reviewers and to merge. Comments on lines stay on your device until you submit the review. If somebody pushes while you read, click **Load new commits** before you submit or merge.

- **Files you have read**: Check them off in the **Code** tab to fold them. They come back as **Changed** when a push changes them. With GitHub, the marks are the same as on its website. For other hosts, your Concordia server keeps them.
- **Views**: **Views → Save current view** keeps a filter and its order on this device.
- **Close several**: Hold `Shift` in the list of GitHub pull requests and drag across the rows. `Escape` cancels.
- **Agent credits**: **Settings → Projects & code → Merging → Remove agent credits when merging** removes the lines in which agents name themselves from the merge commit on GitHub. People who worked on it stay.

Not every host can do everything:

| Function                                                            | Where it works               |
| ------------------------------------------------------------------- | ---------------------------- |
| Merge by itself when all checks have passed                         | GitHub, GitLab, Azure DevOps |
| Allow workflows of a fork, open a pull request that reverts another | GitHub                       |
| Edit a comment in Concordia                                         | Not for Azure DevOps         |
| Open a declined pull request again                                  | Not for Bitbucket            |

### Review guides (beta)

A review guide is a walk through a pull request in an order that is easy to follow. It points out places to **Look closely** and puts mechanical changes at the end. Turn on **Settings → Projects & code → Issues and reviews → Review guides**. Then open the **Guide** tab of a pull request and click **Write guide**. Claude or Codex reads the change in a temporary folder that it cannot change.

In the web app, select lines at a stop to comment on them or to ask an agent about them. After a new push, choose **Rewrite guide** in the **⋯** menu. **Review guide instructions** in the same settings say what matters to you, for all projects or for one. You can also ask an agent to write guides for several pull requests.

### GitHub stacks

A stack is a row of pull requests that build on each other. The page of a pull request shows its place in the stack. **Merge stack** merges it together with every open one below it, and follows the rules and the merge queue of the branch. **Rebase stack** brings the branches on GitHub up to date from the bottom to the top. It does not touch your local files, but it can rewrite the history of the branches and start their checks again. GitCafe supports stacks too.

## Linked pull requests and watching

A chat keeps a list of its pull requests under **Linked items**. A pull request is added when Git actions, the agent, `gh pr create` or `glab mr create` opens it in the chat. You can add and remove others there or in the command palette, also from other repositories on the same host.

A pull request on a host that Concordia does not support can be linked too, but its state is not shown. Give the agent the full address, the path of the repository and the number.

Agents can read, open, change, comment on and merge pull requests of the chat's repository with your sign-in. A merge is refused if new commits arrived since the agent last read it.

### Let an agent watch a pull request

Ask the agent to watch a pull request, click the eye in the chat details, or turn it on in **Linked items**. Concordia then looks every 2 minutes and wakes the agent when

- a check fails, or all required checks have passed
- somebody else comments or reviews
- a conflict appears, or the merge queue drops the pull request
- the pull request is merged or closed

For hosts such as Forgejo that report checks separately, it also looks every 30 seconds while checks run.

The chat never settles by itself while it watches. It stays in the **Working** section while checks run, or until the end if the agent waits to do something. Watching ends when the pull request is merged or closed, or when you stop, settle or archive the chat. It also ends after 10 wakes in a row that were only about comments, or when Concordia could not read the pull request 8 times in a row. Subagents cannot watch, so the chat that started them does it.

## Issues

Open **Issues** in the sidebar, or choose **Open issues** in the command palette. You can search, filter, comment on, edit, and close or move issues of GitHub, GitLab, Azure DevOps, Forgejo, Linear and Jira Cloud. With an issue open beside a chat, **Link to this chat** adds it to the chat's **Linked items**. Agents can link issues too.

**Linear.** Save an API key in **Settings → Projects & code** and choose one or more teams for each project. You can use several Linear accounts. Agents put new issues into the first team unless you name another. Any chat can also open and change an issue of a connected workspace by its full address, as far as your Linear account allows.

**Jira Cloud.** Save the site (`yourteam.atlassian.net`), the email of your account and an [API token](https://id.atlassian.com/manage-profile/security/api-tokens) in **Settings → Projects & code**, then choose the Jira projects. You can use several sites and accounts. New issues are of the type Task, and an issue moves only along the steps of its workflow. Reactions and linked pull requests are not available. In Jira Service Management, a comment is an **Internal note** that the customer never sees, until you switch it to **Reply to customer** before you send it.

A device that was [paired with fewer rights](./remote-access.md#manage-or-revoke-access) needs `source-control:write` to change issues on another machine.

## More about accounts

### Several GitHub accounts

If `gh` is signed in with more than one account, you can choose the account for each owner of repositories, such as the organization of your company. This is in **Settings → Projects & code → Hosts and accounts → GitHub** in the web or desktop app. The **Source control** settings of a project choose it for one repository. Update the server and all your devices first, because an older version can lose these choices.

Concordia uses the first of these that exists:

1. a saved token, or `GH_TOKEN`
2. the account chosen for the repository
3. the account chosen for its owner
4. the account chosen for the host
5. the active account of `gh`

An account that `gh` no longer has is skipped.

Codex, Claude, Antigravity, OpenCode, Pi, Muse Code, Kiro and agents from the ACP Registry get the same account through `GH_TOKEN`, so their own `gh` commands use it on github.com and GHE.com. After a change, Claude uses it from the next turn. Other agents use it when their session starts again, so stop the chat or restart the server.

- Grok Build and OpenCode servers that you run yourself keep their own sign-in.
- On GitHub Enterprise Server, agents use the account that `gh` has for it.
- A provider account in which you set `GH_TOKEN` or `GITHUB_TOKEN` yourself keeps that value.

### Forgejo and Gitea

Install one of two programs and sign in:

- [`fj`](https://codeberg.org/forgejo-contrib/forgejo-cli): `fj --host https://your-server auth add-token`
- [`gt`](https://gitea.com/gitea/cli) 2.0 or newer: `gt auth login --host https://your-server`. It replaces `tea`, so sign in again if you used that. Choose it if the server is in a subfolder of its address.

If both are there, Concordia uses `fj` first. With several servers, use full addresses. If you have only `gt`, a short name such as `owner/repo` and a newly published repository go to its default server. These commands change what `gt` uses:

| To change                                                          | Run                                                            |
| ------------------------------------------------------------------ | -------------------------------------------------------------- |
| The default server                                                 | `gt config set default_host https://your-server`               |
| The account on one server                                          | `gt auth switch <user> --host https://your-server`             |
| The name of the server for SSH, if it differs from its web address | `gt config set ssh_host <ssh-host> --host https://your-server` |

### Bitbucket tokens

Bitbucket has two kinds of tokens. Save one of them in **Settings → Projects & code → Hosts and accounts → Bitbucket**. If both are there, the access token is used, so clear **Access token** when you change to an API token.

**Atlassian email and API token.** This reaches every repository that your account can reach. Click **Create an API token** under the field. Atlassian's page opens with everything selected that Concordia uses and an end after 30 days, which you can change. On the server, set `CONCORDIA_BITBUCKET_EMAIL` and `CONCORDIA_BITBUCKET_API_TOKEN` instead.

**Access token.** This reaches only the repository, project or workspace in whose settings you create it. On the server, set `CONCORDIA_BITBUCKET_ACCESS_TOKEN` instead.

| To do this                                    | An access token needs                                                                                                        | An API token needs, each ending in `:bitbucket`                                                               |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Work with pull requests                       | Read and write access to repositories and pull requests. With read access only, you can look but not open, comment or merge. | `read:user`, `read:workspace`, `read:repository`, `write:repository`, `read:pullrequest`, `write:pullrequest` |
| Let agents read the logs of a failed pipeline | Read access to Pipelines                                                                                                     | `read:pipeline`                                                                                               |
| Let agents run a pipeline again               | Write access to Pipelines                                                                                                    | `write:pipeline`                                                                                              |
| Publish new repositories                      | A token of the workspace with `repository:admin`                                                                             | `admin:repository`                                                                                            |

### Pull request sharing across environments

If one of your connected machines is not signed in to a host, it can read pull requests through another machine that is. Turn this on in **Settings → Phone & computers → Network details → Pull request sharing**, on both machines. Both must use the same account on the same host. Choose **Read PRs** or **Read and act**, and give the second one only to machines that you control. The sign-in itself never leaves its machine. Sharing is off at first.

## Troubleshooting

| Problem                                                         | What to do                                                                                                                                                                                                                                                                                |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A host shows **Not authenticated**                              | Sign in on the computer that runs the server, then click **Rescan**. For a token, check the settings or the variables of the server.                                                                                                                                                      |
| GitHub cannot be checked                                        | Update `gh` to 2.81.0 or newer, or save a token in the settings.                                                                                                                                                                                                                          |
| A push fails                                                    | Check the SSH key or password that Git uses. It is separate from the sign-in above.                                                                                                                                                                                                       |
| Concordia cannot fetch in the background, but `git fetch` works | Fetches in the background must never ask for anything, so Concordia turns off the program in `GIT_ASKPASS`. If yours never opens a window or waits, set `CONCORDIA_GIT_PRESERVE_ASKPASS=1` in the [environment of the server](./background-service.md#configure-the-service-environment). |
| A pull request from a fork is not shown at the chat             | Set the remote branch with `git branch --set-upstream-to=<remote>/<branch>`.                                                                                                                                                                                                              |
