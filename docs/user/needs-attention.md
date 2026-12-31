# Needs attention

The bell at the top lists what waits for you in all chats, and what finished. Click it or press `Ctrl+Shift+Y`.

<img src="./images/needs-attention.webp" alt="The list with an approval, a question, a chat at its usage limit, a command to run and a letter to accept when you have time, and a finished chat" width="384">

## What waits for you

The number on the bell counts these. The longest wait comes first, failures last.

| Item                 | What you can do in the list                                             |
| -------------------- | ----------------------------------------------------------------------- |
| Question or approval | Answer it if it is short, otherwise open its chat                       |
| Step for you         | Open the link or copy the command, then click **Done**                  |
| Something to check   | Look at it, then **Accept** or **Say what to change**                   |
| Usage limit          | **Continue now**, **Do not continue then** or **Another account**       |
| Blocked command      | [Allow it once](./blocked-commands.md) with **Accept**, or **Decline**  |
| Stopped by a restart | See what was lost and choose **Start again**                            |
| Failed turn          | Open the chat. The item goes when the chat runs again or you settle it. |

Snoozed chats and finished plans are not in the list.

## When you have time

Agents also leave you things that no work waits for: a small decision, a pull request to merge, a command to run, a draft to read. They stand in their own group, below what waits for you.

- They are not in the number on the bell and send no notification, and their chat does not count as waiting.
- They stay until you answer them, also when the chat goes on, is settled, or Concordia restarts.
- Your answer goes to the chat as a message, so its agent goes on with it, however long ago it asked.
- Concordia never runs a command from the list. Copy it and run it yourself.
- A step to merge a pull request goes by itself once Concordia sees that it is merged.
- They do not go along when you move their chat to another computer.

Close one with the X if you do not want it. **Dismissed** lists the last ones, and **Bring back** opens one again. In the chat, **Open** next to an item shows its [card](./decision-cards.md). An agent can change or take back what it asked for.

On another computer with an older Concordia, this group is missing. The items are still there after an update.

## What finished

A gray dot on the bell means that chats finished while you were elsewhere. Each one shows the beginning of its last reply, and the pages, pictures and files the agent made. Click one to open it.

A chat leaves the list once you have seen its result and what the agent showed you, on any device. **Mark all as seen** clears the list, and **Undo** brings it back for ten minutes.

## Where was I

When you come back to a chat, the chat details begin with what happened since: a line for each finished turn, failures, tasks, pull requests, up to three commits, and the number of changed files. Click a line to go there. While a turn still runs, it shows what the agent said last.

If the chat details are closed or have no room beside the chat, open them with **Toggle chat details** at the top. The list waits there until you see it or write in the chat.

<img src="./images/recap.webp" alt="The chat details with four finished turns and four changed files" width="296">

## Notifications and sound

Choose notifications, sound or both in **Settings → Questions & alerts → Alerts**, and test them with **Try it**. They apply to this device and only while Concordia is open.

If nothing appears on Windows, turn off **Do not disturb** and allow Concordia under **Settings → System → Notifications**.

On Windows, a dot on the taskbar icon shows the state of all chats. Turn it off with **Status on the app icon**.

| Dot                  | Meaning                       |
| -------------------- | ----------------------------- |
| Orange with a number | So many things wait for you   |
| Green                | There is finished work to see |
| Blue                 | Agents are working            |

On Linux, only the number shows.

## Issues that need a decision

GitHub issues can be in the list too. In **Settings**, choose the project and turn on **Show issues that need a decision**. It lists open issues with the label `needs-decision`, or another label you set.

Click an issue to read and answer it. **Comment and remove label** posts your answer on GitHub, and **Close issue** closes it without a comment. The list is updated every ten minutes. Your GitHub account needs at least triage access.
