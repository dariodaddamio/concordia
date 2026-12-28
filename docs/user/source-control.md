# Source control

Connect GitHub or another host, and work with pull requests and issues in Concordia. GitLab's merge requests are called pull requests here.

## Connect an account

Sign in on the computer that runs the Concordia server, then click **Rescan** in **Settings → Projects & code**. Tokens go into **Hosts and accounts** there.

| Host            | How to sign in                                                                                                                                                                                           |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub          | `gh auth login` with [GitHub CLI](https://cli.github.com/) 2.81.0 or newer, or a token, or `GH_TOKEN`. For GitHub Enterprise, add `--hostname`, or set `GH_ENTERPRISE_TOKEN` and `GH_HOST`.              |
| GitLab          | `glab auth login` with [GitLab CLI](https://gitlab.com/gitlab-org/cli)                                                                                                                                   |
| Forgejo, Gitea  | `fj --host https://your-server auth add-token` with [`fj`](https://codeberg.org/forgejo-contrib/forgejo-cli), or `gt auth login --host https://your-server` with [`gt`](https://gitea.com/gitea/cli) 2.0 |
| Bitbucket       | A [token](#bitbucket-tokens)                                                                                                                                                                             |
| Azure DevOps    | [Azure CLI](https://learn.microsoft.com/en-us/cli/azure/) with `az extension add --name azure-devops`, then `az login`                                                                                   |
| GitCafe         | A token, `CAFE_TOKEN`, or `cafe auth login --host https://git.cafe/api`                                                                                                                                  |
| Cursor Origin   | `origin auth login` with [Origin CLI](https://cursor.com/docs/origin/cli)                                                                                                                                |
| TanStack Source | A token, `SRC_TOKEN`, or `src auth login --web`                                                                                                                                                          |
| Linear          | An API key. Issues only. Then choose the teams of each project.                                                                                                                                          |
| Jira Cloud      | Site, email and [API token](https://id.atlassian.com/manage-profile/security/api-tokens). Issues only. Then choose the Jira projects.                                                                    |

Clone, fetch and push use Git's own SSH key or password. Variables such as `GH_TOKEN` belong in the [environment of the server](./background-service.md#configure-the-service-environment).

## Start, clone, or publish a project

| To do this                    | Choose                                                                                                |
| ----------------------------- | ----------------------------------------------------------------------------------------------------- |
| Begin something new           | **New project** in the command palette (`Ctrl+K`). It can also create a private repository on GitHub. |
| Clone a repository            | **Add project**, then a host or an address. You can write your first message while it clones.         |
| Put a local repository online | **Publish repository** in [Git actions](#show-git-actions)                                            |

## Show Git actions

The buttons to commit, push and open a pull request are hidden at first. Right-click the details card of a chat and turn on **Git actions**.

**Settings → Projects & code → Commit and pull request writing** decides how the texts are written: like the rest of the repository, or by your own instructions.

## Create, review, and merge pull requests

Ask the agent to open one, or use Git actions. Then open **Pull requests** in the sidebar to read, comment, ask for reviewers and merge.

- Comments on lines stay with you until you submit the review.
- If somebody pushes meanwhile, click **Load new commits** first.
- **Settings → Projects & code → Merging → Remove agent credits when merging** leaves the agents' names out of the merge commit on GitHub.

| Only on some hosts                                      | Where                        |
| ------------------------------------------------------- | ---------------------------- |
| Merge by itself when all checks have passed             | GitHub, GitLab, Azure DevOps |
| Allow workflows of a fork, revert a pull request        | GitHub                       |
| Merge a stack of pull requests that build on each other | GitHub, GitCafe              |
| Edit a comment                                          | All except Azure DevOps      |
| Reopen a declined pull request                          | All except Bitbucket         |
| Comment on lines                                        | All except GitCafe           |

### Review guides (beta)

A guide walks you through a pull request and shows where to **Look closely**. Turn on **Settings → Projects & code → Issues and reviews → Review guides**, then choose **Write guide** in the **Guide** tab. Claude or Codex writes it, and after a new push you can choose **Rewrite guide**.

## Let an agent watch a pull request

Ask the agent, or click the eye beside the pull request in the chat details. Concordia looks every 2 minutes and wakes the agent when:

- a check fails, or all required checks have passed
- somebody comments or reviews
- a conflict appears, or the merge queue drops the pull request
- the pull request is merged or closed

Watching ends with the pull request, or when you stop, settle or archive the chat. It also ends after 10 updates in a row that were only comments, or when Concordia fails to read the pull request 8 times in a row. Subagents cannot watch.

**Linked items** in the chat details lists the pull requests and issues of a chat. You can add and remove them there.

## Issues

Open **Issues** in the sidebar. You can search, comment on, edit and close issues of GitHub, GitLab, Azure DevOps, Forgejo, TanStack Source, Linear and Jira Cloud, and read those of GitCafe. **Link to this chat** gives one to the agent.

In Jira Service Management, a comment is an **Internal note** until you choose **Reply to customer**.

## Several GitHub accounts

If `gh` is signed in with several accounts, choose one for each owner in **Settings → Projects & code → Hosts and accounts → GitHub**, or for one project in its settings. A saved token or `GH_TOKEN` always comes first.

Agents get the same account for their own `gh` commands on github.com. Claude uses a change from the next turn, others after a restart of their session. Grok Build and an OpenCode server of your own keep their own sign-in.

## Bitbucket tokens

| Token                             | Reaches                                         | Needs                                                                                                                                                        |
| --------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Atlassian email and API token** | Everything your account can reach               | **Create an API token** opens a page with the right choices. It ends after 30 days unless you change that.                                                   |
| **Access token**                  | The repository, project or workspace it is from | Read and write access to repositories and pull requests. Pipelines: read for logs, write to run them again. Publishing: `repository:admin` in the workspace. |

If both are saved, the access token is used. On a server, set `CONCORDIA_BITBUCKET_EMAIL` and `CONCORDIA_BITBUCKET_API_TOKEN`, or `CONCORDIA_BITBUCKET_ACCESS_TOKEN`.

## Pull request sharing across environments

A computer that is not signed in can read pull requests through a connected one that is. Turn on **Settings → Phone & computers → Network details → Pull request sharing** on both. **Read and act** also lets it write. The sign-in stays where it is.

## Troubleshooting

| Problem                                             | What to do                                                                                                                             |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| A host shows **Not authenticated**                  | Sign in on the computer that runs the server, then click **Rescan**                                                                    |
| A push fails                                        | Check Git's SSH key or password                                                                                                        |
| Background fetch fails, but `git fetch` works       | Concordia turns off the program in `GIT_ASKPASS`. If yours never waits for you, set `CONCORDIA_GIT_PRESERVE_ASKPASS=1` for the server. |
| A pull request from a fork is not shown at its chat | Run `git branch --set-upstream-to=<remote>/<branch>`                                                                                   |
