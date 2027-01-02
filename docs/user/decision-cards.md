# Decision cards

When an agent needs a decision, it shows a card with the question and what you need to answer it.

![A question card with two options, and the old and the new page beside the chat](./images/decision-card.webp)

## Answer

1. Read the card. If there is more to know, the **Context** row opens it beside the chat: what the agent wrote before it asked, its tables, pictures and links, and what it showed for this question. In a wide window it opens by itself. In a narrow one it covers the question until you go back.
2. Click an option or press `Alt+1`, `Alt+2` and so on, type your own answer, or do both. A second click takes a choice back.
3. Press `Enter` or click **Answer** in the message box. Choosing alone sends nothing, and text you typed is always part of your answer, even if it ends in a question mark.

Type `@` to name an option in your text, such as "@Option 2, but keep a backup". The agent also reads the option's name. Naming an option does not choose it.

The end of the chat stays in view above a short card. To read more of the chat first, click the top of the card. The question waits in one line above the message box. Click it to come back.

You can attach up to 100 files, with the [limits of a message](./composer.md#attach-files).

A question stays open after a restart. You find old ones on the [board](./board.md).

## Steps and checks

A card can also hold something to do or to look at.

- **To do** shows a link to open or a command with **Copy**. Do it, choose **Done** and click **Answer**. Concordia never runs the command.
- **To check** shows a draft, a video or a before and after beside the chat. Choose **Accept**, or type what to change.

If no work waits for it, the card opens only when you go to it, from [Your to-dos](./needs-attention.md#your-to-dos), from the line above the message box, or from its place in the chat. Click its top to put it back.

## Ask before you decide

Type your question and press `Ctrl+Enter`, or click **Ask**. You see on the card what the agent does and then its reply. The stop button ends the reply and leaves the question open. What you chose, typed, attached or skipped is still there. If your question already says what you want, the agent can act on it and close the card, or show only the questions that are still open.

If you clicked **Ask** by mistake, click **Send as answer** next to your question. On a card with several questions it is **Use as answer**, and you send the card as usual. Both work before and after the agent replies.

You cannot attach files to a question back.

Asking back works for Concordia's own cards and for Claude's questions, not for the question tools of other agents.

## Look at an answer again

The chat shows each question with what you answered. **Options and context** opens the other options and everything the card had beside the chat.

A line on the question says [what became of it](./needs-attention.md#what-became-of-your-answer), and offers **Try again** if the agent's turn broke off.

## When several questions wait

The arrows at the top right of the card go from one question to the next and send nothing. **Next** or `Enter` goes to the next question of the same card. On the last one, the button sends all answers. Text you typed and left counts as an answer.

**Skip** or `Alt+0` leaves a question open and tells the agent. At least one question needs an answer. Some agents need all of them, and the card then says so.

## Check a command the agent ran

If the card shows a command, **Run** repeats it on a copy of the files and shows both results. Only you see the new one, until you click **Add to my answer**.

| Works                                                                 | Does not work                                                              |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `rg`                                                                  | Other commands. You can only copy them.                                    |
| `git log`, `git show` and `git diff` between two commits              | Git in a folder that is not the top of its repository, or in a local clone |
| `git` and `rg` installed for all users, such as in `C:\Program Files` | Programs installed for you only, or Concordia started as administrator     |

A run ends after 10 seconds or 200 KB of output. Files such as `.env` are left out.

## Let agents ask in their reply

Agents put decisions, steps and drafts for you in cards. To let them ask in their reply too, turn off **Settings → Questions & alerts → Ask for decisions in the question box**.
