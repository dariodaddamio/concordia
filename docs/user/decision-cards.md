# Decision cards

When an agent needs a decision, it shows a card with the question and what you need to answer it.

![A decision card with a table and two options](./images/decision-card.webp)

## Answer

1. Read the card. **Details** opens tables, pictures and the full text beside the chat. **Before this question** opens what the agent wrote before it asked.
2. Click an option or press `Alt+1`, `Alt+2` and so on, or type your own answer.
3. Press `Enter`.

If you can choose several options, you can add text as well. You can attach up to 100 files, with the [limits of a message](./composer.md#attach-files).

A question stays open after a restart. You find old ones on the [board](./board.md).

## Ask before you decide

Type your question and press `Ctrl+Enter`, or click **Ask**. The agent answers in the chat and shows the card again. This works for Concordia's own cards and for Claude's questions, not for the question tools of other agents.

## When several questions wait

The arrows at the top right of the card go from one question to the next and send nothing. `Enter` goes to the next question of the same card, and on the last one sends all answers. Text you typed and left counts as an answer.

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

Agents ask for decisions one at a time in a card. To let them ask in their reply too, turn off **Settings → Questions & alerts → Ask for decisions in the question box**.
