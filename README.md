# Concordia

**An unofficial fork of [T3 Code](https://github.com/pingdotgg/t3code)**, not affiliated with, endorsed by or maintained by T3 Tools, Inc. Most of the code is theirs.

Concordia is a desktop and web app for Windows and Linux. It runs coding agents such as Claude Code and Codex side by side on your computer, with your own accounts.

> One person makes Concordia with coding agents. Expect bugs and keep your work in Git.

![A chat in Concordia with a decision card](docs/user/images/decision-card.webp)

## Install

Windows, in PowerShell:

```powershell
irm https://github.com/dariodaddamio/concordia/releases/latest/download/install.ps1 | iex
```

Linux:

```sh
curl -fsSL https://github.com/dariodaddamio/concordia/releases/latest/download/install.sh | sh
```

[The guide](https://concordia.dariodaddamio.com/guides/install/) says how to update, remove or build it.

## What it adds to T3 Code

- **[Next account](https://concordia.dariodaddamio.com/next-account/)**: When an account reaches its usage limit, its chats go on with the next one.
- **[Decision cards](https://concordia.dariodaddamio.com/decision-cards/)**: Questions from agents come with tables, pictures and output, and you can ask back.
- **[Needs attention](https://concordia.dariodaddamio.com/needs-attention/)**: One list of what waits for you in all chats, and what happened while you were away.
- **[Map](https://concordia.dariodaddamio.com/full-chats/)**: A full chat goes on in a fresh session with a map that you can read.
- **[No usage statistics and no crash reports](https://concordia.dariodaddamio.com/guides/behind-the-scenes/#what-leaves-the-computer)**

See [everything it adds](https://concordia.dariodaddamio.com/added/), and [how it compares with T3 Code](https://concordia.dariodaddamio.com/t3-code/), also in our [measurements](scripts/metrics/compare/reports/634d0800/README.md).

T3 Code asks people outside its team to [fork the source](https://github.com/pingdotgg/t3code/blob/main/CONTRIBUTING.md#forks-and-branding) for features. It does take bug fixes, so a bug that T3 Code has too belongs there.

## Limits

| Topic        | What applies                                                                                                                                  |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Systems      | Windows and Linux with a 64-bit Intel or AMD processor. A phone uses the web app. T3 Code has apps for Mac and phones.                        |
| Installers   | Not signed, only checked by their checksum                                                                                                    |
| Permissions  | An agent runs as you. New chats start in **Full access**, which [asks nothing](https://concordia.dariodaddamio.com/guides/permission-modes/). |
| Next account | Claude and Codex only                                                                                                                         |
| Tests        | Most of it was tried with made-up agents and accounts. See the [status](docs/status.md).                                                      |

## Read more

[All guides](https://concordia.dariodaddamio.com/guides/) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Code of conduct](CODE_OF_CONDUCT.md)

## License

[MIT](LICENSE). The copyright of the T3 Code source belongs to T3 Tools, Inc. [NOTICE](NOTICE) lists the licenses of everything else. The names and logos of T3 Tools are not part of the license, see the [trademark policy](TRADEMARK.md).
