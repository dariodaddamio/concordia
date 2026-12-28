# Send feedback

Tell the people who make Concordia what went wrong, or what you would like. One text box is all there is. Your feedback becomes an issue on GitHub.

## Open it

- **Send feedback** at the end of the list on the left in **Settings**.
- **Send feedback** in the command palette.
- `/feedback` as a whole message in a chat. In a Codex chat, `/feedback` with text after it still goes to OpenAI, not to Concordia.
- **Settings → Advanced → About**.
- The speech bubble on an error message, and the button on the page that shows when the app itself failed.

## What you can add

- **Pictures.** Paste or drop them. In the desktop app, one button adds the Concordia window as it was before the dialog opened. Select a picture to draw a black box over parts of it. The box is part of the picture that is sent, and nothing is left under it.
- **A chat, an issue or a file.** Type `@` and a part of its name. Only the title and the address go along. For a chat you can also tick **with its messages**.
- **What happened just now.** The versions of Concordia and your agents, your system, the page you were on, and the errors of the last ten minutes. It is ticked when you come from an error. Concordia takes out sign-ins, tokens, environment values and e-mail addresses, and writes your home folder as `~`. Error messages can still hold something it does not recognize, so read them.

**Read exactly what will be sent** shows every word before it leaves your computer.

## Where it goes

Your feedback becomes a public issue with the label `feedback` in the [Concordia repository](https://github.com/dariodaddamio/concordia/issues). Everyone can read it, and the dialog says so. Nothing is sent before you choose **Send**.

Concordia sends with the GitHub sign-in of the computer it runs on, see [Source control](./source-control.md). Any GitHub account can send text and logs. Pictures can only be added on GitHub itself, unless you are a member of the repository. If it cannot send something, the dialog says so and offers other ways:

- **Save as a file** makes one `.zip` with the text, the pictures and the log. Send it with any messenger. This also works while Concordia's server is down.
- **Open GitHub** opens a new issue with your text filled in. Paste the pictures there yourself. The button is missing when GitHub does not show the repository to your account, because the page would not open.

If sending fails, your text and pictures stay, and **Try again** never opens a second issue. A draft also stays when you close the dialog or restart Concordia.
