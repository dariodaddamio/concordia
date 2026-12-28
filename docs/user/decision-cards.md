# Decision cards

When an agent needs a decision from you, it can show the question with its evidence. You don't have to read the whole chat first.

![A decision card with a table and two options](./images/decision-card.webp)

## What a card can show

- The question, and why it matters.
- Tables, pictures and links. A picture opens beside the chat when you click it.
- Something the agent [shows beside the chat](./html-renders.md#beside-the-chat). Choose an option to see the item it stands for.
- Quotes from this chat. Click one to jump to the message.
- Commands that the agent ran, with their output. Some of them you can [run again](./question-attachments.md#check-a-command-the-agent-ran) from the card.
- For each option, what it means and what it changes. The agent can mark one as recommended.

In a wide window the card stays short: it shows the question and the start of each option. The tables, pictures and full text open in a tab [beside the chat](./html-renders.md#beside-the-chat), where you can choose an option too. If you close that tab, **Details** on the card brings it back. In a narrow window the card holds everything itself.

**Before this question** shows the start of the message the agent sent before asking. Click it to read the explanation beside the chat in a wide window or expand it in the card in a narrow window. You can scroll the chat above the card while you decide.

A card cannot show a diff. For that, an agent can send a [review](./reviews.md).

## Answer

Choose an option with a click or with `Alt+1`, `Alt+2` and so on. Or type your own answer. When you can choose several options, you can do both: your text goes along with the options you ticked. Press `Enter` to send it. You can [attach files](./question-attachments.md).

### When several questions wait

An agent can ask several questions at once, and one chat can have more than one card waiting. Then the arrows at the top right of the card go back and forth between all of them, with your place between the arrows, such as `2 of 3`. Moving never sends anything, and what you chose or typed stays until you come back.

`Enter` on an answered question goes to the next one of the same card. The questions of one card are answered together. The button on the last question says how many answers it sends, and the card lists the others above it. Text you typed and left with the arrows counts as an answer too, so look there before you send. The button works once every question that needs an answer has one or is skipped. Each card is sent on its own.

To leave a question open on purpose, press **Skip** or `Alt+0`. The agent gets your other answers at once and is told that you skipped this one. Press it again, or answer, to take that back. This works for the question tool that Concordia gives to agents, and for the question tools of Claude, Codex and OpenCode 1.x. Other agents may need every answer; the card then says so. At least one question needs an answer. To answer none, dismiss the card or stop the agent.

## Ask before you decide

Type your question and press `Ctrl+Enter` (`⌘+Enter` on a Mac), or click **Ask**. `Enter` always sends your text as the answer, even if it ends in a question mark. The agent answers in the chat and shows the same card again. Nothing is decided until you answer.

This works for the question tool that Concordia gives to agents, and for Claude's own question tool. When Codex or another agent uses its own question tool, the card has no **Ask**.

## If you don't answer

A question from Concordia's tool stays open, also after a restart. If you answer late, your answer arrives as a message in the chat.

## Decisions come one at a time

Agents ask you for decisions in the card, not in their reply. They ask one at a time, the most important first. The question stays in the chat, and what it is about appears [beside the chat](./html-renders.md#beside-the-chat).

To let agents ask in their reply too, turn off **Settings → Questions & alerts → Ask for decisions in the question box**. A chat follows the change when its agent next starts.

## Which agents can do this

Concordia offers its question tool to every agent that can use its tools. Agents can also use the question tool of their provider. Those questions appear in the same place, but usually have no evidence.

There is no list of all your past decisions yet. You can find an old one with the search across chats.
