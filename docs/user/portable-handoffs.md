# How a fresh chat gets its map

When a chat moves to a fresh session, Concordia gives the new agent a short map of the chat instead of a copy of it. This happens when you switch accounts or providers mid-chat, continue after a portable restart, fork a chat the provider cannot resume natively, fill the context, or come back to a long Claude chat after a break.

## What the map holds

- Where the chat came from, where it goes and why.
- Your first five and last five messages word for word, and the agent's last reply.
- The task list, Git branch, commit, status and a short summary of the changes since the chat started, and the files the chat changed.
- What is running: background tasks, child agents and dev servers with their ports.
- Open questions, approvals, queued messages, failing pull request checks and the last error.
- Commands that pushed, deployed, migrated or sent something, so the agent does not repeat them blindly. This is a warning, not a block, and it is found by the wording of the command, so it can miss one.
- One line per turn, and the call the agent uses to read any turn in full.

There is no notes file that an agent keeps for a chat. Concordia builds the map from the saved chat without a model, so it costs nothing to make. Attachments, reasoning and raw tool output are not in it. If a part cannot be read, or something was cut to fit, the map says so.

In the chat, a line across marks the spot. It says why the earlier session ended, such as **Session ended, context 82% full** or **Session ended, quiet for 3 hours**, and what goes on, such as **Goes on in a fresh session with Sonnet**. When you change accounts, it names both. Click **Map, 1.8k tokens** to read the map exactly as the agent received it, and use the copy icon in its corner to take it elsewhere.

![An open map in a chat](./images/handoff-map.webp)

The overview at the left edge of a wide chat shows a long dash with a gap for each of these places among the dashes for your messages. Hover it to see what happened, click it to go there. Like the dashes, it covers the part of a long chat that is loaded.

A percentage appears only if the agent reported its context size. Chats from before this was recorded say **context nearly full** instead.

The agent also gets Concordia's own instructions, which the row does not show. See [What an agent receives](./behind-the-scenes.md#what-an-agent-receives).

In a chat with several hundred turns, the index leaves out turns in the middle and tells the agent how to list them. It tries to keep turns there that read like a decision, a change or a dead end, but it recognizes only some English wordings. Repeat a critical constraint in your next message if you want to be sure.

When you switch back to an account that already knows part of the chat, it gets the messages it missed instead of a map. Imported chats and merged-back forks also still transfer a selection of messages.

## When the context is nearly full

With **Settings → Accounts & limits → Fresh session when the context is full** (on by default), your next message starts a fresh session with a map once the context is about 80% full. It never happens during a turn or while a question is open. It waits for background work to finish, but only until the context is about 92% full. Codex and OpenCode keep such work running beside the fresh session. With Claude, commands that still run end with the old session, and the map tells the agent what to start again. A Claude chat with child agents at work stays in its session until a turn no longer fits, because their work would be lost. With other providers, the chat stays until the work is done; once a turn has overflowed, Concordia asks you to stop the work or let it finish.

Above the message box, **Context 82% full, a fresh session is next** tells you beforehand. If background work is still running, the notice says what the fresh session waits for, and names the child agents.

A provider that does not report its context size keeps its session.

### What still compacts a chat

While the setting is on, Concordia compacts a chat only when a person asks for it.

- `/compact`, and the buttons with that name, still compact the chat right away, however full it is.
- A `/compact` from an agent, a scheduled task or `concordia thread` does not run. Its turn ends with **This chat was not compacted**, so the sender can tell.
- **Background compaction** is off. **Idle chats** starts [a fresh session after a break](#when-you-come-back-after-a-break) instead of compacting.

A provider can also compact by itself in the middle of a long turn. Concordia prevents that where the provider has a switch for one session:

| Provider                                       | Compacts by itself?                                                                                      |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Claude                                         | No. A session with running background work follows a changed setting once that work is done.             |
| OpenCode                                       | No. An OpenCode server you run yourself keeps its own setting, and so does one that was already running. |
| Pi                                             | No.                                                                                                      |
| Codex                                          | Yes, but as late as Codex allows, at about 90% of the context. It has no way to turn this off.           |
| Kiro                                           | Yes. Its switch would change all your Kiro sessions, so Concordia leaves it alone.                       |
| Grok Build, Antigravity, Muse Code, fx, others | Possibly. Concordia knows of no switch for one session.                                                  |

The line in the chat says who started a compaction, such as **You ran /compact** or **Codex compacted by itself**, and why Concordia could not prevent it.

When a single turn fills the whole context of a provider that no longer compacts, the turn stops with an error. Concordia then sends your message again in a fresh session, once and by itself. If the agent had already run a command or changed a file for that message, the chat says so and offers **Send again in a fresh session** instead. The new session gets the map, so it knows what was done.

Turn the setting off to go back to the provider's own compaction.

## When you come back after a break

Claude keeps what it has read in a cache, for about an hour with a subscription and five minutes with an API key. After that, your next message makes it read the whole chat again. In a Claude chat with at least 200,000 tokens, that message therefore starts a fresh session with a map. The same goes for messages from other agents and for scheduled tasks that continue a chat. This concerns models with a context of 1 million tokens: with a smaller one, the context is nearly full before.

Above the message box, **Quiet for 3 hours, a fresh session is next** tells you beforehand. Choose **Keep this session** to go on in the old session with your next message.

The session stays while background work or a child agent runs, while a question is open, while a goal is active, and when you bring back a side chat. A result that a child agent reports, or a turn that goes on after a usage limit, does not start a fresh one either.

To always keep the session after a break, set **Settings → Accounts & limits → Limits in detail → Idle chats** to **Keep the session**. A full context still starts a fresh one. If you had set this to **Never** compact, your chats already keep their session.

### What it saves

An example with a chat of 240,000 tokens and an expired cache. Values marked with ≈ are estimates.

|                                 | Same session                    | Fresh session with a map                            |
| ------------------------------- | ------------------------------- | --------------------------------------------------- |
| Read for your first message     | 240,000 tokens, none from cache | ≈ 33,000 tokens                                     |
| Of that, instructions and tools | ≈ 25,000                        | ≈ 25,000                                            |
| Of that, the chat               | ≈ 215,000                       | the map, at most about 8,000                        |
| Read again with every step      | 240,000 tokens from cache       | ≈ 33,000 tokens from cache                          |
| Files it has to open again      | none                            | ≈ 10,000 to 50,000 tokens, depending on the message |

That is about 3 to 6 times less for the first message, and the difference stays with every step the agent takes afterwards. The price is detail: the map names earlier turns, and the agent has to look them up when it needs them. If your next message depends on much of what was said, keep the session.

## Context limits and configuration

If your request and attachments alone exceed the model's window, shorten the message or choose a larger-context model.

- **History budget**: Operators can set `CONCORDIA_CONTEXT_HANDOFF_TOKEN_CAP` (default `16000`, range `1024`-`64000`) to lower the allowance. A map never takes more than about 8,000 tokens. Imported history has a separate 64,000-byte ceiling.
- **Fallback estimates**: When a model doesn't report capacity, Concordia assumes a 128,000-token window, reserves at least 16,000 tokens (or 25%) for instructions/tools/work, and conservatively estimates 1 token per UTF-8 byte, 8,192 tokens per image, and 4,096 tokens per other attachment.
- Running background work stays intact during recovery—let it finish or stop it before retrying a handoff.
