# Prompt links

A prompt link opens Concordia with a message already written. It never sends anything by itself.

To make one, choose **Copy prompt link** in the command palette, or below a message you sent. Or write it by hand:

```text
https://concordia-host.example/new?prompt=Fix%20the%20build&repo=owner/name&provider=codex&model=gpt-5.5
https://concordia-host.example/new?pr=owner/name/123&prompt=Fix%20the%20failing%20check
```

| Part                | What it does                                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------------ |
| `prompt`            | The message, up to 8,000 characters. Needed unless `pr` is there.                                            |
| `repo`              | Opens the project of this repository, or offers to clone it. `owner/name` for GitHub, otherwise the address. |
| `pr`                | Opens the chat of this pull request, or prepares a worktree on its branch                                    |
| `provider`, `model` | Chooses them if they are set up, otherwise your default                                                      |

`https://concordia-host.example/<environment>/<thread>?prompt=…` writes into an existing chat. Concordia removes invisible characters from a prompt and warns you.

## Share a chat

**Copy chat** in the command palette copies a link to a chat. Only somebody connected to the computer of the chat can open it.

## Where a link opens

A copied link starts with the address by which other devices reach your computer, best over [Tailscale](./remote-access.md#tailscale-https). Without one, it starts with `concordia://` and opens only in the desktop app.
