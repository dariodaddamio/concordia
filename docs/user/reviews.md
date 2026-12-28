# Review several things at once

When an agent wants your opinion on several things, it can send them together as one review. A review holds up to 20 items. An item can be a picture, a before and after pair, a web page, a text, a file or a diff.

## Answer a review

Click **Open review** above the message field, press `mod+alt+r`, or choose **Open review** in the command palette. The review does not open by itself, so it never interrupts what you type.

- Give each item a verdict, a comment, or both. The agent can offer its own verdicts. Otherwise they are **Good**, **Change it** and **Not now**.
- Click a spot on a picture to comment on exactly that spot.
- Paste a picture into a comment to show what you mean.
- **Ask a question first** asks the agent about an item without answering it. The reply appears next to the item and in the chat.
- Compare a before and after pair side by side, or one over the other with a line you can move.

You can keep writing messages in the chat while a review is open.

## Send your answers

**Check and send** shows what has an answer and what is still open. You can send the finished part. The rest stays open until you answer it. Sent answers can't be changed, because the agent already works with them.

Answers you have not sent stay on this device when you close the review, switch chats or restart Concordia. If you close a review without answering the rest, your typed text moves to the message field.

Afterwards the chat shows a short record. Click **Open review** there to see the items and your answers again.

## Keyboard

| Key            | Action                                            |
| -------------- | ------------------------------------------------- |
| `Right` or `j` | Next item                                         |
| `Left` or `k`  | Previous item                                     |
| `1` to `9`     | Choose a verdict                                  |
| `c`            | Write a comment                                   |
| `x`            | Switch how before and after are compared          |
| `+`, `-`, `0`  | Zoom the picture in focus, or fit it again        |
| Arrow keys     | Move the zoomed picture in focus                  |
| `Enter`        | Comment on the middle of the picture in focus     |
| `Ctrl+Enter`   | Next open item, then the overview, then send      |
| `Esc`          | Leave a field, then the overview, then the review |

## What to know

- Some websites do not allow being shown inside another page and stay empty. Use **Open in browser** for those.
- A page on `localhost` shows only when the chat runs on this machine.
- Pictures and files are read when you open an item. If the agent deleted one, the review says so and you can still answer.
- Web pages open signed out, and a Markdown file shows the names of its pictures instead of the pictures. This keeps your Concordia sign-in away from other servers.
- Questions an agent asks with its own question tool stay in the question card, also when they contain links.
