# Remote access

Use Concordia from a phone or another computer, and let your computers work together. The agents keep running on the host, the computer with your code, which has to stay awake.

## Open it on your phone

1. Click the phone button beside the bell.
2. Choose where you want to use it, if Concordia asks:

   |               | **From anywhere**                     | **Same Wi-Fi**                                    |
   | ------------- | ------------------------------------- | ------------------------------------------------- |
   | You need      | [Tailscale](#tailscale-https) on both | Nothing                                           |
   | Connection    | Encrypted                             | Not encrypted                                     |
   | Does not work |                                       | Dictation, notifications, and mostly the app icon |

3. Scan the code with the phone's camera.

To put it among your apps, choose **Add to Home Screen** in the browser's menu.

<img src="./images/phone.webp" alt="A new chat on a phone" width="260">

## Connect another computer

| The host runs   | Do this                                                                                                                                                      |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The desktop app | Turn on **Settings → Phone & computers → How other devices reach this computer → Network access**, or **Tailscale HTTPS**. Then create a pairing link there. |
| Only the server | Run `concordia serve --lan` or `concordia serve --tailscale-serve`, then `concordia pair`                                                                    |

A pairing link works once. A device stays connected until it was not used for 30 days.

### Tailscale HTTPS

[Tailscale](https://tailscale.com) connects your own devices into a private network. Install it on both devices with the same account, and turn on [MagicDNS and HTTPS certificates](https://tailscale.com/docs/how-to/set-up-https-certificates). On Linux, your user needs the [operator permission](https://tailscale.com/docs/reference/troubleshooting/linux/linux-operator-permission). Concordia uses port 8443. `tailscale serve --https=8443 --set-path=/ off` removes the address.

## Desktop-managed SSH

The desktop app can set up Concordia on a computer that you reach over SSH, with Linux or macOS on Apple silicon.

Open **Settings → Phone & computers → Add environment → SSH** and enter, for example, `user@example.com`.

- If it does not find your agents, check `ssh user@example.com 'sh -lc "command -v claude codex"'`.
- If you open the Concordia app on that computer, it takes over from the server and interrupts its work.

## Browser on a remote environment

In the desktop app, a browser tab you open for another computer loads on yours, and `localhost` leads to the host. `Ctrl`+click a server in the **Servers** list to open it in your own browser. In a web browser, you see a picture of the page.

To forbid tunnels to the host, turn off **Settings → Phone & computers → Network details → Preview tunnel** there. To stop the search for servers, set `CONCORDIA_PORT_DISCOVERY=0`.

### Browser host setup

On Ubuntu 23.10 or newer, and in small containers, run this once on the host:

```sh
sudo concordia browser setup
```

It installs libraries, fonts and an AppArmor profile, so that Chromium can use its sandbox. Don't run the server as root. If the sandbox cannot work, `CONCORDIA_SERVER_BROWSER_SANDBOX=0` turns this protection off.

## Balance new chats across machines

If a project is on several computers, Concordia can choose one for each new chat. Turn on **Settings → Phone & computers → Network details → Load balancing** and set **Prefer**, **Normal**, **Less often** or **Manual only** for each. A computer that is online for less than 22 hours on most days is used only when no other can take the chat.

## Link another environment

With a link, agents on one computer can start chats and hand work to agents on another.

1. On the first computer, open **Settings → Phone & computers → Linked environments → Link**.
2. Enter the address and a pairing code of the second, and choose the access.
3. Tick **Also link … back** if it should work in both directions.

A link ends after 30 days without use, and **Forget** removes it. Below Full access, agents can change only the chats they started. **Link several…** makes many links at once, and so does `concordia environment link --from <file>`.

You can read the chats on the other computer beside yours. To write in one, choose **Connect to interact**.

### Continue a chat on another machine

1. Update Concordia on both and wait until the chat is idle.
2. Choose **Continue on another machine** in the menu of the chat, or ask the agent.
3. Choose the computer.

The chat goes on there in a new worktree, with its commits, changes and new files. The copy here can only be read.

| Does not move                            | What to do                 |
| ---------------------------------------- | -------------------------- |
| Files that Git ignores, such as `.env`   | Copy them yourself         |
| Scheduled tasks that write to the chat   | Create them again there    |
| Changes in submodules, new Git LFS files | Commit and push them first |

| If the move is refused                                                                         | What to do                           |
| ---------------------------------------------------------------------------------------------- | ------------------------------------ |
| No Git repository, or no commit                                                                | Run `git init` and make a commit     |
| More than 50 MB to move                                                                        | Push the branch first                |
| The other computer has newer commits on the branch                                             | Pull them here first                 |
| A branch of a subagent is open there                                                           | Switch that folder to another branch |
| A chat without a project has over 10,000 files, over 50 MiB, links, or Git repositories inside | Remove what it does not need         |

Unpushed work of subagents travels on branches named `concordia/moved/…`. With less than Full access, the chat keeps the limits of the link. Choose **Make it a normal chat** there to lift them.

## Manage or revoke access

**Settings → Phone & computers** lists pairing links and devices. Revoke those you no longer use, here or with `concordia auth session revoke <id>`. Keep pairing links secret.

To give a device fewer rights, pair it with `concordia pair --scope <right>`, which you can repeat. Examples: `orchestration:read`, `source-control:write`, `filesystem:write`, `terminal:operate`.

If this computer should only control others, turn off **Settings → Phone & computers → Local environment**.
