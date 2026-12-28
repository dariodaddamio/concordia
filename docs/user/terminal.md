# Terminal

This page explains how to use the terminals in Concordia, choose another shell, and what happens when a command opens a web page. A terminal runs on the host, the computer where the agents of the chat run. It keeps running when your device disconnects, and its output is there when you come back.

Press `mod+J` to show or hide it. `mod` is `Ctrl`, or `Cmd` on a Mac.

## Scrollback and navigation

The server keeps the last 5,000 lines of each terminal, up to 8 MiB.

| Action                         | Windows and Linux                            | macOS                             |
| ------------------------------ | -------------------------------------------- | --------------------------------- |
| Scroll one page up or down     | `Shift+PageUp`, `Shift+PageDown`             | The same                          |
| Go to the beginning or the end | `Ctrl+Shift+Home`, `Ctrl+Shift+End`          | `Cmd+Shift+Home`, `Cmd+Shift+End` |
| Select all output              | `Ctrl+Shift+A`                               | `Cmd+A`                           |
| Paste                          | `Ctrl+V` on Windows, `Ctrl+Shift+V` on Linux | `Cmd+V`                           |
| Next or previous terminal      | `Ctrl+Alt+]`, `Ctrl+Alt+[`                   | `Cmd+Shift+]`, `Cmd+Shift+[`      |

`Ctrl+A` stays with the shell, where it goes to the start of the line.

## Choose a shell

New terminals use the normal shell of the system. To use another one, set the variable `CONCORDIA_TERMINAL_SHELL` for the Concordia server to its name or full path, without quotes or options. The commands of agents and the scripts of a project do not change.

For Git Bash on Windows, run this in PowerShell. Then quit Concordia completely and open it again:

```powershell
[Environment]::SetEnvironmentVariable('CONCORDIA_TERMINAL_SHELL', 'C:\Program Files\Git\bin\bash.exe', 'User')
```

Use `bin\bash.exe` and not `git-bash.exe`. To go back, run the same command with `$null` instead of the path.

## Links that open a browser

Some commands open a web page, for example `gh auth login --web`. If the host runs Linux, Concordia decides where the page opens:

- **In the desktop app on that host**, it follows **Settings → Extras → Browser → Open links in**. That is your default browser, or a tab in the [built-in browser](./browser.md) if you choose it.
- **On any other host**, such as a server without a screen, the page opens as a tab in the built-in browser of the chat, so you can see it.

The address also appears in the terminal, unless the command hides its output. Local files and other addresses that are not `http` or `https` open in the default browser of the host.

On Windows and macOS, and if the path of Concordia's data folder contains spaces or quotes, commands open pages as they always do. The same is true if you set the variable `BROWSER` yourself, even to nothing. You can do that in the profile of your shell, in the environment that starts Concordia, or in the variables of a provider. If a provider's variables remove `BROWSER`, it stays removed.

## fish shell

Concordia starts `fish` with the option `no-query-term`, because it would start slowly otherwise. This replaces the `fish_features` that you saved in fish. To keep your own, or to turn `query-term` on again, set `fish_features` in the environment that starts Concordia.
