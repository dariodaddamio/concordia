# Built-in browser

The built-in browser shows web pages beside a chat. You can try a web app there, point at parts of a page to show the agent what you mean, make recordings, and let agents use the page themselves.

## Open and navigate

Open the right panel of a chat and choose **Browser**, then type an address or a search. If a program that the chat started offers a web page, you can also click it in the chat's **Servers** list.

In a tab of the desktop app, press `mod+F` to search on the page, or choose **Find on page** in the **⋮** menu if the page uses that shortcut itself. `mod` is `Ctrl`, or `Cmd` on a Mac. The menu also has the zoom, the appearance and the device toolbar, and clears cookies and cache.

## Pick elements, annotate, and record

Click **Annotate preview** in the toolbar and choose an element, mark an area or draw on the page. Your note goes into the message as a [chip](./composer.md#context-in-your-message), so the agent knows which part of the page you mean.

Click **Screenshot** for a picture, or hold `Shift` and click it to record a video. Click it again to stop. Under **Settings → Extras → Browser** you can set the **Browser recording frame rate**, and whether a recording shows key presses and mouse presses.

## Agent browser access

Agents can open tabs, click, type, take screenshots and read what a page contains. When you want to use a tab that an agent works in, click **Take control** first, and **Release control** when the agent may go on.

A tab that an agent opens floats above the chat. A tab in the right panel also floats when you close the panel. To keep these tabs in the panel, turn off **Settings → Extras → Browser → Auto-show floating preview**.

To keep agents out of the browser, turn off **Settings → Extras → Browser → Agent browser access**, for the environment or for one project. The change applies when the session of an agent starts the next time. Concordia then also no longer turns on [Claude in Chrome](./providers-claude.md#claude-in-chrome) by itself.

### Read web pages as text

Many pages can be read without a browser, which is less work for your computer. Turn on **Settings → Extras → Browser → Read web pages as text** to give agents a tool that returns the title, text and links of a public page.

- A page that has no text without JavaScript opens for a moment in the browser that all chats share. This does not happen when **Agent browser access** is off.
- The tool cannot read local addresses or pages behind a sign-in, and keeps no cookies.
- Websites see the name Concordia. The tool follows a site's `robots.txt`, the file in which a site says what programs may read.
- A chat can read 60 pages an hour.

## Profiles, viewports, and settings

These settings are under **Settings → Extras → Browser**:

| Setting                                                  | What it does                                                                                                                                                                                             |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Browser profiles** and **Default browser profile**     | A profile keeps its own cookies and sign-ins. In the desktop app, a new one can [copy the sign-ins of another browser](./browser-import.md).                                                             |
| **Default browser viewport**                             | The size of the page: the whole panel, a size of your own, or a phone or tablet, upright or turned.                                                                                                      |
| **Default browser zoom**, **Default browser appearance** | The zoom of new tabs, and whether pages are asked to be light or dark.                                                                                                                                   |
| **Open links in**                                        | Where links from the chat and terminal open. Pages on this computer, such as `localhost:3000`, always open beside the chat. `Ctrl`+click, or `⌘`+click on a Mac, opens any link in your default browser. |
| **Search engine**                                        | What the address field searches.                                                                                                                                                                         |

On Linux, pages that a command in a chat's terminal opens, such as a sign-in page, can also [open here](./terminal.md#links-that-open-a-browser). On macOS, the desktop app can be your [default browser](./default-browser.md).

## Where the browser runs

In the desktop app, tabs of a chat on the same computer run in the app itself. In a web browser, and for a chat on another computer, the page runs on the host in a Chromium without a window, and Concordia sends you its picture. The host downloads this Chromium once, about 120 MB. A Linux host can need [a short setup](./remote-access.md#browser-host-setup) first.

In the desktop app, tabs that you open for another computer can also load on yours. [Browser on a remote environment](./remote-access.md#browser-on-a-remote-environment) explains how.

## Folders that Playwright leaves behind

An agent can also start a browser of its own with Playwright, a program that controls browsers. When such a command is stopped by force, its temporary profile stays in the temp folder. Concordia deletes it once the browser and the command have ended. It deletes only profiles that it saw a chat use. Folders from very short runs, from your own terminal, or from before stay.
