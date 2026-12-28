# Workflows

This page explains how to write and run a workflow, a script that carries out several steps in a fixed order. A step can start an agent, run code or ask you something. Concordia saves the result of every finished step, so after a restart of the server a run goes on where it stopped.

Use a workflow for work with several stages, for example sort an issue, fix it, ask for approval and release. For a single prompt at a set time, a [scheduled task](./project-settings.md#scheduled-tasks-and-webhooks) is enough.

Workflows are written in TypeScript. You can let an agent write them for you.

## Enable workflows

Turn on **Settings → Advanced → Labs → Workflows** on the server that should run them. On a server without a window, set `"workflowsEnabled": true` in `~/.concordia/userdata/settings.json`. While the setting is off, runs pause, and they go on when you turn it on again.

Runs go on only while the server that started them is running.

## Create a workflow

**With an agent**, which is the easier way: copy the [`concordia-workflows` skill](../../skills/concordia-workflows/SKILL.md) into the skills folder of your agent, such as `~/.claude/skills/` or `~/.agents/skills/`, and describe what you want.

**By hand**: put a `.ts` file into `~/.concordia/workflows/`, or into the folder that `CONCORDIA_WORKFLOWS` names. You can also write it in the app, under **Definitions** on the Workflows page. To save or delete there, you need the right to use the terminal. The server notices a valid change by itself.

This example asks for approval before a release:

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

`Concordia`, `Effect`, `Schema` and `Option` are always there, so you import nothing. The name of the file can contain letters, digits, `-`, `_` and `.`. Files that start with a dot are ignored, and so are subfolders. You can keep shared code in a subfolder, and a change to it reloads the workflows that import it.

When you change the steps, raise `version` and keep the older version in the file as long as it has unfinished runs.

## Follow runs, agent chats, and failures

Choose **Open workflows** in the command palette. **Needs you** lists the questions that wait for you, and goes to the next one after each answer. **All runs** lists the recent runs, and older ones that still need you. Choose a run to answer its question, read its steps and chats, resume it or cancel it.

With the keyboard, `J` and `K` move through the list, a number and `Enter` answer a question, and `L` opens the linked issue or pull request.

Every `agent` step runs in a normal chat, which you open from the run. The sidebar does not list these chats.

| What failed                              | What happens                                                                         |
| ---------------------------------------- | ------------------------------------------------------------------------------------ |
| A step with code                         | It is tried again after 5, 20 and 80 minutes, or at once when you choose **Resume**. |
| An agent step, or one that took too long | The run pauses until you resume it.                                                  |
| An agent step whose machine was offline  | It is tried again by itself.                                                         |

Cancelling a run stops its agents and the runs it started, and cannot be undone.

Concordia keeps up to 500 skipped runs of each workflow. Change this in **Settings → Advanced → Labs → Skipped runs kept**, or with `"workflowSkippedRunsKept"` in `settings.json`.

## Triggers

A workflow can start by itself:

- **At a time.** `every` runs it again and again after an interval. `daily` runs it at a local time of the day, and leaves the day out if the server was offline and is more than 10 minutes late.
- **When another program calls it.** `concordia workflow hooks` lists the secret path of each webhook. Put the address of your server in front of it. A repeated delivery with the same number, such as `X-GitHub-Delivery`, is ignored. Requests over 1 MiB are refused, and so are more than 60 runs a minute (`429`). A [managed policy](./managed-policy.md) can forbid webhooks.
- **When an issue or pull request is opened.** Concordia looks about once a minute at the hosts you connected in **Settings → Projects & code**. Only items count that were opened after the workflow was first loaded.

## Agent steps

An agent step can have its own `workspace`, `runtimeMode`, `interactionMode` and `title`, can run on a [linked machine](./remote-access.md#link-another-environment), and can return a value of a set type with `returns`.

### Wait for delegated work

If the agent of a step hands work to others and a later step needs the result, give `Concordia.agent` a `returns` schema. Tell the agent in the `brief` to end its turn while it waits, and to call `submit_output` when the result arrives.

Without more settings, the workflow asks for a missing result as soon as the turn ends. Set `quiet` to give the agent time, and choose more than you expect the work to take. With `quiet: "20 minutes"`, the workflow asks after the chat was idle for 20 minutes, even if a delegated task still runs. `timeout: "45 minutes"` counts from the start of the first turn, and includes the wait and any corrections.

Without `returns`, the step ignores `quiet` and returns the last message of the agent at the end of its first turn. If the agent wrote nothing, you get the text `Child task completed without an assistant result.`, or an empty text from a linked machine.

## Questions, tags, and subjects

- **Kinds of questions**: Write `asks: { kindKey: "Label" }` in the options of the workflow and give `ask(...)` a `kind`. You can then filter by it under **Needs you** and with `concordia workflow questions --kind <kind>`.
- **Choices and links**: A choice can be an object `{ value, description, requireReason }`. With `requireReason`, the person has to explain the answer. `links: [{ label, url }]` adds links to the question. The answer contains `answeredAt` and `answeredBy`.
- **Tags**: `tags([...])` labels a run, so that you can filter the list.
- **Subject**: `subject(...)` with an issue, a pull request, a chat or an address says what the run is about. You can also give `{ subject }` to `start(...)`. The run then appears at that issue or pull request, and `concordia workflow list --subject <url>` finds it. Both also show runs that opened or changed the item.

## Concurrency limits

`concurrency: 4` in the options of a workflow limits how many of its runs work at the same time. To limit only a part, put it into `within("builders", { limit: 4 }, ...)`. All parts with the same name share the limit, and `limit: 1` lets only one in at a time.

Runs that wait show **Queued** and start in the order in which they came. A run that is resumed waits for its place first.

A run can block itself. Do not use `within` with the same name inside itself, or with the name of the workflow's own limit. Do not hold a place while `invoke` starts another workflow that needs the same one. Names of steps cannot start with `@pool:`.

## CLI commands

| Command                                                                     | What it does                                                                                            |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `concordia workflow start <name> --input '<json>' --key <key>`              | Starts a run. A second start with the same `--key` does nothing, also after a new version.              |
| `concordia workflow list [--status paused] [--tag <tag>] [--subject <url>]` | Lists runs. `--subject` also takes an id.                                                               |
| `concordia workflow show <run>`                                             | Shows one run.                                                                                          |
| `concordia workflow resume <run>`                                           | Resumes a run.                                                                                          |
| `concordia workflow cancel <run> [--reason '<why>']`                        | Cancels a run.                                                                                          |
| `concordia workflow questions [--kind <kind>]`                              | Lists open questions.                                                                                   |
| `concordia workflow signal '{"choice":"yes"}' --run <run> --wait <name>`    | Answers a question.                                                                                     |
| `concordia workflow signal '<json>' --workflow <name> --channel <channel>`  | Sends a message to a run that waits on a channel. If none waits yet, it is kept, by default for 7 days. |
| `concordia workflow withdraw --run <run> --wait <name> [--reason '<why>']`  | Takes a question back. `ask` then returns `None`.                                                       |
| `concordia workflow hooks`                                                  | Lists the paths of the webhooks.                                                                        |
| `concordia workflow store list`                                             | Lists values that runs share and keep.                                                                  |
| `concordia workflow store set <key> '<json>'`                               | Sets such a value.                                                                                      |
