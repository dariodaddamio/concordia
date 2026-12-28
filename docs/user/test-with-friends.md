# Test with friends

How to let friends try Concordia, and where their feedback arrives.

## Where feedback arrives

Feedback becomes an issue with the label `feedback` in the [Concordia repository](https://github.com/dariodaddamio/concordia/issues). The repository is public, so everyone can read it. Concordia says so before anything is sent.

Your friends need no invitation. Someone without GitHub can still send feedback: **Save as a file** makes a `.zip` for any messenger.

## What your friend needs

- A computer with Windows 10 or 11, or Linux, with an x64 processor. There is no version for macOS.
- Claude Code or Codex, with their own account. The Welcome page can install both. Concordia brings no account.
- For sending feedback straight from Concordia: the [GitHub CLI](https://cli.github.com), signed in with `gh auth login`.

## Install

Send them the file for their system. If the [releases page](https://github.com/dariodaddamio/concordia/releases) lists it, a link is enough.

| System           | File                            |
| ---------------- | ------------------------------- |
| Windows          | `Concordia-<version>-x64.exe`   |
| Ubuntu or Debian | `Concordia-<version>-amd64.deb` |
| Other Linux      | `Concordia-x86_64.AppImage`     |

On Windows, a blue window says **Windows protected your PC**, because the installer is not signed. Choose **More info**, then **Run anyway**. When Smart App Control is on, Windows can block the installer without that choice.

[Install Concordia](./install.md) has the steps for Linux.

## Update

Concordia finds a new version by itself and shows a button in the sidebar, as long as the releases page is public. Otherwise, and for a version up to 0.2.0, send the new file. Your friend closes Concordia and installs it over the old version. Chats stay.

## Remove it

- **Windows**: **Settings → Apps → Installed apps → Concordia → Uninstall**.
- **Ubuntu or Debian**: `sudo apt remove concordia-app`.
- **Other Linux**: delete the AppImage.

Chats and settings stay in the folder `.concordia` in the user folder. Delete that folder too if nothing should be left.

## Read the feedback

To read the issues with the label `feedback` in Concordia, clone the repository, add the folder as a project, and open **Issues** in the sidebar.
