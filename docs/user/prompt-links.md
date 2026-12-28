# Prompt links

A prompt link opens Concordia with a message that is already written. You can use it to share a prompt, or to offer a fix with one click in a comment on a pull request. The person who opens the link reads the message and sends it. A link never sends anything by itself, and never changes the permission mode, the branch or the worktree.

## Create a link

- **From a message you are writing**: Open the command palette and choose **Copy prompt link**. If the project is on a host such as GitHub, **Copy prompt link with repo and model** adds both.
- **From a message you sent**: Click **Copy prompt link** below it.
- **By hand**: Add the parts below to `/new` at your own Concordia address. Encode the text for use in an address, for example with `encodeURIComponent`.

```text
https://concordia-host.example/new?prompt=Rate%20my%20swearing
https://concordia-host.example/new?prompt=Fix%20the%20build&repo=owner/name&provider=codex&model=gpt-5.5
https://concordia-host.example/new?pr=owner/name/123&prompt=Fix%20the%20failing%20check
```

| Part       | What it contains                                                                 | What happens when the link opens                                                                                            |
| ---------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `prompt`   | The message, up to 8,000 characters. You can leave it out only if `pr` is there. | The message stands in the draft of a new chat.                                                                              |
| `repo`     | `owner/name` for GitHub, or the address of a repository                          | The draft opens in the project you last used for it. If there is none, you can choose **Clone** or **Use without project**. |
| `pr`       | `owner/name/123` for GitHub, or the address of a pull request                    | The chat that is linked to it opens. If there is none, Concordia asks and prepares a new worktree on its branch.            |
| `provider` | The ID of a provider, such as `codex` or `claude`                                | The draft uses it if it is set up. Otherwise it uses your default and says so.                                              |
| `model`    | The ID or name of a model of that provider                                       | The same as for `provider`                                                                                                  |

Without `repo` and `pr`, the draft opens without a project, on the machine you used last.

`repo` and `pr` work with every [host that Concordia supports](./source-control.md#connect-an-account). Links to other hosts are refused. For a repository that is not on GitHub, Concordia always shows the host.

You can also write into an existing chat, with `https://concordia-host.example/<environment>/<thread>?prompt=…`. If a draft is there, Concordia asks before it replaces it.

Concordia removes invisible characters from a prompt, because they can hide instructions, and warns you if there were any.

## Share a chat

**Copy chat** in the command palette copies a link to a chat. Paste it into a message, and it becomes a chip that the agent can read. Open it, and the chat appears. The link contains no key, so only somebody who is connected to the machine of the chat can see it.

It looks like `https://concordia-host.example/threads/<environment>/<thread>`.

## Which address a copied link has

A copied link starts with an address that other devices can reach. In a browser, that is the address you use yourself, unless it is `localhost`. Otherwise Concordia takes the [Tailscale HTTPS](./remote-access.md#tailscale-https) address of the host, then its address in the Tailscale network, then the one in the local network. On a private address, the link opens only for devices in that network.

If there is no such address, the link starts with `concordia://` and opens only in the desktop app. Concordia tells you so when you copy it. To get links for other devices, turn on [remote access](./remote-access.md) first. A link that you copied before keeps its old address, but you can still paste it into a message as a chip.
