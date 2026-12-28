# Concordia

**An unofficial fork of [T3 Code](https://github.com/pingdotgg/t3code).** Most of the code is theirs, and Concordia would not exist without it. It is not affiliated with, endorsed by or maintained by T3 Tools, Inc. [What is theirs, what is ours, and why this is a fork](#why-a-fork).

> **Early alpha.** One person makes it with the help of coding agents, and it changes daily. Expect bugs, keep your work in Git, and read [what is rough today](#what-is-rough-today) first.

Concordia is a desktop and web app for Windows and Linux that runs coding agents such as Claude Code and Codex side by side, under your own accounts. It shows what each agent does, what waits for you, and how much of your limits is used.

![A chat in Concordia with a decision card](docs/user/images/decision-card.webp)

_A test copy with a sample project and a made-up agent._

## Install

On Windows, run this in PowerShell:

```powershell
irm https://github.com/dariodaddamio/concordia/releases/latest/download/install.ps1 | iex
```

On Linux:

```sh
curl -fsSL https://github.com/dariodaddamio/concordia/releases/latest/download/install.sh | sh
```

There is no Mac version. [Install Concordia](https://concordia.dariodaddamio.com/guides/install/) says what the command does, how to update and remove it, and how to build the app yourself.

## What it adds to T3 Code

- Several accounts per provider. When one reaches its usage limit, its chats go on with the next one, in the order you choose.
- Questions from agents as cards that show the evidence, so you can ask back before you decide.
- One list of what waits for you in all chats, and a short recap of what happened while you were away.
- A fresh session with a map of the chat when the context is nearly full. You can read the map.
- No usage statistics and no crash reports. See [what leaves the computer](https://concordia.dariodaddamio.com/guides/behind-the-scenes/#what-leaves-the-computer).

### Measured against T3 Code v0.1.17

By the makers of Concordia, on 25 and 26 December 2026, on a Linux server with a scripted agent instead of a real one. Of 76 rows, Concordia is better in 53, unclear in 20 and worse in 3.

| Median                                 |  T3 Code |                     Concordia |
| -------------------------------------- | -------: | ----------------------------: |
| Programs started for one message       |       51 |                            16 |
| Most server memory during 60 messages  |   714 MB |                        396 MB |
| Processor time of ten idle minutes     |    4.3 s |                         2.7 s |
| Start of the server until you can type | 2,366 ms | 2,231 ms, no clear difference |
| Memory of the page after the start     |    48 MB |              56 MB, **worse** |

Real agents, Windows and the desktop app were not measured. [The report](scripts/metrics/compare/reports/634d0800/README.md) has every row, the raw numbers, and what a critic could attack.

## Why a fork

Concordia started on 22 December 2026 from the source of T3 Code v0.1.17. The app itself, its server, the way it talks to the agents and most of its look come from the people who build T3 Code. What Concordia adds is listed [above](#what-it-adds-to-t3-code).

These additions are features and changes to the interface. T3 Code asks people outside its team not to send those, and points to a fork instead: ["If you want changes outside our scope, you are welcome to fork the MIT-licensed source code."](https://github.com/pingdotgg/t3code/blob/main/CONTRIBUTING.md#forks-and-branding) They do take fixes for bugs, so a bug that T3 Code has too belongs there.

If you use a Mac, want a phone app, or want the version its makers stand behind, use [T3 Code](https://github.com/pingdotgg/t3code).

## What is rough today

- The installers are not signed. An update is checked by its checksum only.
- There is no version for macOS and no phone app. A phone uses the web app.
- Going on with another account works for Claude and Codex only.
- Most of it was tried with made-up agents and accounts. [The status table](docs/status.md) says what is done, partly done or missing, and what was never tried.
- An agent runs as you, with your rights. New chats start in **Full access**, where nothing asks before a command runs. See [permission modes](https://concordia.dariodaddamio.com/guides/permission-modes/).

## Read more

- [What Concordia is, and how it differs from T3 Code](https://concordia.dariodaddamio.com/guides/about-concordia/)
- [Accounts and switching](https://concordia.dariodaddamio.com/guides/accounts/)
- [What happens behind the scenes](https://concordia.dariodaddamio.com/guides/behind-the-scenes/)
- [All guides](https://concordia.dariodaddamio.com/guides/)
- [Contributing](CONTRIBUTING.md), [security](SECURITY.md) and [code of conduct](CODE_OF_CONDUCT.md)

## License

[MIT](LICENSE). The copyright of the T3 Code source belongs to T3 Tools, Inc. [NOTICE](NOTICE) lists where the licenses of everything else are. The names and logos of T3 Tools are not part of the license, see [the trademark policy](TRADEMARK.md).
