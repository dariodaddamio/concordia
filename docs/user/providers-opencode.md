# OpenCode

Use OpenCode 1.14.19 or newer, or 2.0.18 or newer.

1. Install OpenCode on the computer that runs the server, and sign in there. Version 2 is the package `@opencode/cli`.
2. Turn on OpenCode in **Settings → Accounts & limits**.

Don't use 1.x and 2.x on the same computer, because 2.x converts the database. Chats from 1.x go on in 2.x. The update button never changes 1.x to 2.x.

## Use a server of your own

Concordia starts a server by itself. To use yours, enter **Server URL** and its password. Your server then keeps its own settings for titles, compacting and MCP servers. After an update or a change of settings, choose **Refresh provider status** and restart your server if needed.

## Where your messages go

They go to the provider of the chat's model. These can send parts elsewhere:

| What         | Where it goes                                                                                                                   | How to change it                                                                             |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Chat titles  | Concordia writes them. A server of your own sends your first message to `small_model`, or a small model of the chat's provider. | Add `"agent": { "title": { "disable": true } }` to its `opencode.json`                       |
| Summaries    | To the chat's model                                                                                                             | OpenCode's `compaction` agent can have its own model                                         |
| Subagents    | To the chat's model                                                                                                             | An agent can have its own model                                                              |
| Shared chats | Versions before 1.19.1 upload every chat if `share` is `"auto"`                                                                 | Set it to `"disabled"`                                                                       |
| Web search   | Search words go to a search service                                                                                             | 2.x asks first. 1.x searches only with models of OpenCode Zen or Go, or if you turned it on. |

## Limits

| Topic                                             | What applies                                                                                               |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| [Permission mode](./permission-modes.md) **Auto** | Works like **Supervised**                                                                                  |
| Compacting                                        | Off while **Fresh session when the context is full** is on. Otherwise set `compaction` in `opencode.json`. |
| **Background compaction**                         | Works in 1.x and from 2.3.1. From 2.1.4 to 2.3.0, OpenCode's flag `background_compaction` decides.         |
| A message during a turn                           | 2.x can move a running command to the background to read it                                                |
