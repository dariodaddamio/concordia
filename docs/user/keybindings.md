# Keybindings

Look up and change shortcuts, and use Concordia without a mouse. On a Mac, press `Cmd` where `Ctrl` stands here, unless the table says otherwise.

**Settings → Keyboard & general → Keybindings** lists every command. Click one to change its keys. **Unassign** frees them, and **Reset to default** brings them back.

| Action                                                                               | Shortcut                                   |
| ------------------------------------------------------------------------------------ | ------------------------------------------ |
| Command palette                                                                      | `Ctrl+K`                                   |
| New chat, new chat without a project                                                 | `Ctrl+N`, `Ctrl+Alt+N`                     |
| Previous or next chat                                                                | `Ctrl+Shift+[`, `Ctrl+Shift+]`             |
| One of the first nine chats (desktop app)                                            | `Ctrl+1` to `Ctrl+9`                       |
| Back and forward                                                                     | `Ctrl+[`, `Ctrl+]`                         |
| Sidebar, right panel                                                                 | `Ctrl+B`, `Ctrl+Alt+B`                     |
| Terminal, diff, browser                                                              | `Ctrl+J`, `Ctrl+D`, `Ctrl+Shift+J`         |
| Open a file, search in all files                                                     | `Ctrl+P`, `Ctrl+Shift+F`                   |
| [Needs attention](./needs-attention.md), [board](./board.md), [review](./reviews.md) | `Ctrl+Shift+Y`, `Ctrl+Alt+K`, `Ctrl+Alt+R` |
| Search in the chat, diff, PDF or page                                                | `Ctrl+F`                                   |
| Settle the chat, undo                                                                | `Ctrl+Shift+S`, `Ctrl+Z`                   |
| Copy a link to the pull request or chat                                              | `Ctrl+Shift+C`                             |
| Close a tab, open it again                                                           | `Ctrl+W`, `Ctrl+Shift+T`                   |
| Quit the desktop app                                                                 | Hold `Ctrl+Q`, or press it twice           |

## While you write

| Action                                 | Shortcut                                                                            |
| -------------------------------------- | ----------------------------------------------------------------------------------- |
| Send, new line                         | `Enter`, `Shift+Enter`                                                              |
| Stop the agent                         | `Escape`                                                                            |
| Send and open the next chat            | `Ctrl+Enter`                                                                        |
| Queue instead of steer, or the reverse | `Ctrl+Enter` [while the agent works](./composer.md#send-while-the-agent-is-working) |
| Dictate                                | `Ctrl+Shift+D`                                                                      |
| Model, effort, permissions             | `Ctrl+Shift+M`, `Ctrl+Shift+E`, `Ctrl+Shift+A`                                      |
| Computer, worktree or cloud, branch    | `Ctrl+Shift+H`, `Ctrl+Shift+X`, `Ctrl+Shift+G`                                      |
| Less or more effort                    | `Ctrl+Shift+,`, `Ctrl+Shift+.` (`Ctrl` on a Mac too)                                |

**Settings → Keyboard & general → Send shortcut** changes the send key to `Ctrl+Enter`. The other shortcuts with `Ctrl+Enter` then need `Shift` too.

In a web browser, `Ctrl+N`, `Ctrl+W` and some others belong to the browser. Give those commands other keys.

## Without a mouse

- `F6` and `Shift+F6` go from one part of the window to the next. In a web browser, use `Ctrl+F6`.
- In the sidebar, the arrow keys move, `Enter` opens, `F2` renames and `Shift+F10` opens the menu.

For screen readers, **Settings → Questions & alerts → Screen reader** has two settings. **Screen reader announcements** reads the state of the open chat, also messages or every step. **Screen reader window title** puts the state into the window title.

## Edit the configuration file

You can also write shortcuts into `~/.concordia/userdata/keybindings.json` on the computer with the server:

```json
[
  { "key": "mod+g", "command": "terminal.toggle" },
  { "key": "mod+shift+g", "command": "terminal.new", "when": "terminalFocus && !isMac" }
]
```

`mod` is `Ctrl`, and `Cmd` on a Mac. A [project action](./concordia-json.md) has the command `script.<id>.run`. If several rules match, the last one counts.

`when` can combine these names with `!`, `&&`, `||` and parentheses: `terminalFocus`, `terminalOpen`, `previewFocus`, `previewOpen`, `rightPanelOpen`, `modelPickerOpen`, `usagePageOpen`, `composerFocus`, `composerEmpty`, `editableFocus`, `draftThreadRoute`, `turnRunning`, `isMac`, `isWeb`, `isDesktop`.
