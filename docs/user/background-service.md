# Running Concordia in the background

This page shows how to run the Concordia server as a background service, so that you can reach your computer without an open window or terminal. This is useful on a server, or on a computer that is always on. If you use the desktop app and leave it open, you do not need it.

A service works on Linux, macOS and Windows. Run all commands on this page on the host, the computer where your agents run, as your normal user.

## Manage the service

First make the `concordia` command available, see [Command line](./install.md#command-line). Then run:

```sh
concordia up
```

It installs the service and asks how other devices may reach it. To connect a device later, run `concordia pair` or `concordia up` again. Concordia never writes pairing codes into logs.

| To do this                                        | Run                           |
| ------------------------------------------------- | ----------------------------- |
| See how other devices reach the host              | `concordia status`            |
| Install or repair the service without questions   | `concordia service install`   |
| See whether it runs, and where its log is         | `concordia service status`    |
| Restart it                                        | `concordia service restart`   |
| Stop it and do not start it again with the system | `concordia service uninstall` |
| Remove the service, the command and its downloads | `concordia uninstall`         |

`concordia uninstall` keeps your data in `~/.concordia/userdata` and the file `service.env`.

## Local network access

At first, only programs on the host itself can reach the service. `concordia up --lan` opens it to your local network and Tailscale, and `concordia up --no-lan` closes it again. Anyone in these networks can then reach the port, but needs a pairing code to get in.

[Remote access](./remote-access.md) explains how to connect a phone or another computer.

## Platform support

| System  | How the service runs                                                                                                                                                                              |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Linux   | As a systemd user service. It starts with the computer and goes on after you sign out, if lingering is on for your user. [Troubleshooting](#troubleshooting) shows how to turn that on.           |
| Windows | Through the Task Scheduler, as `concordia-<domain>-<user>`, without a window. It runs while you are signed in and starts again if it ends. Lock the screen instead of signing out when you leave. |

## Configure the service environment

Settings of the server that are not in the app are environment variables. Write them into `~/.concordia/service.env`, one in each line:

```dotenv
CONCORDIA_PORT=3873
CONCORDIA_HOST=127.0.0.1
```

Then run `concordia service restart`. The file stays when you update or install again.

- A value is used exactly as it stands. Put it in quotes if it contains spaces or `#`. Variables such as `$HOME` are not replaced.
- If the file contains a secret, run `chmod 600 ~/.concordia/service.env`, so that only you can read it.
- `concordia up --lan` writes `CONCORDIA_LAN=true` here. `CONCORDIA_HOST` counts more than `CONCORDIA_LAN`.
- You cannot set `PATH`, `CONCORDIA_HOME`, `CONCORDIA_BOOT_SERVICE_UNIT` or `CONCORDIA_SERVICE_LAUNCHER_CONTEXT` here.

## When the host is in trouble

If a computer that runs your agents is short of something, the sidebar says so:

| Notice                       | What it means                                                                              |
| ---------------------------- | ------------------------------------------------------------------------------------------ |
| **Low on memory**            | Little memory is free. On Linux, this can appear before memory runs out.                   |
| **Almost out of disk space** | The disk with Concordia's data and worktrees is nearly full.                               |
| **Machine overloaded**       | Work waits for the processor. On Windows, the processor was above 90 percent for a minute. |
| **Disk I/O waits**           | Some programs wait for the disk.                                                           |

A computer that is only busy shows nothing. If several computers are in trouble, one notice covers them all. On Linux, the notice names the agents that use the most memory or processor time, and you can force one to stop. Their chats also have a warning icon in the list.

You can hide the notice until the problem is over, for an hour or until tomorrow, on this device only. A different problem still appears, and the icons at the chats stay. If you hid it until the problem is over, it can come back when the problem returns, or when no device was connected to that computer for a while. For a computer with an older version, only the choices with a time exist.

### Keep the server responsive under memory pressure (Linux)

On Linux, agents run with a lower priority than the server. If memory runs out, the system can still end the server. This command protects it:

```sh
concordia service protect
```

It shows what it will change, asks you, and then asks for your `sudo` password. It can also protect Tailscale and SSH. Run `concordia service restart` afterwards, so that the protection takes effect. `concordia service protect --undo` removes it.

## Troubleshooting

`concordia service status` shows the path of the log and what is wrong:

| Status                                | What to do                                                                                                                                                           |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `linger-disabled`                     | Run `sudo loginctl enable-linger "$(id -un)"`, on another computer with `ssh -t your-server '...'`. Then try again as your normal user. Never run Concordia as root. |
| `linger-unavailable`                  | Run `loginctl show-user "$(id -un)" --property=Linger`, and check that `systemd-logind` runs.                                                                        |
| `user-manager-unavailable`            | Run `systemctl --user status` in a normal login session to check that systemd works for your user.                                                                   |
| `service-disabled`, `service-stopped` | Look at the log and at `systemctl --user status concordia.service`, then run `concordia service install`.                                                            |
| `restart-pending`                     | Run `concordia service restart` to change to the version that was installed.                                                                                         |

## Reclaim database space

Concordia deletes old internal records by itself and keeps your conversations. In a database from an older version, the free space can stay in the file. If it is 1 GiB or more, **Settings → Advanced → Maintenance** shows a **Reclaim** button. Concordia restarts for this, and no agent works until it is done.

You can do the same on the command line. First close the desktop app and any server that you started by hand:

```sh
concordia doctor             # asks before each repair
concordia doctor --dry-run   # only shows what it would do
concordia doctor --fix       # does what it recommends, without questions
```

If you use the background service, the command stops and starts it for you. The repair needs free disk space of about twice the size of your data, in the temp folder (`TMPDIR` or `/var/tmp`) and beside the database. A large database can take more than an hour.

`concordia doctor` can also offer to delete `state.sqlite`, the backup of the database from before version 0.1.0. It offers this only if all active projects and chats are in the new database, and `--fix` never deletes it.
