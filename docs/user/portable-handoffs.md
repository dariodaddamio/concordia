# How a fresh session gets its map

A chat goes on in a fresh session when it gets too full, after a long break, or on another account. Codex accounts that [share their sessions](./providers-codex.md#share-sessions-between-accounts) need none of this. The new agent then gets a map: a summary that Concordia builds from the saved chat. On eligible accounts, a small model can add a [brief](#the-brief) to it.

![An open map in a chat](./images/handoff-map.webp)

A line in the chat marks the place and says why. Click **Map** on it to read what the agent got.

## What the map holds

- Your first two and last eight messages, word for word
- What was settled earlier: your rules, your answers on question cards, and what was refused, put on hold or finished
- The last three turns in which the agent did something: its reply, changed files, commits, pushes, your answers, and what failed
- Tasks, open questions, waiting messages, the newest decisions on the board and the last error
- The Git branch and the files the chat changed
- Background commands, child agents and dev servers
- Commands that pushed, deployed or sent something, so that the agent checks before it repeats them
- One line for each turn. The agent can read any turn in full.

### What the agent looks up

The map cannot hold everything, so the agent can search the saved chat. It finds messages, answers and commands by the words in them, in any language, and reads on from there. No model runs for a search, and nothing is stored for it.

The map also tells the agent to search once before it acts on a request: whether you refused it, set a rule for it, put it on hold, or whether it is already done. The search finds your own words, your answers on question cards, decisions on the board and commands that changed something in every language. For what the agent itself wrote, it looks for words such as "already" or "never", which it knows in the languages of the app.

Passwords and keys that Concordia recognizes are removed from the map and from what a search returns. An agent that reads a turn in full gets it as it was saved.

The search needs Concordia's tools. OpenCode on a server that you run yourself does not get them, and Grok Build does not if the rules of your team block them.

### How large a map is

A map has at most about 8,000 tokens and says what was left out. For what was settled earlier, it reads at most the newest 200 replies of the agent. It leaves out attachments, the agent's reasoning and command output, except the end of the output of a command that failed. In a chat with hundreds of turns, repeat an important rule in your next message.

## The brief

Shortly before a chat moves on, a model writes a brief of at most 1,700 words: your standing rules, decisions and what was rejected, where each topic stands, what is done, where things are, and how the work is done here with the errors and results so far. It has its own part in the map, with the model's name and the last turn it knows. The agent is told that nobody checked it and that the rest of the map wins.

- **When:** after a turn, once the context is within 10 points of where a fresh session starts, or a meter of the account reaches 90% and you have another account. Also about five minutes before [a break](#when-you-come-back-after-a-break) would end the session. It is written again after five more turns; in a quiet chat, turns that a schedule started do not count.
- **Who writes:** a small model on the chat's account, such as Claude Haiku, or [the model you chose for short texts](./text-generation.md).
- **What it reads:** messages, your answers, and the commands of the current session with the end of their output. Concordia hides what looks like a password or key first, but cannot know every form of one.
- **What it costs:** usually 50,000 to 80,000 tokens, at most about 110,000. They count toward that account's limit.

If Concordia was closed while a chat went quiet, it writes the brief about a minute after the next start: for at most five chats, the newest first, from the last three days. Settled and archived chats get none.

The brief is on by default. Concordia sends the code-built map on its own when:

- the brief is still being written, failed, or timed out
- the account can cost extra, such as with an API key or extra usage, or does not say. Today only Claude and Codex plans say so.
- the chat is so short that the map holds nearly all of it
- the fresh session starts after an error, long before the context is full
- you change the account or the model yourself before a brief was due

To turn it off, use **Settings → Accounts & limits → Brief for the fresh session**.

## When the context is nearly full

Your next message starts a fresh session when the context is 80% full. A notice above the message box says so before you send. It never happens during a turn or while a question is open.

If background work runs, Concordia waits until about 92%. Commands that Claude started end with the old session, and the map tells the agent. Agents that do not report how full they are keep their session.

To turn this off, use **Settings → Accounts & limits → Fresh session when the context is full**. **Context counts as full at** below it changes the 80%, from 30% to 90%. A lower number makes each message cheaper, but the agent forgets details sooner. Codex starts a fresh session at 81% at the latest.

### What still compacts a chat

To compact means that the agent replaces the chat with its own summary. `/compact` does it whenever you run it, if the agent has such a command (fx does not), but not when another agent or a scheduled task sends it. Some agents also do it by themselves in a long turn, and the chat then says so:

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
