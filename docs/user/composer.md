# Messages and context

Write a message, add files and other context to it, and send more while the agent works.

## Attach files

Drag files into the message box, paste them, or use the attach button. You can send once they are uploaded.

| What                      | Limit                                                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Text                      | 120,000 characters. Pasted text of 32 KiB or more becomes a file. `Ctrl+Shift+V` pastes it as text.                       |
| Files                     | 100 in one message                                                                                                        |
| Images                    | 10 MiB each, 80 MiB together. Larger ones are made smaller.                                                               |
| Other files               | 50 MiB each, or 2 GiB when the chat runs on this computer or you reach it directly over Tailscale                         |
| Folders, desktop app only | No limit. Drag one in or choose **Folder…**. The agent reads it where it is, so the chat has to run on the same computer. |

The provider can have lower limits. Of a video, most agents get only the path.

## Context in your message

| Type                           | To add                                                                              |
| ------------------------------ | ----------------------------------------------------------------------------------- |
| `#` and a number or word       | A pull request of the repository                                                    |
| `@` and part of a chat title   | A chat, which the agent can read. You can also drag it in from the sidebar.         |
| `@` and part of a caption      | Something the agent [showed beside the chat](./html-renders.md)                     |
| `@` and a word of an entry     | An entry of the [board](./board.md), or the whole board, as it reads at that moment |
| `@` and part of a project name | The folder of another project on the same computer                                  |
| `@` and a model                | The name of a model, such as `@opus`, to say who should do a task                   |
| `$` and a name                 | A skill, a file with instructions for one kind of task                              |
| `:` and the name of a skill    | The text of the skill, which you can change before you send it                      |

To answer a part of a reply, select it and click **Cite**. The pencil on the quote adds a comment. You can quote several parts in one message.

![A comment on a quote that waits in the message box](./images/comments.webp)

### Attach a window

In the desktop app, you can attach a picture of any window with its title and text. Turn on **Settings → Extras → SnapShots**, then press the shortcut in that window. On Windows, it is both `Shift` keys together. On Linux, it needs Wayland, and outside GNOME, KDE Plasma 6, Hyprland and Niri only the picture is sent. **Include app text** turns the text on or off.

## Send while the agent is working

**Queue** keeps your message until the turn ends. **Steer** puts it into the running turn. Choose which one your send key does in **Settings → Chats → Follow-up behavior**.

| Shortcut           | What it does                                 |
| ------------------ | -------------------------------------------- |
| `Ctrl+Enter`       | Sends with the other of the two              |
| `Ctrl+Shift+Enter` | Sends the oldest waiting message now         |
| `Alt+Up`           | Opens the newest waiting message for editing |

Waiting messages are at the end of the chat. There you can edit, reorder and remove them, or choose **Send now**. If you stop the agent, they wait until you click **Resume** or send a new message.

## Change or reuse a message

| To do this                    | Do this                                                                                           |
| ----------------------------- | ------------------------------------------------------------------------------------------------- |
| Bring back a sent message     | Press `Up` in the empty message box                                                               |
| Put a draft away              | Press `Ctrl+S`, and again in the empty box to get it back. You can keep up to 100 on this device. |
| Go back to an earlier message | Choose **Edit from here** below it                                                                |

**Edit from here** removes the later messages from the chat and from the agent's memory. **Revert and keep changes** leaves your files alone. **Revert files too** puts them back, with your own edits, and works only in a worktree that no other chat uses. A push or another action outside the folder stays.

## Commands

Type `/` to see them all. Commands of the agent have to be at the start of the message.

| Command                                                | What it does                                                                                 |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| `/fork`                                                | Copies the chat into a new one                                                               |
| `/clear`                                               | Starts a fresh session in the same chat. The agent forgets what came before.                 |
| `/compact`                                             | Lets the agent summarize the chat. A full chat gets a [map](./portable-handoffs.md) instead. |
| `/side`                                                | Asks in a [side chat](./thread-sidebar.md#side-chats)                                        |
| `/goal`                                                | Sets a [goal](#goals)                                                                        |
| `/usage`, `/model`, `/permissions`, `/config` and more | Open a window, a menu or a page in Settings. `/help` lists them all.                         |

If the agent has a command of the same name, it is listed as, for example, `/status (agent)`.

After you change skills, plugins or MCP servers, choose **Restart agent session** in the command palette.

### Goals

With Codex, Claude and OpenCode 2.2.5 or newer, an agent can work over several turns until something is true, for example `/goal all tests in packages/api pass`. `/goal` shows the goal and `/goal clear` removes it. Codex and OpenCode also have `/goal pause` and `/goal resume`. A new goal interrupts a running turn.

### See which skills were used

A turn names the skills it loaded next to **Worked for**. The chat details list all of them. **(read)** means that the agent opened the file of the skill. Only Claude, Codex and Pi also list skills that you mention with `$`.

Click a skill in a chat to read its instructions beside the chat. Point at it to see what it does, copy the path of its file, or go to where the agent used it with **Show in chat**. In the message box, choose **View instructions** in the card of the skill.

## Tell agents the time

An agent does not notice how much time passes between two messages. Turn on **Settings → Chats → Writing messages → Tell agents the time** to add a line like this for the agent only:

```text
[Sent Sunday, 27 Dec 2026, 08:04 Europe/Berlin, 7 h 12 min after the last activity in this chat]
```

## More settings

These are in **Settings → Chats → Writing messages**, except the last one:

| Setting                        | What it does                                                                                                 |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| **Suggest next prompt**        | Offers your next message in the empty box. `Tab` accepts it. Each one is a request that counts to your plan. |
| **Rich text composer**         | Shows Markdown formatting while you type                                                                     |
| **Show skills in slash menu**  | Lists skills under `/` too                                                                                   |
| **Accounts & limits → Models** | Adds a model that the list does not show, except for Antigravity                                             |

## Look at files

Click a file, image or link in the chat to open it beside the chat. PDF, Markdown, HTML, CSV and Mermaid files open as finished pages, and **Open source** shows the text. For a file with a password, enter it and choose **Unlock**. Files outside the chat's folder are read-only.
