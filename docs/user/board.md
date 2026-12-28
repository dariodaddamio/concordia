# Board

A chat can have a board: every question you asked, its answer, and what was decided. A scheduled run, a queued message or a long reply cannot push a question off it.

Click the list icon beside the bell at the top of a chat to open or close it. The number on it says how many of your questions have no answer. You can also use `mod+alt+k`, **Show board** in the command palette, or the chat's details card. On a phone, the board is in the details card.

## Read it

**Answers**, **Decisions** and **Open** each show one list, the newest first. The board starts with **Open** while a question waits, otherwise with **Answers**.

Click an entry to read it whole, with its earlier answers. **Go to the question** and **Go to the answer** take you to the place in the chat.

- **Search**: It looks through all three lists at once, also in earlier answers. Each hit says which list it is in.
- **All chats**: Shows the entries of every chat on every connected machine, or searches them. Click one to open its chat with the board at that entry. Archived chats are left out. The command palette searches the boards too.
- **With the keyboard**: The arrow keys move between entries, `Enter` opens one, `/` goes to the search, and `Escape` closes the entry and then the board.

## Who writes on it

- **The agent** does, with a tool that every agent with Concordia's tools has. Concordia does not guess what in your message was a question, so one the agent did not record is not there. Ask it to put something on the board if you miss it.
- **Question cards**: What you pick in a [question card](./decision-cards.md) lands there by itself, as a decision.
- **You** can mark a question as answered with the check beside it. Open an entry and use its menu to open a question again or to remove the entry. Removed entries wait at the end of their list, where **Put back** returns them.

A newer answer replaces the old one, which stays below it under **Earlier answers**.

The board belongs to the chat, so it stays after a restart, with another account and in a fresh session, and the next agent can read it. A fork starts with an empty board. A chat you move to another machine leaves its board behind, in the chat you moved it from. Guests do not see it.
