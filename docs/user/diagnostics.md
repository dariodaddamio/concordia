# Maintenance, power, and diagnostics

This page explains what happens to running chats when Concordia restarts, how to keep the computer awake, and where to look when Concordia is slow or something fails. If the whole computer is slow, start with [What the computer is busy with](./computer-load.md).

## After a restart

A chat that was working when Concordia restarted, crashed or closed goes on by itself. If it cannot, it says what was lost and offers one button to start it again. A message that the agent never got waits for **Send now**. To decide each time yourself, turn off **Settings → Advanced → Maintenance → Continue chats after restarts**.

Background commands end with the server, and Concordia never repeats them. The agent is told at once about commands that only watch, check or serve, such as a dev server or a test run, and decides what to do. For any other command, the chat shows what stopped, and you decide with **Start again**.

Before you close the desktop app, or before Concordia restarts for an update or a setting, it lists the chats that still run and offers to wait for them. While it waits, a bar at the top names the update and the chats. There you can cancel, or go ahead after a look at what that cuts off. After 20 minutes it asks again. If the chats finish while that question is open, it goes ahead. The question does not appear when the computer shuts down, or when you stop the server with `concordia service`.

## Background activity and power

These settings are in **Settings → Advanced → Maintenance** and belong to one environment.

**Keep awake while agents work** keeps the computer from going to sleep while an agent works, or while a chat waits for the running checks of a [pull request that it watches](./source-control.md#let-an-agent-watch-a-pull-request).

**Background activity** decides when Concordia looks for news by itself, for example in Git or at the providers:

| Choice            | When it pauses                                                                                                                           |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **Balanced**      | When nobody uses the app, the computer is locked, or it saves power                                                                      |
| **Battery saver** | Also when the computer or your device runs on battery                                                                                    |
| **Performance**   | Not while any of your devices is connected                                                                                               |
| **Advanced**      | You decide, and also set how often it looks: **Git fetch interval** for remote branches, and **Provider health interval** for the agents |

The same page has [Delete now](./project-settings.md#storage-cleanup) for old worktrees and the button to [reclaim database space](./background-service.md#reclaim-database-space). Whether Concordia looks for new versions of the agents is set in **Settings → Accounts & limits → Updates and checks**.

## Where the time of a turn goes

Open **Worked for** above a finished turn. The line below it says how long the turn spent getting ready, in the model, in tools, in hooks and waiting for you, and names the slowest hook. A hook is a command of yours that the agent's tool runs at certain moments.

**Getting ready** is the time before the agent had your message, for example to save a copy of your files or to start the agent. It appears from one second. Every moment counts once, so a hook that runs before a command counts as hook and not as tool. Only Claude and Codex report their hooks. For other providers, that time is part of the model or the tools.

The parts can add up to less than the whole. Concordia leaves out time that it cannot assign: waiting for an account or a new worktree, a turn that was cut off by a restart or by a new message, background work that started the agent again, or saving a lot of output at the end. Turns from before Concordia measured this have no such line.

When a hook blocks a command or a message, or takes too long, the chat says which one, what it said and what you can do.

## Diagnostics view

**Settings → Advanced → Maintenance → Diagnostics** shows what the server of one environment does:

- the latest and most common failures, and the slowest operations. **Open logs folder** leads to the complete logs.
- processor and memory use now and over time
- the programs that the server started, which you can also stop there
- the export of this data to a [receiver of your own](./telemetry.md#export-diagnostics-to-your-own-opentelemetry-receiver)

## Inspect local trace files (`concordia trace`)

The server writes down how long each of its operations took, in trace files. This command summarizes them in a terminal on the host, with times, failures and interruptions:

```sh
concordia trace summary                        # the 25 most frequent operations
concordia trace summary --since 30m            # only the last 30 minutes
concordia trace summary --since 2h --limit 50
```

If your data is not in `~/.concordia`, add `--base-dir <path>` or set `CONCORDIA_HOME`.
