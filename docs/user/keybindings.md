# Keybindings

This page lists the most useful keyboard shortcuts and shows how to change them. `mod` means `Ctrl` on Windows and Linux and `Cmd` on a Mac.

**Settings → Keyboard & general → Keybindings** in the web and desktop app has every command with its shortcut. You can change each one there. **Unassign** in the menu of a row frees its keys, and **Reset to default** restores them.

## Common shortcuts

| Action                                                                     | Shortcut      |
| -------------------------------------------------------------------------- | ------------- |
| Open the command palette                                                   | `mod+K`       |
| Start a new chat                                                           | `mod+N`       |
| Start a chat without a project                                             | `mod+Alt+N`   |
| Show or hide the sidebar                                                   | `mod+B`       |
| Show or hide the terminal                                                  | `mod+J`       |
| Show or hide the diff                                                      | `mod+D`       |
| Open what [needs attention](./needs-attention.md)                          | `mod+Shift+Y` |
| Open the [review](./reviews.md) a chat waits on                            | `mod+Alt+R`   |
| Search in the chat                                                         | `mod+F`       |
| Settle the chat                                                            | `mod+Shift+S` |
| Undo unpin, settle, snooze, archive or a discarded draft, within 5 seconds | `mod+Z`       |

In a web browser, some of these belong to the browser, for example `mod+N`. See [Reserved and platform shortcuts](#reserved-and-platform-shortcuts).

## Common composer shortcuts

The composer is the field you write messages in.

| Action                                 | Shortcut        | Good to know                                                                                                                     |
| -------------------------------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| New line                               | `Shift+Enter`   | Works with every send key.                                                                                                       |
| Start or finish dictation              | `mod+Shift+D`   | `Escape` discards it. See [Voice input](./voice-input.md).                                                                       |
| Start a new chat in the background     | `mod+Alt+Enter` | Opens the next empty draft at once. In a new chat, `mod+Enter` does the same.                                                    |
| Send and go to the next chat           | `mod+Enter`     | In a chat where no agent works.                                                                                                  |
| Queue instead of steer, or the reverse | `mod+Enter`     | While the agent works. See [Send while the agent is working](./composer.md#send-while-the-agent-is-working), also for the queue. |
| Choose the model                       | `mod+Shift+M`   | Inside, `mod+Shift+Up` and `mod+Shift+Down` change the provider.                                                                 |
| Choose the effort                      | `mod+Shift+E`   | `Ctrl+Shift+,` lowers it and `Ctrl+Shift+.` raises it without the menu, on a Mac too.                                            |
| Choose the permissions                 | `mod+Shift+A`   |                                                                                                                                  |
| Choose the machine                     | `mod+Shift+H`   | You can give **Composer: Cycle Host** a shortcut to change it without the menu.                                                  |
| Choose the checkout or a new worktree  | `mod+Shift+X`   | `mod+Shift+L` takes the last worktree again.                                                                                     |
| Choose the Git branch                  | `mod+Shift+G`   |                                                                                                                                  |

In **Settings → Keyboard & general → Send shortcut** you choose whether `Enter` or `mod+Enter` sends. If it is `mod+Enter`, add `Shift` to the other shortcuts with `mod+Enter`.

In the model picker, `Left` or `Shift+Tab` goes to the list of providers. `Right` goes back to the search, or on to the effort levels. `Up`, `Down` and `Enter` choose.

### On a question card

`Enter` sends your answer, and `Ctrl+Enter` (`⌘+Enter` on a Mac) asks the agent something instead. The arrow keys move between the options. `Enter` on an option selects it, and a second `Enter` sends. A number selects its option, and while you type, `Alt` with the number does. With [several questions](./decision-cards.md#when-several-questions-wait), `Enter` goes to the next one and sends all answers on the last.

## Copy pull request and chat references

`mod+Shift+C` copies the address of the open pull request. If none is open, it copies a link to the chat that becomes a chip in a message. `mod+Shift+K` copies the number of the pull request, such as `#42`. In the settings, the two are called **Copy Link or Chat** and **Copy Number**.

## Find

`mod+F` searches in the part of the window you are in. `Enter` and `Shift+Enter` go through the results, and `Escape` closes the search.

| Where                                   | What it searches                                                                                          | Command           |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------- | ----------------- |
| Chat                                    | All messages and plans of the chat                                                                        | `chat.find`       |
| Diff, or **Code** tab of a pull request | All files that are loaded. Files with results unfold. Very large diffs may not have loaded all files yet. | Cannot be changed |
| PDF                                     | The document                                                                                              | `preview.find`    |
| Browser tab in the desktop app          | The page. If the page uses `mod+F` itself, open the **⋮** menu of the browser.                            | `preview.find`    |

You cannot search in browser tabs of the web app or in tabs that another machine sends as a picture.

## Commands with special behavior

- **Stop the agent**: `Escape` (`thread.stop`) stops the running turn. It does nothing while a dialog, a menu or the search is open, or while you are in a text field that is not an empty composer.
- **Go through the chats**: In the desktop app, `Ctrl+Tab` and `Ctrl+Shift+Tab` go through the chats of the sidebar in their order, and `mod+1` to `mod+9` open the first nine. To see the numbers while you hold `mod`, turn on **Settings → Look → Sidebar → Chat shortcut numbers**.
- **Go through the chats you visited**: Give `thread.recent.next` and `thread.recent.previous` a shortcut. If it has `Ctrl`, hold `Ctrl` to see the list, press `Tab` to move, and release `Ctrl` to open the chat. `Escape` cancels.
- **Back and forward**: `mod+[` and `mod+]` go through the pages you visited.
- **Undo**: `mod+Z` also undoes several actions of the same kind in a row.

These commands have no shortcut until you give them one:

| Command                                  | What it does                                                                                                                                     |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `thread.previousTurn`, `thread.nextTurn` | Goes to your previous or next message in the chat                                                                                                |
| `chat.citeSelection`                     | Cites the selected text of a reply, like **Cite**                                                                                                |
| `thread.toggleRead`                      | Marks the last result of the chat as read or unread                                                                                              |
| `thread.regenerateTitle`                 | Writes a new title for the chat                                                                                                                  |
| `thread.popout`                          | Opens the chat in a window of its own, or brings it back. Desktop app only. First turn on **Settings → Advanced → Labs → Chat pop-out windows**. |

## Reserved and platform shortcuts

A web browser keeps some shortcuts for itself. Give the command another shortcut if you use Concordia in one.

- `mod+W` closes the terminal you are in, the tabs you selected in the right panel, or the open tab. In a browser it closes the browser tab, so give `rightPanel.close` and `terminal.close` another key, such as `Alt+W`.
- `mod+Shift+T` opens the last closed tab of the right panel again, one after the other. A browser tab starts with a new session.
- `mod+1` to `mod+9` and `Ctrl+Tab` work only in the desktop app. To use `mod+1` to `mod+9` in a browser too, remove the condition `isDesktop` in the settings.
- In a terminal, `Ctrl+B` does not hide the sidebar, because `tmux` uses it. On a Mac, `Cmd+B` still does.

## Desktop quit shortcut

To quit the desktop app, hold `mod+Q` for 1.2 seconds or press it twice within half a second. In **Settings → Keyboard & general → Quit shortcut**, you can change this from **Hold** to **Double press** or **Direct**. Quitting from the menu of the app works at once.

## Edit the configuration file

You can also write shortcuts into `~/.concordia/userdata/keybindings.json` on the computer that runs the server. The file holds a list of rules:

```json
[
  { "key": "mod+g", "command": "terminal.toggle" },
  { "key": "mod+shift+g", "command": "terminal.new", "when": "terminalFocus" }
]
```

When Concordia gets new default shortcuts, it adds them at the start and leaves commands that you changed alone. It ignores a rule that is wrong. If it cannot read the file at all, the defaults apply.

### Rule shape and key syntax

Every rule needs a `key` and a `command`. Join keys with `+`. The keys `mod`, `cmd` or `meta`, `ctrl` or `control`, `alt` or `option`, and `shift` can stand in front of another key. A [project action](./concordia-json.md) has the command `script.{id}.run`, for example `script.test.run`.

### When conditions

`when` says in which situation the rule applies. Combine conditions with `!` (not), `&&` (and), `||` (or) and parentheses:

```json
{ "key": "mod+j", "command": "terminal.toggle", "when": "terminalOpen && !terminalFocus" }
```

You can use `terminalFocus`, `terminalOpen`, `previewFocus`, `previewOpen`, `rightPanelOpen`, `modelPickerOpen`, `usagePageOpen`, `composerFocus`, `composerEmpty`, `editableFocus`, `draftThreadRoute`, `turnRunning`, `isMac`, `isWeb` and `isDesktop`. A name that Concordia does not know counts as false. Keep `!terminalFocus` in a rule that should leave the keys to programs in the terminal.

### Precedence

If several rules match, the last one in the file wins, also when they belong to different commands. Put special rules after general ones.
