# Workflows

A workflow is a script with steps that run agents, run code or ask you. Each finished step is saved, so a run goes on after a restart.

For one prompt at a set time, use a [scheduled task](./project-settings.md#scheduled-tasks-and-webhooks).

## Create a workflow

1. Turn on **Settings → Advanced → Labs → Workflows**. On a server without a window, set `"workflowsEnabled": true` in `~/.concordia/userdata/settings.json`.
2. Copy the [`concordia-workflows` skill](../../skills/concordia-workflows/SKILL.md) into the skills folder of your agent, such as `~/.claude/skills/`, and describe what you want. Or write a `.ts` file into `~/.concordia/workflows/`, or under **Definitions** in the app.

This one asks before a release:

```ts
const { workflow, step, ask, stop, title } = Concordia;

export default workflow(
  "release",
  { version: 1, payload: Schema.Struct({ name: Schema.String }) },
  Effect.fn(function* (payload) {
    yield* title(`Release ${payload.name}`);
    const notes = yield* step("notes", { returns: Schema.String }, Effect.succeed("3 fixes"));
    const answer = yield* ask("ship", {
      title: `Ship ${payload.name}? ${notes}`,
      choices: ["Ship", "Hold"],
    });
    if (Option.isNone(answer) || answer.value.choice !== "Ship") return yield* stop("held back");
    return { shipped: payload.name };
  }),
);
```

`Concordia`, `Effect`, `Schema` and `Option` need no import. When you change the steps, raise `version` and keep the old version in the file until its runs are done.

## Follow runs

Choose **Open workflows** in the command palette. **Needs you** has the open questions, **All runs** the rest. `J` and `K` move, a number and `Enter` answer, `L` opens the linked issue. The chats of agent steps open from the run and are not in the sidebar.

| What failed                             | What happens                                                            |
| --------------------------------------- | ----------------------------------------------------------------------- |
| A step with code                        | It runs again after 5, 20 and 80 minutes, or when you choose **Resume** |
| An agent step, or a step out of time    | The run waits for **Resume**                                            |
| An agent step on a computer that is off | It runs again by itself                                                 |

Cancelling a run also stops its agents and the runs it started.

## Start by itself

| Start                     | How it works                                                                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `every`                   | After each interval                                                                                                                              |
| `daily`                   | At a time of the day. The day is left out if the server is more than 10 minutes late.                                                            |
| Webhook                   | `concordia workflow hooks` lists the paths. Put the server's address in front. Limits: 1 MiB, 60 runs a minute. Repeated deliveries are ignored. |
| New issue or pull request | Concordia looks about every minute at the [hosts you connected](./source-control.md#connect-an-account)                                          |

## Options

| To do this                             | Use                                                                                                                                                                       |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Set where and how an agent works       | `workspace`, `runtimeMode`, `interactionMode`, `title`, or a linked computer                                                                                              |
| Get a result from an agent             | `returns` with a schema. The agent calls `submit_output`. Without it, you get the last message of its first turn.                                                         |
| Wait while the agent delegates         | `returns` with `quiet: "20 minutes"`, longer than the work takes. The `brief` has to tell the agent to end its turn while it waits. `timeout` counts from the first turn. |
| Sort questions                         | `asks: { kindKey: "Label" }` in the options, and `kind` in `ask(...)`                                                                                                     |
| Explain a choice, or ask for a reason  | `{ value, description, requireReason }` as a choice                                                                                                                       |
| Add links to a question                | `links: [{ label, url }]`                                                                                                                                                 |
| Label a run                            | `tags([...])`                                                                                                                                                             |
| Show a run at an issue or pull request | `subject(...)`                                                                                                                                                            |
| Limit how many runs work at once       | `concurrency: 4`, or `within("builders", { limit: 4 }, ...)` for one part. Never use the same name inside itself, because the run would wait for itself.                  |

## Commands

`concordia workflow --help` lists all of them.

| Command                                                                     | What it does                                                          |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `concordia workflow start <name> --input '<json>' --key <key>`              | Starts a run. A second start with the same key does nothing.          |
| `concordia workflow list [--status paused] [--tag <tag>] [--subject <url>]` | Lists runs                                                            |
| `concordia workflow signal '{"choice":"yes"}' --run <run> --wait <name>`    | Answers a question                                                    |
| `concordia workflow signal '<json>' --workflow <name> --channel <channel>`  | Sends a message to a waiting run. Without one, it is kept for 7 days. |
