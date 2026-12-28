# Needs attention

The bell in the header counts what waits for you in every chat, across your projects and connected machines. Click it, or press `mod+shift+y`, to open the list. No number means nothing waits.

The list holds questions, approvals, pauses at a usage limit, work a restart cut off, guest messages, things only you can do, and failed turns. The longest wait comes first; failures come last. An item leaves by itself as soon as the wait is over. A task that an agent delegated is in the list too while it waits for an account that is used up.

- **Open**: Click an item to go to the card that waits.
- **Answer here**: A single question with a few short options shows them in the list. Questions with evidence, several parts or long text open the chat instead.
- **Usage limits**: The item says when the chat goes on by itself. **Continue now**, **Do not continue then** and **Another account** work from here.
- **Restarts**: If a chat could not go on after a restart, the item says what was lost. **Start again** gives it back to the agent, and the X closes it. See [After a restart](./diagnostics.md#after-a-restart).
- **Failures**: A failed turn stays until the chat runs again or you settle the chat.
- **At a usage limit**: If you have two accounts and never chose [what happens at a limit](./accounts.md#go-on-at-a-usage-limit), the list asks once. The X takes the question away and changes nothing.
- **Snoozed chats** stay out until they wake. Chats hidden by a tag filter stay out too.
- **Plans**: A finished plan that waits for your go is not in the list.

## Notifications and sound

Concordia can show a system notification and play a short sound when a chat finishes, fails, or needs an answer or an approval. The setup asks once. Later, choose it under **Settings → Questions & alerts → Alerts**: notifications, sound, both or neither. **Try it** shows and plays your choice at once.

If you see nothing, your system holds it back. On Windows, turn off **Do not disturb** and allow Concordia under **Settings → System → Notifications**. The choice applies to this device, and only while Concordia is open.

## The dot on the app icon

On Windows, the icon in the taskbar shows the most important thing across all your chats:

| Dot                  | What it means                                              |
| -------------------- | ---------------------------------------------------------- |
| Orange with a number | That many things wait for you, the same number as the bell |
| Green                | Nothing waits, and there is finished work to look at       |
| Blue                 | Agents are working                                         |
| None                 | Nothing runs and nothing is new                            |

It works without notifications, and it stays until you have answered or looked. On Linux and macOS only the number shows, and only where the system supports it. To turn it off, use **Status on the app icon** under **Settings → Questions & alerts → Alerts**.

## Issues that need a decision

Open issues on GitHub that wait for your decision can stand in the list too. This is off until you turn it on for a project: open **Settings**, choose the project, and turn on **Show issues that need a decision**. Issues with the label `needs-decision` then show up; you can choose another label there.

Click an issue to read how it begins and to answer it.

- **Comment and remove label** writes your answer as a comment on the issue and takes the label off. The issue then leaves the list. If the label could not be taken off, the list says so and offers to try that again. It does not write a second comment.
- **Close issue** closes it and writes no comment.
- Nothing is written to GitHub without one of these clicks.
- An issue that is closed or loses its label on GitHub leaves the list by itself, at the latest ten minutes later or when you open the list again.

GitHub is asked with the sign-in that Concordia already uses, when you open the list and every ten minutes while the window is visible. Changing labels needs at least triage access to the repository. Text from issues shows as plain text, without pictures. Other hosts, such as GitLab, are not supported yet; the list says so for a project that is on one.

## What agents add

Agents can add an item themselves for something only you can do, such as renewing a card. A chat holds at most three. Dismiss one with its X, write in the chat, or settle the chat.

## Finished work

Below what waits for you, the list shows chats that finished while you were elsewhere, newest first, in every project and on every connected machine. A gray dot on the bell says that there are some. They are not in its number, because they ask nothing of you.

Each chat shows how its last reply begins. Under it stand the pages, pictures, videos, diagrams and notes the agent made for you, also those a subagent made. Click the chat to go to the result, or click a thing to open the chat with exactly that thing beside it.

- **Files**: If the agent wrote documents or pictures without showing them, a line names them, those in folders such as `_notes` first. Click it to open them, up to eight at once. Code and generated files are left out, and so are files outside the project folder. A file that a command or script made is not found: Concordia knows only the files that the agent reports writing.
- **What counts as seen**: Opening a chat covers its result and the files its list of changes shows. A thing beside the chat counts once it was really on your screen, and other files once you opened them. What you saw on one device is seen on the others.
- **Mark as seen**: The check mark on a chat or a thing marks it, and **Mark all as seen** clears the list. **Undo** takes the last mark back, for ten minutes.
- Settled and archived chats leave the list. Chats that still work, and snoozed ones, come in when they are done.

## Where was I

When you come back to a chat after something happened there, a small panel says since when. It lists what came out, one line for each turn that finished, in the words the agent began its last reply with. Below that it shows what failed, and the tasks, pull requests, commits and changed files. Each line opens its place. After many turns it shows the latest results first; click the line above them for the earlier ones.

An open question or approval is not in the panel, because its card is right above the message field.

Next to the message field, the panel stays until you close it with its X or write. In a narrow chat it lies over the messages, so it also leaves by itself after a while. Point at it to keep it. If a tall question leaves no room for it, it appears once there is room.

Leaving the window for less than a minute does not count as being away. Commits are read from the output of the `git commit` commands the agent ran, so commits made another way are not counted.
