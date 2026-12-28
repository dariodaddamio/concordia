# Terminal

Run commands on the computer where the chat's agent works. Press `Ctrl+J` to show or hide the terminal.

It keeps running when you disconnect, and keeps the last 5,000 lines.

| Action                     | Shortcut                                     |
| -------------------------- | -------------------------------------------- |
| New terminal, close it     | `Ctrl+N`, `Ctrl+W`                           |
| Split                      | `Ctrl+D`                                     |
| Next or previous terminal  | `Ctrl+Alt+]`, `Ctrl+Alt+[`                   |
| Scroll a page              | `Shift+PageUp`, `Shift+PageDown`             |
| Go to the beginning or end | `Ctrl+Shift+Home`, `Ctrl+Shift+End`          |
| Select all                 | `Ctrl+Shift+A`                               |
| Paste                      | `Ctrl+V` on Windows, `Ctrl+Shift+V` on Linux |

## Choose a shell

Set `CONCORDIA_TERMINAL_SHELL` to the name or path of the shell and restart Concordia. For Git Bash on Windows, run this in PowerShell:

```powershell
[Environment]::SetEnvironmentVariable('CONCORDIA_TERMINAL_SHELL', 'C:\Program Files\Git\bin\bash.exe', 'User')
```

To go back, run it with `$null` instead of the path. Agents keep their own shell.

## Links that a command opens

On Linux, a page that a command opens, such as `gh auth login --web`, follows **Settings → Extras → Browser → Open links in**. On a host without the desktop app, it opens in the [built-in browser](./browser.md) of the chat. To turn this off, set `BROWSER` yourself.
