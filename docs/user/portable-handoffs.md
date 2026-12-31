# How a fresh session gets its map

A chat goes on in a fresh session when it gets too full, after a long break, or on another account. Codex accounts that [share their sessions](./providers-codex.md#share-sessions-between-accounts) need none of this. The new agent then gets a map: a summary that Concordia builds from the saved chat. No model writes any part of it.

![An open map in a chat](./images/handoff-map.webp)

A line in the chat marks the place and says why. Click **Map** on it to read what the agent got.

## What the map holds

- Your messages, word for word and in order. If there is not enough room, a long paste keeps its beginning and its end. If that is not enough, the first two and the last four stay, then those that refuse or rule something, then the newest.
- [Questions and answers](#questions-and-answers) of the whole chat, the open ones first
- What was settled earlier, as far as no other part says it: rules, and what was refused, put on hold or finished
- The last three turns in which the agent did something: its reply, changed files, commits, pushes, and what failed
- The agent's final reply of earlier turns, as many as fit. The oldest are left out first.
- Tasks, waiting approvals and messages, failing checks and the last error
- The Git branch and the files the chat changed
- Background commands, child agents and dev servers
- Commands that pushed, deployed or sent something, so that the agent checks before it repeats them
- One line for each turn. In a long chat, the map names the turns it does not list. The agent can read any turn in full.

### Questions and answers

This part holds what the agent asked you on question cards and at the end of its replies, what you asked it, and what stands on the chat's board. Each question has its turn and a piece of the answer, copied word for word.

Concordia copies here and does not judge. For a question that you typed, it shows the part of the reply that is closest to it, but not whether that answers it. For a question at the end of a reply, it shows your next message. A question counts as open if nobody answered the card or the entry on the board, or if the turn failed, was interrupted or ended without a reply. If you ask the same thing again, the map shows it once with the newest reply.

A question is recognized by its question mark, in every language. Without one, Concordia looks for words such as "why" or "how" in the languages of the app, and can miss some.

### What the agent looks up

The map cannot hold everything, so the agent can search the saved chat. It finds messages, answers and commands by the words in them, in any language, and reads on from there. No model runs for a search, and nothing is stored for it.

The map also tells the agent to search once before it acts on a request: whether you refused it, set a rule for it, put it on hold, or whether it is already done. The search finds your own words, your answers on question cards, decisions on the board and commands that changed something in every language. For what the agent itself wrote, it looks for words such as "already" or "never", which it knows in the languages of the app.

Passwords and keys that Concordia recognizes are removed from the map and from what a search returns. An agent that reads a turn in full gets it as it was saved.

The search needs Concordia's tools. OpenCode on a server that you run yourself does not get them, and Grok Build does not if the rules of your team block them.

### How large a map is

A map has at most about 16,000 tokens if the model's context holds 400,000 tokens or more, and about 8,000 otherwise. It is smaller when your message or the instructions need the room. Your messages and the questions with their answers go first, the agent's replies get what is left. In a very long chat, a part of the room stays reserved for the agent's newest replies, because they say where the work stands.

The map always says how many messages, questions and replies it leaves out, and how the agent can read them. It never holds attachments, the agent's reasoning or the output of a command, except the last words of one that failed. Every map is made from the saved chat itself, never from an earlier map, so nothing gets shorter each time a chat moves on.

For what was settled and for questions at the end of a reply, Concordia reads only the newest 200 replies. In a chat with hundreds of turns, repeat an important rule in your next message.

## When the context is nearly full

Your next message starts a fresh session when the context is 80% full or holds 350,000 tokens, whichever comes first. A context of 200,000 tokens reaches the 80% first, one of a million the 350,000. A notice above the message box says so before you send. It never happens during a turn or while a question is open.

If background work runs, Concordia waits until about 92%. Commands that Claude started end with the old session, and the map tells the agent. Agents that do not report how full they are keep their session.

To turn this off, use **Settings → Accounts & limits → Fresh session when the context is full**. Two settings below it change the point:

- **Context counts as full at** changes the 80%, from 30% to 90%. A lower number makes each message cheaper, but the agent relies on the map more often. Codex starts a fresh session at 81% at the latest.
- **Context limit in tokens** changes the 350,000 or switches it off. Every step of an agent reads the whole context again, so a very large one uses up your limits faster. After a move, a session first grows by at least 50,000 tokens before this limit moves it again.

If you had chosen a percentage before version 1.1.0, it stays exactly as it was, and the limit in tokens is off until you turn it on.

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
