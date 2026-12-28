# Running Concordia in the background

Run the Concordia server without an open window, for example on a computer that is always on. If you leave the desktop app open, you don't need this.

1. Make the [`concordia` command](./install.md#command-line) available.
2. Run `concordia up` as your normal user. It installs the service and asks how other devices may reach it.
3. Run `concordia pair` to [connect a device](./remote-access.md).

| To do this                                        | Run                                           |
| ------------------------------------------------- | --------------------------------------------- |
| See how other devices reach it                    | `concordia status`                            |
| See whether it runs, and where its log is         | `concordia service status`                    |
| Restart it                                        | `concordia service restart`                   |
| Install or repair it without questions            | `concordia service install`                   |
| Open it to your network, or close it              | `concordia up --lan`, `concordia up --no-lan` |
| Remove the service                                | `concordia service uninstall`                 |
| Remove the service, the command and its downloads | `concordia uninstall`. Your chats stay.       |

On Linux, it is a systemd user service that starts with the computer. On Windows, it runs while you are signed in, so lock the screen when you leave.

## Configure the service environment

Write variables into `~/.concordia/service.env`, one in each line, and run `concordia service restart`:

```dotenv
CONCORDIA_PORT=3873
CONCORDIA_HOST=127.0.0.1
```

Put a value with spaces or `#` in quotes. `$HOME` and the like are not replaced. With a secret in the file, run `chmod 600 ~/.concordia/service.env`. `PATH` and `CONCORDIA_HOME` cannot be set here.

## When the host is in trouble

The sidebar warns you about each computer that runs your agents. You can hide a notice for a while.

| Notice                       | What it means                                 |
| ---------------------------- | --------------------------------------------- |
| **Low on memory**            | Little memory is free                         |
| **Almost out of disk space** | The disk with Concordia's data is nearly full |
| **Machine overloaded**       | Work waits for the processor                  |
| **Disk I/O waits**           | Programs wait for the disk                    |

On Linux, `concordia service protect` keeps the system from ending the server when memory runs out. Run `concordia service restart` afterwards. `--undo` removes the protection.

## Troubleshooting

| `concordia service status` says       | What to do                                              |
| ------------------------------------- | ------------------------------------------------------- |
| `linger-disabled`                     | Run `sudo loginctl enable-linger "$(id -un)"`           |
| `linger-unavailable`                  | Check that `systemd-logind` runs                        |
| `user-manager-unavailable`            | Run `systemctl --user status` in a normal login session |
| `service-disabled`, `service-stopped` | Look at the log, then run `concordia service install`   |
| `restart-pending`                     | Run `concordia service restart`                         |

## Reclaim database space

If the database has 1 GiB or more of free space, **Settings → Advanced → Maintenance** shows **Reclaim**. No agent works meanwhile, which can take over an hour. It needs free disk space of about twice your data.

On the command line, close Concordia first. `concordia doctor` asks before each repair, `--dry-run` only shows it, and `--fix` does it.
