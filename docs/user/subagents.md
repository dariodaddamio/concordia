# Subagents and delegation

Let one agent hand work to others, with other models, in other folders or on other computers.

Ask for it in your message. To name the model, type `@` and part of its name, such as `@opus`.

|                        | Delegated by Concordia                                                                                                                                          | Built into the agent                           |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Which agents can do it | All that have Concordia's tools                                                                                                                                 | Claude, Codex, Grok Build, Antigravity, fx, Pi |
| Where the work runs    | On any account or model, in its own [worktree](./project-settings.md#worktree-settings), or on a [linked computer](./remote-access.md#link-another-environment) | Where the agent decides                        |
| You can write to it    | Yes                                                                                                                                                             | No, write to the main chat                     |

## Follow them

Unfold the line with the work time in the main chat and click a subagent. It opens beside the chat.

**Stop** in the main chat also stops the subagents it delegated to. A subagent never gets more rights than the main chat has, and its questions show up there too.

## Which account a task uses

A task runs on the account of the main chat, unless you or the agent name another one. With [roles](./accounts.md#choose-what-an-account-is-for), a **Lead** account hands its tasks to a **Worker**.

If the account is at its limit, the task goes to the next one in [your order](./accounts.md#go-on-at-a-usage-limit), or waits for the reset. You can choose **Another account** in the chat of the task. A task on a linked computer uses the accounts there.
