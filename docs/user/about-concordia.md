# What Concordia is

Concordia is a desktop and web app for Windows and Linux. It runs coding agents such as Claude Code and Codex side by side, under your own accounts.

It does not contain a model and does not sell access to one. It starts the command line tools of the providers on your computer and shows their work in one window. The tools use the sign-in that you gave them.

![A chat with a decision card](./images/decision-card.webp)

_The pictures in these pages come from a test copy with a sample project and made-up accounts._

## Not T3 Code

Concordia is an unofficial fork of T3 Code. T3 Tools, Inc. has nothing to do with it. **Settings → Advanced → About** says so too.

|                          | T3 Code                  | Concordia                                                                                |
| ------------------------ | ------------------------ | ---------------------------------------------------------------------------------------- |
| Data folder              | `~/.t3`                  | `~/.concordia`                                                                           |
| Port                     | 3773                     | 3873                                                                                     |
| App ID                   | its own                  | `io.github.dariodaddamio.concordia`                                                      |
| Hosted sign-in and relay | yes                      | none                                                                                     |
| Usage analytics          | yes                      | none, see [what leaves the computer](./behind-the-scenes.md#what-leaves-the-computer)    |
| Phone                    | apps for iOS and Android | the web app in the phone's browser, over [Tailscale](./remote-access.md#tailscale-https) |
| App updates              | automatic                | found and downloaded by the app, [installed when you click](./install.md#update)         |

Both can be installed at the same time. They share no data folder and no port. They do share the accounts of Claude Code and Codex on your computer, because those belong to the command line tools.

## What Concordia adds

- [Several accounts](./accounts.md) per provider, with one button to add a Claude or Codex account.
- [Going on with your next account](./accounts.md#go-on-at-a-usage-limit) when one reaches its usage limit.
- [Usage limits](./usage.md#subscription-limits) of every account in one place, and a meter in each chat.
- [Decision cards](./decision-cards.md) that show the evidence next to the question.
- [Reviews](./reviews.md) of several pictures, pages or files in one window.
- [One list of what waits for you](./needs-attention.md), and a short recap when you come back to a chat.
- A [map of the chat](./portable-handoffs.md) when a chat moves to a fresh session.
- [Commands that open a window](./composer.md#commands-that-open-a-window) and post nothing.

![The list with a question and a flag](./images/needs-attention.webp)

![The recap at the top of a chat](./images/recap.webp)

What is still missing is in the [status table](../status.md).

## Names that are still from T3 Code

What agents and projects use has Concordia's own names since 25 December 2026. The old names keep working where something still uses them: chats, saved permissions, schedules and prompts, [workflow files](./workflows.md) that use `T3`, a project's `t3.json`, commands that read `T3_` variables, branches that start with `t3/`, and linked machines on an older version.

A few names stay the same:

- Codex and other agents see `T3 Code` as the name of the app that starts them, because the models they offer can depend on it.
- A message that another chat or a schedule sent starts with `[T3 Code: …]` for the agent that gets it. Tools outside Concordia tell such messages from yours by these words.
- `concordia pair --help` still lists three `relay:` permissions, because saved sessions hold them. They no longer do anything.
- The helper `t3-resource-monitor`, sign-in cookies, and names that Concordia uses to talk to its other versions.

If you wrote an old name into the files of an agent, this happens:

- **Claude's permission rules** for `mcp__t3-code__…` in your settings or a project's still apply. Hooks, and the tool lists of your own subagents and skills, do not: write `mcp__concordia__…` there, without `t3_`.
- **Other agents** match their own rules by name. Change `t3-code` to `concordia` in them.
