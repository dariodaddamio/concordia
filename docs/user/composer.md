# Messages and context

This page explains how to write a message to an agent, add files and other context to it, and send more while the agent works. The field you write in, at the bottom of a chat, is called the composer.

In the shortcuts on this page, `mod` means `Ctrl` on Windows and Linux and `Cmd` on a Mac.

## Formatting

The composer shows Markdown formatting while you type, and shows the raw characters again when the cursor enters the formatted text. The agent receives exactly the Markdown you typed.

You start a list, quote, heading, line or code block the way Markdown does, with `- `, `1. `, `- [ ] `, `> `, `# `, `---`, or ` ``` ` and `Enter`.

| Where         | Key                 | What it does                                                     |
| ------------- | ------------------- | ---------------------------------------------------------------- |
| List or quote | `Shift+Enter`       | Adds the next line. On an empty line, it ends the list or quote. |
| List or quote | `Tab`, `Shift+Tab`  | Moves the line in or out.                                        |
| Code block    | `Enter`             | Starts a new line with the same indentation.                     |
| Code block    | `Tab`, `Shift+Tab`  | Moves the selected lines in or out.                              |
| Code block    | ` ``` ` and `Enter` | Ends the block. Two blank lines do the same.                     |

To write plain text without live formatting, automatic lists and the wrapping of selected text, turn off **Settings → Chats → Writing messages → Rich text composer**.

## Limits and large pastes

A message can have up to 120,000 characters. When you paste 32 KiB of text or more, or so much that the message would become too long, Concordia attaches the text as a file. Press `mod+Shift+V` to paste it into the message instead.

## Attach files

Drag files into the composer, paste them, or choose them with the attach button. They upload to the computer the chat runs on as soon as you attach them, and you can send when all uploads are finished. If you reload the page before that, attach the files again.

| What                   | Limit                                                                                                                                                               |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Files in one message   | 100                                                                                                                                                                 |
| Images                 | 10 MiB each, 80 MiB together. Larger pictures are made smaller automatically, and HEIC and HEIF photos become JPEG.                                                 |
| Other files and videos | 50 MiB each. In the web and desktop app, 2 GiB each when the chat runs on this computer or on one you reach directly over Tailscale. An environment can allow less. |

The provider and the model can have lower limits. An agent gets the path of a video, not the video itself. Only [Antigravity](./providers-antigravity.md#skills-and-attachments) hands supported videos to Gemini models.

In the desktop app, you can also give the agent a whole folder when the chat runs on the same computer. Drag the folder onto the composer, or choose **Folder…** from the attach button. This adds the path and uploads nothing, so the size does not matter. The agent reads the folder where it is.

## Context in your message

Files, terminal output, review comments, notes from the browser, pull requests and other chats appear in your text as chips, small labels at the place of your cursor. Click a chip to look at it or open its source. Chips stay when you copy the text or [stash](#prompt-stash) it. Images also appear as small pictures above the composer. Any other file exists only as its chip, so deleting its last chip removes the file.

Type one of these characters to add something:

| Type                       | To add                                                                        | What the agent gets                                                                                          |
| -------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `#` and a number or word   | A pull request of the current repository                                      | A reference to it. Pull requests linked to the chat come first. This works in the web and desktop app.       |
| `@` and part of a title    | A chat on the same or a linked machine                                        | A reference. The agent reads the chat when it needs it.                                                      |
| `@` and part of a caption  | Something an agent [shows beside the chat](./html-renders.md#beside-the-chat) | The picture, page, video, diagram or note with its name. Web addresses are not listed.                       |
| `@` and part of a name     | A project on the same machine                                                 | The full path of its folder. The chat stays in its own folder, and the permissions of the agent still apply. |
| `@` and a model or company | A model, such as `@opus` or `@opus:opencode`                                  | The name of the model, for example to say who should do a task. The chat keeps its own model.                |

You can also drag a chat from the sidebar onto the composer or paste a copied chat link. If the chat is on a machine that is not linked, Concordia attaches a copy of its text as a file instead.

## Quote an assistant response

Select text in a reply of the agent, or in an opened plan, and click **Cite** beside it. The quote appears in your message as a chip. Click its pencil to write a comment, or the chip itself to go back to the source.

You can cite several passages and comment on each. They go to the agent together with your next message, and they count toward its length.

![Two comments that wait in the message field](./images/comments.webp)

## Send while the agent is working

A message that you send while the agent works can wait or go in at once. **Queue** keeps it until the current turn ends. **Steer** puts it into the running turn, if the agent can take it. A turn is the work an agent does on one message.

Choose which of the two your send key does in **Settings → Chats → Follow-up behavior**. The choice belongs to this device. These shortcuts work whatever you chose:

| Shortcut                       | What it does                                                                                                                    |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `mod+Enter`                    | Sends with the other of the two. If your send key is already `mod+Enter`, add `Shift`.                                          |
| `mod+Shift+Enter`              | Sends the oldest waiting message now, also while you type.                                                                      |
| `Ctrl+Enter`                   | Does the same outside of text fields. On Windows and Linux it also works in an empty composer, on a Mac always in the composer. |
| `Alt+Up`, `Option+Up` on a Mac | At the start of the composer, opens the newest waiting message for editing. In an empty composer, `Up` alone is enough.         |

None of them works while a terminal has the focus. You can change them in [Keybindings](./keybindings.md): the commands are `thread.steerQueuedMessage` and `thread.editQueuedMessage`. If you give the second one another key, `Up` brings back [sent messages](#recall-a-sent-prompt) instead.

Commands such as `/compact` always wait for the end of the turn. Only [goal](#goals) commands do not.

## Queued messages

Messages that wait appear at the end of the chat. Each one has these controls:

- **Send now** puts it into the running turn. A command moves to the front of the queue instead.
- The pencil opens the message with its attachments in the composer. Your draft is kept.
- The handle changes the order. Drag it, or press and hold it first on a touch screen. Click it to move the message to the top or the bottom. From the keyboard, press `Space` on the handle, move the message with the arrow keys, `Home` or `End`, and press `Space` to drop it or `Escape` to cancel.
- Removing a message cancels it.

When you stop the agent or the server restarts, the queue pauses and keeps its order. Click **Resume** in an empty composer or send a new message to go on. If the provider can continue its own session, **Resume** sends no new message.

## Recall a sent prompt

In the web and desktop app, press `Up` in an empty composer to bring back the messages you sent in this chat, and `Down` to go forward again. Older ones load as you reach them. The text comes back with its mentions of chats and machines, and becomes a normal draft as soon as you change it. While a message waits in the queue, `Up` opens the newest one for editing. It skips messages of a guest.

## Edit an earlier prompt

In the web and desktop app, choose **Edit from here** under a message you sent. The chat goes back to the point before that message, and the message returns to the composer. Concordia asks what should happen to your files:

- **Revert and keep changes** goes back in the chat only.
- **Revert files too** also puts the files back as they were before that message. This undoes your own edits as well. You can choose it only for a chat in its own [worktree](./project-settings.md#worktree-settings), when no other chat or running session uses that folder.

The later messages disappear from the chat and from the memory of the agent's session. The provider has to support this. It does not undo what the agent did outside the folder, such as a push, and it does not change a separate memory that the provider keeps.

## Prompt stash

In the web and desktop app, press `mod+S` to put the current draft with its attachments away, once its uploads are finished. Press it again in an empty composer to get the draft back. If you have several, a menu opens.

The stash holds up to 100 drafts in this browser or app, and nothing is deleted from it by itself. A draft with uploaded files can only come back in the environment it was written for. Uploads that were not sent expire after 24 hours: choose **Attach again** or remove them before you send.

## Suggested next prompt

After a turn, the empty composer can suggest your next message. Press `Tab` or `Right` to accept it, or `Escape` to remove it. Claude, Pi, Codex from version 0.165 of its command line tool, and [ACP agents](./providers-acp.md) that offer it support this.

Each suggestion is one request to the model, mostly answered from its cache, and counts toward your plan. It never runs a tool. To stop suggestions, turn off **Settings → Chats → Writing messages → Suggest next prompt**. Every environment has its own setting, and a chat that is open can need a restart of its session before it follows a change.

## Tell agents the time

A model does not notice how much time passes between two messages. Turn on **Settings → Chats → Writing messages → Tell agents the time**, and each message starts with a line like this one:

```text
[Sent Sunday, 27 Dec 2026, 08:04 Europe/Berlin, 7 h 12 min after the last activity in this chat]
```

Only the agent gets the line. The chat, copied text, search and titles do not show it. Pauses under ten minutes are left out. If a message waited in the queue for more than a minute, the line also says when it was delivered.

The time zone is that of the device you write on. Messages from schedules, scripts and other chats use the time zone of the computer that runs the agent. A message that starts with a command or a skill stays as you wrote it.

Each environment has its own setting, and a change applies to the next message.

## Custom models and defaults

A new chat starts with the provider, model and options you used last, unless the project sets a model of its own. If you do not choose a reasoning level or service tier, the default of the provider applies.

To add a model that the list does not show, open **Settings → Accounts & limits → Models** in the web or desktop app. Antigravity does not support this, because it uses the models of your account.

To give a built-in model another name on all your devices, add it to `userdata/settings.json` on the server:

```json
{
  "providerInstances": {
    "codex": {
      "driver": "codex",
      "config": { "customModels": [{ "slug": "gpt-5.5", "name": "Team GPT" }] }
    }
  }
}
```

## Commands and skills

Type `/` for commands and `$` for skills. A skill is a file with instructions for one kind of task, which the agent loads when it needs them. The lists show what the environment and provider of the chat offer. The `/` menu contains skills too, unless you turn off **Settings → Chats → Writing messages → Show skills in slash menu**.

`/model` and `$` skills work on any line. Commands of the provider have to be at the start of the message.

| Command    | What it does                                                                                                                                                                                     |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/fork`    | Opens a new chat with the conversation up to the last finished reply.                                                                                                                            |
| `/clear`   | Starts a fresh session in the same chat. Earlier messages and diffs stay visible above a line, **New session**.                                                                                  |
| `/compact` | Lets the provider summarize the conversation, if it can. Concordia itself starts [a fresh session with a map](./portable-handoffs.md#when-the-context-is-nearly-full) when a chat gets too long. |
| `/side`    | Asks a question in a [side chat](./thread-sidebar.md#side-chats).                                                                                                                                |

After you add or change skills, plugins or MCP servers, choose **Restart agent session** in the command palette. Your next message then uses them.

You can also put the instructions of a skill into your message as text. Type `:` and the name of the skill, choose it, and change the text as you like before you send it. The file of the skill stays as it is. This works for skills whose file is on the machine of the chat and can be read completely. For all others, use `$`.

To see how full the context of a chat is, turn on **Settings → Look → Chat details → Context window**.

### Commands that open a window

In the web and desktop app, these commands open a window, a menu or a settings page and send nothing. `Escape` brings you back to your draft or to the open question.

| Commands                                                       | What they open                                   |
| -------------------------------------------------------------- | ------------------------------------------------ |
| `/context`, `/cost`, `/status`, `/usage`, `/agents`, `/skills` | Facts about this chat                            |
| `/model`, `/effort`, `/mode`, `/permissions`                   | The menus of the composer                        |
| `/config`, `/keybindings`, `/theme`, `/mcp`, `/doctor`         | Pages in Settings                                |
| `/hooks`, `/memory`                                            | Where the agent keeps those files                |
| `/resume`                                                      | A search for chats                               |
| `/update`                                                      | The version. It asks before it updates anything. |
| `/feedback`                                                    | [Send feedback](./feedback.md)                   |
| `/help`                                                        | This list, with a description of each command    |

Some agents have a command of the same name. The menu then lists both, the second one as `/status (agent)`. Choosing that one sends the command to the agent and keeps your draft, and so does **Send to the agent** in the window. Both wait while a question or a request is open, because a new message would close it. A command with text after it, such as `/status today`, always goes to the agent.

While you edit a queued message, these commands are plain text. A chat in its own window opens settings and search in the main window, and closing them brings you back to the chat.

### See which skills were used

Next to **Worked for**, a turn names the skills it loaded, as soon as the agent loads one. Click a name to go to that place in the chat. The row there says whether you asked for the skill or the agent chose it. Open the row to see the skill's file, if it is known, and what the skill was given. If you hide tool calls, the click leads to the message that started the turn.

The chat details list every skill of the chat, the last used first, with how often and when. A skill that a subagent loaded has the subagent's name and opens its chat.

The list shows what was loaded, not what was followed. A loaded skill stays in the agent's memory for the session, so it can still be at work in a turn that does not name it. **(read)** means that the agent only opened a file named `SKILL.md`, which it can also do for other reasons.

Which skills appear depends on what the agent reports:

| Agent                                             | Skills it loads by itself                                                          | Skills you mention                                                                                |
| ------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Claude                                            | Shown                                                                              | Shown, with `$` or as a command. Of several in one message, Claude gets only the last as a skill. |
| Codex                                             | Shown as read                                                                      | Shown, with `$`                                                                                   |
| OpenCode                                          | Shown                                                                              | Not shown                                                                                         |
| Pi                                                | Shown as read                                                                      | Shown                                                                                             |
| Grok Build, Antigravity, fx, Kiro, Muse Code, ACP | Shown if the agent reports reading the file, or loads it with a tool named `Skill` | Not shown                                                                                         |

## Goals

With Codex, Claude and OpenCode 2.2.5 or newer, a goal lets the agent work on over several turns until something is true. Send for example `/goal all tests in packages/api pass`.

| Command                       | What it does                                                                                                                                                    |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/goal` and a condition       | Sets the goal. If the agent works, this interrupts the turn, unless you queue the message.                                                                      |
| `/goal`                       | Shows the current goal.                                                                                                                                         |
| `/goal clear`                 | Removes it. This interrupts the agent only when it works on the goal.                                                                                           |
| `/goal pause`, `/goal resume` | Pauses the goal or goes on, with Codex and OpenCode. Pausing interrupts the agent only when it works on the goal; going on interrupts the turn like a new goal. |

When you stop the agent, Codex and OpenCode pause the goal. Claude ends the turn and keeps the goal for your next message.

## Attached files

Click the chip of a file, in a draft or in a sent message, to look at it. Code and JSON appear in color. Markdown, HTML, CSV and TSV can be shown as a page or as source. Audio files play, and you can look through the folders of a ZIP file. If a file on another machine is larger than the limit for previews, choose **Load anyway**.

If a file has a password, enter it and choose **Unlock**. This works for supported PDF, ZIP, Office and OpenDocument files, and the password is used only on your device. Ebooks with copy protection need a reader that supports it.

## Images and videos in messages

Click an image or a video, or a link to one, to see it larger. Right-click it to save it or to copy its path or address.

A link to a file points to the file on the machine of the chat. When that file is moved or deleted, the preview stops working, so save a copy of anything you want to keep.

## Files outside the workspace

A file outside the folder of the chat opens read-only when you follow a link of the agent. An HTML file from there cannot load scripts, styles or images that lie beside it.

To copy a web address or the full path of a file, hover its link and click the copy icon beside it. From the keyboard, press `Tab` on the link to reach the icon. On a touch screen, touch and hold the link for its menu.

## Pages, tables and diagrams in the file viewer

Markdown, HTML, CSV, TSV, Mermaid and PDF files open as finished pages. HTML pages run apart from Concordia and cannot reach your session. A link to a line opens the source at that line.

To read or edit the source, hover the link and choose **Open source**, or use the button at the top of the file. This changes only the tab of that file. On a touch screen, touch and hold the link.

## Voice input

Press the microphone button or `mod+Shift+D` in the web or desktop app to dictate. See [Voice input](./voice-input.md) for where the sound goes and how to set it up.

## Read replies aloud

Concordia can read a finished reply to you. First choose who speaks, under **Settings → Extras → Voice → Read aloud → Speech provider**, and listen to the preview:

| Speaker                          | Where the text goes                                                    |
| -------------------------------- | ---------------------------------------------------------------------- |
| System voices                    | They run on your device                                                |
| **Local model**                  | To your environment and no further                                     |
| Grok TTS, OpenRouter, ElevenLabs | Through your environment to that company, which charges its API prices |

Then choose **Read aloud** beside a reply. Choose it again, or leave the chat, to stop. Code blocks are skipped unless you turn off **Skip code blocks**.

While it reads, the paragraph and the word are highlighted, and the chat scrolls along until you scroll away. A small player above the composer pauses, stops, changes the speed and brings you back to the word. Click a word in the reply to go on from there, or select text and choose **Read from here**.

ElevenLabs reports when each word is spoken. For Grok TTS, OpenRouter and local models, the highlighted word is an estimate, unless you download **Word timing** (about 200 MB) on the same settings page. Your environment then matches words and sound, and starts exactly at a word you click instead of at its sentence. Words that are not in the Latin alphabet stay an estimate.

### API keys

Grok TTS, OpenRouter and ElevenLabs use the same saved API keys as dictation. For OpenRouter, you can choose **Sign in with OpenRouter** instead, and OpenRouter makes a key for your environment after you agree. If your environment is neither on this computer nor reachable over HTTPS, OpenRouter shows a code to paste into Concordia.

### Local speech models

Download a model once on the same settings page. The list shows models for your language first. Clear the filter to see all of them.

| Model                                        | Size         | Good to know                                                                                                                |
| -------------------------------------------- | ------------ | --------------------------------------------------------------------------------------------------------------------------- |
| Kokoro, the default                          | about 220 MB | Natural English voices, also Spanish, French, Hindi, Italian and Portuguese                                                 |
| Qwen3-TTS 1.7B                               | about 2.8 GB | Sounds the most natural and reads numbers and units best, in ten languages. Needs a graphics card and about 7 GB of memory. |
| Qwen3-TTS 0.6B                               | about 2 GB   | Nearly as good and lighter                                                                                                  |
| Kale TTS, Piper, Kitten TTS Mini, Pocket TTS | tiny         | Fast without a graphics card                                                                                                |

Models with recorded voices imitate speakers from the LibriTTS-R audiobook recordings. A few models may not be used commercially, and their descriptions say so.

Concordia uses a copy that is already in the Hugging Face cache. In the web and desktop app, you can also paste the path of a copy elsewhere and choose **Use existing**. Local models run on Windows, macOS, and Linux with glibc 2.28 or newer. They use the graphics card through Vulkan on Windows and Linux and through Metal on Macs with Apple silicon.
