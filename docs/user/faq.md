# FAQ

Short answers to common questions, each with a link to the page that explains more.

## Which platforms are supported?

There are installers for Windows 10 and 11 and for Linux, for computers with an Intel or AMD processor. There is none for macOS. On a phone, you use Concordia in the browser. See [Install Concordia](./install.md).

## What does it cost?

You pay for the agents, not to Concordia. Agents use your own subscription or API key, and the provider bills you as usual. See [What Concordia is](./about-concordia.md).

## Why is my agent missing?

The agent's own program has to be installed and signed in on the computer that runs the Concordia server. Open the agent in **Settings → Accounts & limits** to see its state. The [page of each provider](./README.md#providers) says how to set it up.

## Where do agents run?

On the computer that runs the Concordia server, which is your own computer if you use the desktop app. They run as programs with your rights. See [What happens behind the scenes](./behind-the-scenes.md).

## Can I use a phone?

Yes, in the phone's browser. The computer has to stay awake. See [Open it on your phone](./remote-access.md#open-it-on-your-phone).

## Can I add several accounts for one provider?

Yes, for Claude and Codex with one button. See [Accounts and switching](./accounts.md).

## Where is app data stored?

In `.concordia` in your user folder. The desktop window keeps its own data in a second folder. See [What is stored and where](./behind-the-scenes.md#what-is-stored-and-where).

## Does Concordia send my data somewhere?

Not to the makers of Concordia or T3 Code. Your messages go to the provider of the agent you use. So do short texts about a chat, such as its title, unless you [choose another model for them](./text-generation.md#where-the-text-goes). See [What leaves the computer](./behind-the-scenes.md#what-leaves-the-computer).

## Can I bring my chats from T3 Code?

Yes, if T3 Code is on the same computer. The Welcome page offers it at the first start, and you can do it later in **Settings → Projects & code**. Concordia copies projects, chats and settings, and changes nothing in T3 Code. Keys and sign-ins are not copied, so you sign in again. See [Bring over your work](./welcome-page.md#bring-over-your-work-from-t3-code).

## What happens to programs a chat started?

Programs without a window, such as background commands, dev servers and headless browsers, end when the agent of the chat ends. The agent does not end while it waits for a background command or while a dev server that it started is running, so a quiet chat keeps its work.

A program in its own window differs between the systems. On Windows, it keeps running when the chat ends, moves to another account or is deleted, and when you close Concordia. Close its window when you no longer need it. On Linux, it ends with the agent.

The **Servers** list of a chat shows its dev servers, and you can stop them there. If you want to keep one on Windows after the chat ends, ask the agent to start it in its own window.
