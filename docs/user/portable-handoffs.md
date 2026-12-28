# How a fresh session gets its map

A chat goes on in a fresh session when it gets too full, after a long break, or on another account. The new agent then gets a map: a summary that Concordia builds from the saved chat, without a model.

![An open map in a chat](./images/handoff-map.webp)

A line in the chat marks the place and says why. Click **Map** on it to read what the agent got.

## What the map holds

- Your first five and last five messages, word for word
- The last three turns in which the agent did something: its reply, changed files, commits, pushes, your answers, and what failed
- Tasks, open questions, waiting messages and the last error
- The Git branch and the files the chat changed
- Background commands, child agents and dev servers
- Commands that pushed, deployed or sent something, so that the agent checks before it repeats them
- One line for each turn. The agent can read any turn in full.

A map has at most about 8,000 tokens and says what was left out. Attachments, the agent's reasoning and raw output are not in it. In a chat with hundreds of turns, repeat an important rule in your next message.

## When the context is nearly full

Your next message starts a fresh session when the context is 80% full. A notice above the message box says so before you send. It never happens during a turn or while a question is open.

If background work runs, Concordia waits until about 92%. Commands that Claude started end with the old session, and the map tells the agent. Agents that do not report how full they are keep their session.

To turn this off, use **Settings → Accounts & limits → Fresh session when the context is full**. **Context counts as full at** below it changes the 80%, from 30% to 90%. A lower number makes each message cheaper, but the agent forgets details sooner. Codex starts a fresh session at 81% at the latest.

### What still compacts a chat

To compact means that the agent replaces the chat with its own summary. `/compact` does it whenever you run it, but not when another agent or a scheduled task sends it. Some agents also do it by themselves in a long turn, and the chat then says so:

| Agent                                          | Compacts by itself?                                  |
| ---------------------------------------------- | ---------------------------------------------------- |
| Claude, Pi                                     | No                                                   |
| OpenCode                                       | No, except on a server that you run yourself         |
| Codex                                          | Yes, at about 90%, the latest point it allows        |
| Kiro                                           | Yes. Its switch would change all your Kiro sessions. |
| Grok Build, Antigravity, Muse Code, fx, others | Possibly                                             |

If one turn fills the whole context, Concordia sends your message again in a fresh session. If the agent had already changed something, you decide with **Send again in a fresh session**.

## When you come back after a break

Claude keeps what it has read in a cache, for about an hour with a subscription and five minutes with an API key. After that it would read the whole chat again. In a Claude chat with at least 200,000 tokens, your next message therefore starts a fresh session. This makes the first message about 3 to 6 times smaller.

To stay in the old session, choose **Keep this session** in the notice above the message box. To do that for all chats, set **Settings → Accounts & limits → Limits in detail → Idle chats** to **Keep the session**.

The session also stays while background work runs, a question is open or a goal is active.
