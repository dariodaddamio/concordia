# What agents show you

Agents can show pages, pictures, videos, diagrams and running apps beside the chat, so you can look at them while you type.

## Beside the chat

Ask to see something, such as "show me three versions of the login page" or "show the icons in a grid". It opens as a tab in the right panel. The chat keeps a short card that opens the tab again.

- **What can be shown**: web pages, pictures, GIFs, videos, Mermaid diagrams, notes and web addresses. An address, such as `http://localhost:3000`, opens in the [browser](./browser.md). Several addresses share one browser tab: pick another in the agent's tab beside it.
- **Several things at once** share one tab. Choose one in the strip below, or use the arrow keys. You can also see them all in a grid.
- **Before and after**, and options to compare, appear together. The panel arranges them so that each is as large as possible. Click one to see it alone. For two pictures, **One over the other** in the tab's header lays them on top of each other, with a line to drag between them.
- **Mention what you see**: type `@` and part of a picture's caption in your message to say which one you mean. See [Context in your message](./composer.md#context-in-your-message).
- **New versions** appear in the same tab. Open **Show versions** to step back by date or return to the newest one. A decision card opens the version the agent was asking about. You can open that version again from the answer in the chat.
- **Note sections** appear in a wide panel when a note has several headings. Click a section or select it with the keyboard to jump to that heading.
- **Close the tab** and it stays closed. Click the card in the chat to bring it back. It also comes back when an agent asks you a question about it.
- **Questions** can point at what is shown. Choose an option to see the item it stands for.

On a phone, the items appear in the chat. People with a [guest link](./guest-links.md) see that something was shown, but not the items.

Only chats with Full access can show a file from your computer by its path. Concordia keeps a copy, so the item stays when the file changes.

What an agent shows goes away once you answer its question or send your next message, and the next thing it shows takes its place. Click its card in the chat to bring it back. What you open this way stays until you close it, and so does a web page in the browser once you have clicked or typed in it.

## Visual replies (HTML renders)

Ask an agent for a visual (e.g. "show this as a chart" or "make a collage of these screenshots"). The page opens beside the chat, adapts to your light/dark theme, and runs sandboxed away from your Concordia session.

- **Local images**: Embedded when published so they stay intact even if the original files move or are deleted. Only chats with Full access can reference a local image by path; other chats embed it as a `data:` URI.
- **Preview browser**: Before publishing, agents verify their visual with Concordia's bundled headless Chromium (~120 MB one-time download, shared with [remote browser tabs](./remote-access.md#browser-host-setup)).
- **Network restrictions**: Previews can load public CDN assets but block private/local-network IPs. If Clash/Mihomo fake-IP DNS causes CDN loads to fail, inline the resource, add the host to `fake-ip-filter`, or switch proxy DNS to `redir-host`.

## MCP apps

MCP servers supporting the [MCP Apps](https://github.com/modelcontextprotocol/ext-apps) standard render interactive UIs directly below their tool calls (supported on Codex and Claude Code 2.1.301+ on up-to-date Concordia servers).

- **Safety**: Concordia asks before an MCP app runs non-read-only server tools, posts messages to the chat, or saves files. Navigating away from its own page stops the app.
- **Session requirement**: Apps remain viewable after a turn ends, but interacting with them requires the chat's agent session to be running.
- **Full screen**: Expand an app full screen and press `Esc` (or the corner button) to return to the chat.
