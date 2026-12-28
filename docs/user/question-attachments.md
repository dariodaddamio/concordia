# Files in question answers

For the cards themselves, see [Decision cards](./decision-cards.md).

When an agent asks a question that accepts a custom answer, you can attach files or paste images alongside (or instead of) a typed response.

- Click **Attach files** or paste an image into the answer field.

## Behavior and limits

- **Limits**: Up to 100 files across one set of answers, with the same per-file and image size limits as the [composer](./composer.md#attach-files).
- **Per-question drafts**: Each question keeps its own attachments while you move between questions, separate from your main composer draft. Wait for uploads to finish before submitting.
- **How the agent sees them**: Files upload to the chat's environment (including remote environments), and the agent receives their saved file paths with your answer.
- **Availability**: Only shown for questions that accept custom text (not fixed-choice-only questions). Requires an up-to-date server.
- **Cleanup**: Submitted attachments stay in chat history and are cleaned up when you revert past or delete the chat.

## Check a command the agent ran

When a question card shows a command as evidence, click **Run** to run it again and compare the output with the recorded one. It runs in the chat's folder on the chat's machine, and **Stop** ends it.

- Only searches with `rg` and history with `git log`, `git show` and `git diff` between two commits run here. They cannot change your files. For anything else the card says why and offers **Copy command**.
- `git` and `rg` must be installed on that machine for all users, for example below `C:\Program Files` on Windows. An agent could replace a program that is installed only for you (the default of scoop, and of winget for `rg`), so those do not run here. They also do not run when Concordia was started as administrator or root.
- Concordia first copies what the command reads and runs it on that copy. When there is too much to copy, name a smaller folder.
- Searches include files that `.gitignore` hides, so nothing is kept from you. They leave out links, `node_modules` and, unless the command has a `-g` pattern, hidden files.
- Git commands need the chat's folder to be the top folder of its repository. A repository made with a local `git clone` shares files with the original and does not run here.
- When the question closes or you archive the chat, a running command ends.
- Output ends after 10 seconds or 200 KB. Files with common names for passwords and keys, such as `.env`, are left out.
- Only you see the output. The agent gets it when you click **Add to my answer** and send the answer.
