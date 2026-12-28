# Built-in browser

Try a web app beside the chat, point at parts of a page for the agent, and let agents use the page themselves.

Open the right panel, choose **Browser** and type an address. A server that the chat started is in its **Servers** list. The **⋮** menu has the zoom and the size of a phone.

## Show the agent what you mean

Click **Annotate preview** and choose an element, mark an area or draw. Your note goes into the message.

**Screenshot** takes a picture. `Shift`+click records a video, and another click stops it.

## Let agents use it

Agents can open tabs, click, type and read pages. Click **Take control** to use their tab, and **Release control** to give it back.

These are in **Settings → Extras → Browser**:

| Setting                                                | What it does                                                                                                                                                |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Agent browser access**                               | Whether agents can use the browser, from their next session on                                                                                              |
| **Auto-show floating preview**                         | Whether an agent's tab floats above the chat or stays in the panel                                                                                          |
| **Read web pages as text**                             | Gives agents a lighter tool for public pages. It keeps no cookies, follows `robots.txt`, names itself Concordia and reads up to 60 pages an hour in a chat. |
| **Browser profiles**                                   | Each profile has its own cookies and sign-ins                                                                                                               |
| **Default browser viewport**, **zoom**, **appearance** | How new tabs start                                                                                                                                          |
| **Open links in**                                      | Where links from the chat open. Pages on this computer always open beside the chat, and `Ctrl`+click always uses your own browser.                          |
| **Search engine**                                      | What the address field searches                                                                                                                             |

## Bring sign-ins from another browser

This works in the desktop app and copies them once.

1. Close the other browser.
2. Choose **Settings → Extras → Browser → Browser profiles → Add profile** and a browser under **Import from**.

On Windows, only Firefox, Zen and Helium can be read. Some sites still ask you to sign in again.

## Where the browser runs

| You use                                          | The page runs                                                                                                                                                    |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The desktop app, for a chat on this computer     | In the app                                                                                                                                                       |
| The desktop app, for a chat on another computer  | On your computer, if you opened the tab. `localhost` leads to the [other computer](./remote-access.md#browser-on-a-remote-environment).                          |
| A web browser, or a tab an agent opened far away | On the host, which sends you a picture. It downloads a Chromium of about 120 MB once, and Linux can need [a short setup](./remote-access.md#browser-host-setup). |
