# Remote access

This page explains how to use Concordia from a phone or another computer while the agents run on your own machine. It also shows how to link several machines, so that agents on one can work on another.

The machine where the agents run is called the host. It has to stay awake. Every phone, browser and desktop app that connects to it must be paired once.

## Open it on your phone

Click the phone button next to the bell, top right, or choose **Connect your phone** in the command palette. It shows a QR code. Scan it with the phone's camera, and Concordia opens in the phone's browser.

If the phone cannot reach the computer yet, the button first asks where you want to use it:

|                    | **From anywhere**                                                                                           | **Same Wi-Fi**                                                                |
| ------------------ | ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| You need           | [Tailscale](#tailscale-https), a private network between your devices, on both. The button says what to do. | Nothing                                                                       |
| Where it works     | Everywhere                                                                                                  | Only while the phone is in the same network                                   |
| Connection         | Encrypted                                                                                                   | Plain `http`, not encrypted                                                   |
| What does not work | Nothing                                                                                                     | Dictation and notifications. **Add to Home Screen** may only save a bookmark. |

The desktop app then restarts and shows the code by itself. If chats are still working, it asks first. To undo this, turn off **Tailscale HTTPS** or **Network access** under **Settings → Phone & computers → How other devices reach this computer**.

If the server was started from the command line and not by the desktop app, run `concordia pair --tailscale` on the host instead. If a [policy](./managed-policy.md) of your administrator forbids other devices, the button says so.

## Pair over a LAN or private network

To connect another computer in the same network:

- **If the host runs the desktop app**, turn on **Settings → Phone & computers → How other devices reach this computer → Network access**. The app restarts. Then create a pairing link there. It works once.
- **If the host runs only the server**, start it with `concordia serve --lan` and run `concordia pair`. This prints a QR code and a link. A link that starts with `concordia://pair` opens in the desktop app.

A paired device stays signed in while you use it. After 30 days without use, you have to pair it again.

A host can be reached in several ways, for example over the local network, Tailscale, a VPN and SSH. You find the saved ways under **Settings → Phone & computers → Environments**.

### Tailscale HTTPS

Tailscale is a separate program that connects your own devices into a private network, called a tailnet, wherever they are. Install it on both devices and sign in with the same account. Turn on [MagicDNS and HTTPS certificates](https://tailscale.com/docs/how-to/set-up-https-certificates) for the tailnet. On Linux, your user also needs the [operator permission](https://tailscale.com/docs/reference/troubleshooting/linux/linux-operator-permission).

- **In the desktop app**, turn on **Settings → Phone & computers → How other devices reach this computer → Tailscale HTTPS**. If Concordia runs only in WSL, sign in to Tailscale on Windows and keep the localhost forwarding of WSL on.
- **On the command line**, run `concordia serve --tailscale-serve` or `concordia pair --tailscale`. Concordia uses port 8443. To remove the address again, run `tailscale serve --https=8443 --set-path=/ off`.

## Desktop-managed SSH

The desktop app can set up Concordia on another machine by itself, if you can reach that machine over SSH. The machine needs Linux, or macOS on Apple silicon.

1. Open **Settings → Phone & computers → Add environment → SSH**.
2. Enter the address or the name from your SSH settings, for example `user@example.com`.

Concordia downloads what it needs to `~/.concordia/runtime` on that machine, starts a server or uses the one that runs, and forwards the port.

If it does not find your agents there, check that a login shell finds them:

```sh
ssh user@example.com 'sh -lc "command -v claude codex"'
```

If the machine asks for a second factor, such as Duo, turn on `ControlMaster` in `~/.ssh/config` on macOS or Linux and open an SSH session in a terminal first.

If you open the Concordia app on that machine itself, and the server that was started over SSH uses the same data folder, the app stops that server and takes over. This interrupts work on that server. The SSH environment then connects to the server of the app. A server of a newer version keeps running, and the app explains how to stop it.

## Browser on a remote environment

The tabs of the [built-in browser](./browser.md) belong to the host, so you and your agents see the same tabs from any device. The web app shows a picture of the page that the host sends. In the desktop app, a tab that you open loads on your computer. Requests to `localhost` go to the host through the **preview tunnel**, so choosing elements and making notes work as usual.

The desktop app can also forward a port of the host to `localhost` on your computer. Use the **Servers** list of the chat or **Forwarded ports** in the command palette. `Ctrl`+click, or `Cmd`+click on a Mac, forwards the port and opens it in your own browser.

Concordia finds the servers that your terminals and agents start, and lists them as `http://localhost:<port>`. If a server needs HTTPS or a longer address, set the **Preview URL** of the [project action](./concordia-json.md) that starts it. To stop the search for servers, set `CONCORDIA_PORT_DISCOVERY=0` for the server.

To forbid the tunnel and forwarded ports, turn off **Settings → Phone & computers → Network details → Preview tunnel** on the host, or use a [policy](./managed-policy.md#other-capabilities). Tabs that the host sends as a picture still work.

### Browser host setup

For the first tab, the host downloads a Chromium without a window, about 120 MB. [Pages that agents show you](./html-renders.md) use the same one. On Ubuntu 23.10 or newer, and in small Linux containers, run this once on the host:

```sh
sudo concordia browser setup
```

The command installs missing libraries and fonts, and an AppArmor profile that lets Chromium use its sandbox, the protection between a web page and your computer.

Never run the Concordia server as root, because the sandbox refuses root. If the sandbox cannot work on your host at all, set `CONCORDIA_SERVER_BROWSER_SANDBOX=0` in the [environment of the server](./background-service.md#configure-the-service-environment) and restart it. Pages then run without that protection.

## Balance new chats across machines

If you have the same project on several machines, Concordia can choose the machine for a new chat. Turn on **Settings → Phone & computers → Network details → Load balancing** in the web or desktop app. The setting belongs to this device. Give each machine one of the values **Prefer**, **Normal**, **Less often** or **Manual only**.

### Machines that are often offline

Concordia learns which machines are always on. A machine that is online for less than 22 hours on most days, such as a laptop, counts as often offline after two days of use. New chats then go to it only when no other machine can take them, also while it is online. Concordia also does not wait for it while another machine is connected or connecting. There is no setting for this.

## Link another environment

You can link two machines that run Concordia. Agents on the first can then start chats on the second, write to them and hand work to it.

1. Update Concordia on both machines.
2. On the first one, open **Settings → Phone & computers → Linked environments → Link**. Enter the address of the second and a pairing code from it, and choose how much access the agents get.
3. Tick **Also link … back** if agents on the second machine should also work on the first.

A link goes in one direction and does not reach machines that the second one is linked to. It ends after 30 days without use. **Forget** removes it.

Agents never get more rights on the other machine than the link allows, and never more than their own chat has. Below Full access, they can change only chats that they started, and setup scripts of a project do not run.

An agent uses the link when it [delegates a task](./subagents.md). If the machine is not linked yet, it can ask you with a card in the chat.

There are more ways to make links. You can drag from the `+` of one machine to another on the map of environments, or use **Link several…**. On the command line, run `concordia environment link <address> --pairing-code <code> --access <mode>`, or with `--from <file>` for several.

If one of the machines cannot be updated, an older version refuses links until **Settings → Labs → Linked environments** is on there, or `"linkedEnvironmentsEnabled": true` stands in its `userdata/settings.json`.

### Read a linked machine's chats

Open a delegated task, or the link of a chat on a linked machine, to follow it in the right panel. You can only read there, and files, images and pages stay on the other machine. To write in the chat, choose **Connect to interact**, which pairs your device with that machine. One click is enough if the link has Full access and you may manage access.

### Continue a chat on another machine

A chat can move to a linked machine with its conversation and its code, including commits that you have not pushed, edits and new files.

1. Update Concordia on both machines, and wait until the chat and its [subagents](#subagents-of-a-moved-chat) are idle.
2. Choose **Continue on another machine** in the menu of the chat or in the command palette.
3. Choose the machine. If it needs a link and this app is connected to it, you can set up the link there. If the project is missing, choose **Add project and move** to clone it.

The chat goes on there in a new [worktree](./project-settings.md#worktree-settings), a second working folder of the same repository. A chat with **No project** gets a new folder of its own. The copy here can only be read, and has a button that opens the chat there.

You can also ask the agent, for example with "I need to wrap up, move this to my VPS". A card in the chat then lets you choose the machine and confirm, or refuse. After you confirm, the agent finishes its reply, and the chat moves and goes on where it said it would. If you send a message before that, the move is cancelled.

#### What does not move

- Files that `.gitignore` leaves out, such as `.env`. From a chat without a project, `.env` files and `node_modules` always stay behind.
- The older part of a long conversation. The most recent messages arrive.
- Scheduled tasks that write to the chat. They stay on the old machine and turn off at their next run, so create them again on the new one.
- The checkout of the branch, if the branch is already open in another folder on the new machine. That folder is left alone, and the chat starts at its own commit without a branch.

#### When a move is refused

Nothing changes on either machine when a move is refused.

| Reason                                                                                                                | What you can do                            |
| --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| The project is not a Git repository, or has no commit yet                                                             | Run `git init` and make a commit           |
| More than 50 MB would have to move                                                                                    | Push the branch first                      |
| The branch on the other machine has commits that this one lacks                                                       | Pull them here first                       |
| The other machine has a branch of a subagent open at another commit                                                   | Switch that folder to another branch there |
| A chat without a project has more than 10,000 files and folders or more than 50 MiB                                   | Remove what the chat does not need         |
| The folder of a chat without a project has links, special files, Git repositories inside it, or names with `:` or `\` | Remove or rename them                      |
| The other machine treats two names in that folder as the same file                                                    | Rename one of them                         |

#### Submodules and large files

**Submodules** are repositories inside a repository. The other machine gets them from their own servers, so commit and push changes inside a submodule first. Its **Submodules** setting for worktrees applies. If that is **Skip**, a chat with uncommitted changes to a submodule, or to the commit that the main repository names for it, cannot move. Commit that change or choose another setting. If you want to run submodule commands in the new worktree later, run `git submodule init -- <path>` there first.

**Git LFS** keeps large files on a separate server. Before the move, commit and push new or changed LFS files, and stage any that you renamed, copied or deleted. LFS files inside a submodule cannot move. On the other machine, LFS files first arrive as placeholders. To download them, that machine needs Git LFS and a server address that it trusts. If the agent cannot check the address, it asks you.

#### Subagents of a moved chat

Let subagents finish or stop them before the move. Their chats stay on the old machine. Their tasks and last reports go along with the conversation, with older ones shortened when space is limited.

If a subagent worked in a folder of its own, commits that it did not push travel as a branch with a name like `concordia/moved/…`. The last commit of that branch holds its uncommitted changes. If a part of them was staged in another version, the commit before keeps that version. The branches also go along when the chat moves again. For work that was pushed, the report only names the commit. It also lists what had to stay, for example because of LFS files that were not pushed or the limit of 50 MB.

#### A move over a limited link

If the link has less than Full access, the chat has the same limits on the new machine as delegated work. It runs at most in the permission mode of the link, and its agent cannot change your other chats there or use the links of that machine. To lift this, open the chat there and choose **Make it a normal chat**. A move from an app that is connected to both machines does this by itself.

## Manage or revoke access

**Settings → Phone & computers** lists the pairing links and the devices that are signed in, also those over SSH. Revoke what you no longer use. On the command line, use `concordia auth`, for example `concordia auth session revoke <id>`.

Treat a pairing link or code like a password, and keep it out of logs and screenshots.

To give a device only some rights, add `--scope` to `concordia pair`, `concordia auth pairing create` or `concordia auth session issue`. You can repeat it. Examples are `orchestration:read`, `source-control:write`, `filesystem:read`, `filesystem:write` and `terminal:operate`. To change the rights of a device, pair it again with a new link.

## Desktop app as a remote only

If agents should run only on other machines, turn off **Settings → Phone & computers → Local environment** in the desktop app. It then runs no server and no WSL backend, and accepts no connections, but still controls your other hosts. If a background service on this computer uses the same Concordia folder, **Open in** still works for local files.
