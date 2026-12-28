# Subagents and delegation

This page explains how one agent hands work to others, how you follow them, and which account they use. A chat can, for example, let one agent do research while another writes code, with different models, in separate folders or on different machines. The chat that hands out the work is called the parent chat.

## Two kinds of subagents

|                           | Delegated by Concordia                                                                                                                                       | Built into the provider                                  |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------- |
| Who can do it             | Agents that have Concordia's tools                                                                                                                           | Claude, Codex, Grok Build, Antigravity, fx and Pi        |
| What the agent can choose | The provider and model, a [worktree](./project-settings.md#worktree-settings) of its own, or a [linked machine](./remote-access.md#link-another-environment) | What the provider allows                                 |
| Can you write to it?      | Yes, it is a chat with its own message box                                                                                                                   | No, you can only read. Write to the parent chat instead. |
| Where it asks permission  | In its own chat, and the parent chat shows it too                                                                                                            | In the parent chat, with the name of the subagent        |

You start both by asking. To say which model should do a task, type `@` and a part of its name in your message, such as `@opus` or `@opus:opencode`. The parent chat keeps its own model.

## Follow and manage subagents

Click the line with the work time in the parent chat to unfold it, and choose a subagent to see what it does. It opens as a tab in the right panel. `Ctrl`+click, or `Cmd`+click on a Mac, opens it in the main view instead. To make that the default, change **Settings → Chats → How chats read → Open subagents and side chats in**.

**Stop** in the parent chat also stops the subagents that it delegated to. To archive the parent chat, first wait for its delegated tasks or cancel them.

A delegated subagent never gets more rights than the [permission mode](./permission-modes.md) of its parent chat allows. It also cannot [watch a pull request](./source-control.md#let-an-agent-watch-a-pull-request), which the parent chat does instead.

A task on a linked machine runs there as a normal chat and wakes the parent chat when it is done. You can [read it from here](./remote-access.md#read-a-linked-machines-chats).

## Which account a task uses

A task runs on the account of its parent chat, unless you or the agent name another one. If you gave your accounts [roles](./accounts.md#choose-what-an-account-is-for), a chat on a **Lead** account hands its tasks to a **Worker** account, and a chat on a Worker account cannot delegate.

## When the account of a task is used up

If the account of a task has already reached its limit, the task follows [your order of accounts](./accounts.md#go-on-at-a-usage-limit), like any chat. When another account is free, the task starts there with the same instructions, and a row in its chat says so.

If no account is left, or switching is off, the task waits and starts by itself when the account is back. Its chat and [Needs attention](./needs-attention.md) say which account it waits for and until when. The parent chat shows **Limited** in the sidebar once its own turn is over. The agent of the parent chat learns what the task waits for and which accounts are free at no extra cost. It can cancel the task and give it to one of those.

You can also decide yourself. Open the chat of the task and choose **Another account** to start there now, or **Do not continue then** to end the wait. **Stop** in the parent chat ends it too.

A task on a linked machine uses the accounts and the order of that machine. The agent of the parent chat sees that it runs, but not which account it waits for.
