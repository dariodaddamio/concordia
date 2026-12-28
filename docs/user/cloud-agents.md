# Cloud agents

Claude can run agents on Anthropic's computers, started on claude.ai or by a schedule. Concordia lists them for all your Claude accounts in one place.

Click the cloud in the sidebar, or choose **Open cloud agents** in the command palette. It is a place to look: you still talk to the chat that started them. A dot on the cloud means that an agent works. It turns orange only when an agent that no chat started needs you, and stops after three days without an answer.

## See what they do

- **Working:** it runs now, waits to start, or waits for something and then goes on by itself, such as when its tests end. The line under its title is the last thing it wrote, and the time beside it says when.
- **Needs you:** you started it yourself, and it waits for your answer or a problem stopped it, such as a usage limit.
- **With their chat:** it waits or stopped too, but a chat started it. That chat reads its results, so you have nothing to do.
- **Quiet:** its last turn ended, and it did not say whether it is done. It may still go on, for example when its own tests end. Open it to read what it wrote last.
- **Finished:** it said that it is done.

Each agent shows the chat that started it, such as `from Release notes`, also when a helper of that chat did it. Click the chat's name to open the chat, or **Open chat** when you look at the agent. Agents you started on claude.ai show their account instead.

Click an agent to read its last answer, what it was asked to do, and its branch and pull requests. **Cloud agents** at the top brings you back to the list. The list renews itself every two minutes. The arrows at the top renew it at once.

If an account can't be read, the page says so. Older agents, and the pictures that an agent made, are on claude.ai; the end of the list names the accounts that have older ones.

## See them in their chat

A chat whose cloud agents still work says so below its last message, such as **Waiting for 2 cloud agents**. The chat details say the same, and its row in the sidebar shows a cloud and **Waiting**. Click **Details** to see what each agent does and what it wrote last, also those that finished since your last message. Click an agent to open it here.

An agent can go quiet while its tests run. While a command of the chat waits, agents that went quiet count too, and **Details** says since when they are quiet. The agents stand below the command that waits. If only one can be meant, the command has **Open cloud agent**.

**Stop** in that list ends only what the chat runs on its own computer. It does not stop a cloud agent.

The line can be up to five minutes behind. It is read again when a turn of the chat ends. If you hide **Cloud agents** in the sidebar, chats do not show theirs either.

## Write to one

Type a message and press `Enter`. An agent that works reads it after its current step.

## Put one away

**Archive** takes an agent off the list. It does not promise to stop an agent that works: to stop one, open it on claude.ai. An agent that has waited for you for more than three days has **Archive** right in the list. **Archived** at the top shows the ones you put away, and **Bring back** returns one to the list.

## If you see no agents

Concordia uses the sign-in of each Claude account, so an account needs **Usage access** in **Settings → Accounts & limits**. It also needs a recent version of Claude Code.
