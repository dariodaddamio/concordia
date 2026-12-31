# Cloud agents

Start agents on Anthropic's computers, and read and answer them, for all your Claude accounts.

## Start one

1. Open a new chat in a project that is on GitHub, and pick a Claude model of the account you want to use.
2. Click **Current checkout** or **New worktree** below the message box and choose **In the cloud**.
3. Write the task and send it.

The agent works while your computer is off, and counts toward the cloud usage of your account. It gets your branch as it is on GitHub and your text, without files or commits that are only on your computer.

| It does not start          | What to do                                                                            |
| -------------------------- | ------------------------------------------------------------------------------------- |
| Claude Code has a question | Run `claude` with the same account in the project's folder, answer it, and send again |
| GitHub is not connected    | Connect it on [claude.ai/code](https://claude.ai/code)                                |
| **In the cloud** is gray   | Read the line below it                                                                |

### Ask a chat for one

Write, for example, "Let a cloud agent run the long tests." The chat hands over the task and goes on by itself when the agent ends or needs something. It needs **Full access**, and its branch must be pushed.

The agent runs on the Claude account that you name. Otherwise it is the **Worker** account with the most usage left that has **Usage access** on, or else the chat's own Claude account.

## See what they do

Click the cloud in the sidebar. If the list is empty, turn on **Usage access** for the account in **Settings → Accounts & limits** and update Claude Code.

| Group               | What it means                                        |
| ------------------- | ---------------------------------------------------- |
| **Working**         | It runs, or waits for something such as its tests    |
| **Needs you**       | You started it, and it has a question or a problem   |
| **With their chat** | It waits, but a chat started it and takes care of it |
| **Quiet**           | Its turn ended without saying whether it is done     |
| **Finished**        | It said that it is done                              |

Click an agent to read its last answer, its branch and pull requests, and to write to it. Click the name of the chat that started it to go there. Agents from claude.ai show their account.

**Pictures it took or opened** shows the newest pictures of an agent. Files that it only saved are on its branch. **Chats that work now** lists the chats on your computers whose agents are working.

**Archive** takes an agent off the list, and **Bring back** under **Archived** returns it. To stop an agent, open it on claude.ai.

## Bring one here

Click **Bring it here** to go on with an agent in a chat on this computer. The chat has the conversation, in a new worktree on the agent's branch, and uses the permissions of your new chats.

- The repository must be a project in Concordia, and the agent must have pushed its branch.
- It is a copy. The agent in the cloud goes on and does not see the chat. **Archive** it if you no longer need it.
- Of a very long conversation, you get Claude Code's summary of the oldest messages.

A chat on this computer cannot move to the cloud.

## In the chat that started them

The chat says, for example, **Waiting for 2 cloud agents** below its last message. **Details** shows what each one does. **Stop** there ends only what runs on your computer.

When an agent ends its turn, fails, needs input or has not moved for three hours, Concordia tells the chat, and the chat goes on by itself. A chat that is working hears it after its turn, and one that asked you something after your answer. To turn this off, use **Settings → Accounts & limits → Tell chats about their cloud agents**.

The list is updated every two minutes, the line in a chat every five.
