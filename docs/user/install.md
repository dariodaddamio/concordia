# Install Concordia

This page shows how to install Concordia with one command, how to update and remove it, and how to build it yourself.

On Windows 10 or 11, open PowerShell from the Start menu and run:

```powershell
irm https://github.com/dariodaddamio/concordia/releases/latest/download/install.ps1 | iex
```

On Linux, run:

```sh
curl -fsSL https://github.com/dariodaddamio/concordia/releases/latest/download/install.sh | sh
```

The command downloads the newest version from GitHub and compares its checksum, a number that changes when the file does. If the checksum is wrong, it installs nothing. While Concordia is open, it changes nothing either, so no chat is cut off. You can run the same command again later to update.

Then open Concordia. The [Welcome page](./welcome-page.md) helps you install an agent, sign in, and bring in the folders you worked in. An agent is the program that writes code for you, and you need at least one. The page can install Claude Code, Codex and Antigravity.

| System                                   | What the command installs       | Download | Installed |
| ---------------------------------------- | ------------------------------- | -------- | --------- |
| [Windows](#windows) 10 or 11, x64        | `Concordia-<version>-x64.exe`   | 187 MB   | 672 MB    |
| [Ubuntu or Debian](#linux), x64          | `Concordia-<version>-amd64.deb` | 186 MB   | 657 MB    |
| [Other Linux](#other-linux-systems), x64 | `Concordia-x86_64.AppImage`     | 250 MB   | 250 MB    |

There is no version for macOS. Computers with an ARM processor have to [build it](#build-it-yourself), and nobody has tried that. On a phone, use the [web app](#phone).

## Windows

Concordia goes into `%LOCALAPPDATA%\Programs\concordia-app`, for your account only, and needs no administrator. To remove it, open **Settings → Apps → Installed apps** in Windows. Your chats stay in `.concordia` in your user folder.

### If you download the file by hand

You can also get the installer from the [releases page](https://github.com/dariodaddamio/concordia/releases/latest). When you open it, Windows shows **Windows protected your PC**, because the file came through a browser and Concordia's installer has no paid signature that names its maker. Windows shows this without having found anything bad in the file. [Check the download](#check-the-download), then choose **More info** and **Run anyway**.

When Smart App Control is on, Windows can block the installer without offering that choice. This can also happen with the command.

## Linux

On Ubuntu 22.04, Debian 12 or newer, the command installs the `.deb` package and asks for your password. It brings the libraries it needs, and Concordia appears in your list of apps. By hand:

```sh
sudo apt install ./Concordia-*-amd64.deb
```

To remove it, run `sudo apt remove concordia-app`. Your chats stay in `~/.concordia`.

### Other Linux systems

The command puts the AppImage into `~/.local/share/concordia` and says how to remove it. It needs FUSE, which most desktops have. By hand:

```sh
chmod +x Concordia-*.AppImage
./Concordia-*.AppImage
```

Both files need glibc 2.34 or newer. They were tried on Ubuntu 24.04 only. Prefer the `.deb` on Ubuntu: Ubuntu can keep the AppImage from using the browser's sandbox, and the AppImage then starts without that protection.

## Check the download

`SHA256SUMS` on the releases page holds the checksum of each file. On Linux, put it beside the file and run `sha256sum --check --ignore-missing SHA256SUMS`. On Windows, run `Get-FileHash .\Concordia-*.exe` in PowerShell and compare.

## First start

You can skip the Welcome page and open it again from **Settings → Advanced → About**.

If you used T3 Code on this computer, the Welcome page also offers to [bring over your work](./welcome-page.md#bring-over-your-work-from-t3-code).

## Update

Concordia looks for a new version after it starts and then every hour. It downloads the version and shows a button at the bottom of the sidebar. It installs nothing until you click it. If chats are still working, it asks whether to wait for them.

Choose what you get in **Settings → Advanced → About → Update channel**:

- **Stable** gets finished versions.
- **Early** also gets new versions while they are still being tried out.

When you leave Early, you keep the version you have until Stable has a newer one. To start with Early, run this instead of the command at the top:

```powershell
$env:CONCORDIA_CHANNEL = 'early'; irm https://github.com/dariodaddamio/concordia/releases/latest/download/install.ps1 | iex
```

```sh
curl -fsSL https://github.com/dariodaddamio/concordia/releases/latest/download/install.sh | CONCORDIA_CHANNEL=early sh
```

Every update is compared with its checksum before it is installed. A version you built yourself does not look for updates.

Your chats stay, because they are in `~/.concordia`. If you want to be able to go back to the older version, close the app and copy `~/.concordia/userdata` before you update. To go back, close the app, put the copy back in place and install the older version. Without the copy, an older version may not open chats that a newer one has changed.

## Phone

There is no phone app. Concordia runs in the phone's browser, over the private network [Tailscale](./remote-access.md#tailscale-https). On the computer, the phone button next to the bell shows a QR code that opens Concordia on your phone, already paired. To put it among your apps, choose **Add to Home Screen** in the browser menu. The computer has to stay awake.

<img src="./images/phone.webp" alt="A new chat at phone width" width="260">

_The web app at the width of a phone, in a desktop browser._

## Command line

The `concordia` command works at once in the [terminals](./terminal.md) inside Concordia. To use it in every other terminal, choose **Add to PATH** on the Welcome page or in **Settings → Advanced → About → concordia command**. The button is there only while the command is not in your `PATH` yet. See the [CLI reference](./cli.md).

## Providers

The [Welcome page](./welcome-page.md#agents) and **Settings → Accounts & limits** install and sign in Claude Code and Codex. For any other agent, see its page in the [guide](./README.md#providers).

To use more than one account, see [Accounts and switching](./accounts.md).

### Provider check timeouts

If a provider times out, check that its command line tool is installed and signed in on the computer that runs it.

## Build it yourself

A build takes 5 to 15 minutes and needs about 10 GB of free disk space.

### What you need

Install these in this order:

1. [Git](https://git-scm.com/downloads) and the build tools of your system, see [Linux](#build-on-linux) or [Windows](#build-on-windows). Node.js does not start on a fresh Ubuntu without them.
2. [Rust](https://rustup.rs) with Cargo, for the small program that measures memory and CPU. Open a new terminal afterwards.
3. [Node.js](https://nodejs.org/dist/v26.14.0/) 26.14.0. pnpm only warns about another version, but no other version is tested.
4. pnpm 12.26.0: run `npm install --global pnpm@12.26.0`. If Linux says `EACCES`, Node.js belongs to the system: run `npm config set prefix ~/.local` first and make sure that `~/.local/bin` is in your `PATH`.

Get the source and its packages:

```sh
git clone https://github.com/dariodaddamio/concordia.git
cd concordia
pnpm install --frozen-lockfile
```

At the end, pnpm names two packages that wait for approval. You can ignore that.

### Build on Linux

The build tools on Ubuntu or Debian:

```sh
sudo apt-get install build-essential libsecret-1-dev pkg-config imagemagick
```

The build starts the app once. Ubuntu with a desktop has the libraries for that. A server or a container also needs these, named as in Ubuntu 24.04:

```sh
sudo apt-get install libnss3 libgtk-3-0t64 libgbm1 libasound2t64
```

Then build. The build downloads parts from npm, crates.io, GitHub and electronjs.org:

```sh
pnpm dist:desktop:linux
```

The `release` folder then holds a `.deb` package and an AppImage. Install them [as above](#linux). They run only on systems with the same or a newer glibc than the computer that built them.

### Build on Windows

Build the installer on Windows, with the [Visual Studio C++ build tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) installed:

```sh
pnpm dist:desktop:win:x64
```

Use `pnpm dist:desktop:win:arm64` for an ARM computer. Run the installer from the `release` folder.

You can also build the x64 installer on Linux. That needs the build tools from [Linux](#build-on-linux), MinGW and one more Rust target:

```sh
sudo apt-get install gcc-mingw-w64-x86-64
rustup target add x86_64-pc-windows-gnu
CONCORDIA_DESKTOP_WINDOWS_RUST_ABI=gnu pnpm dist:desktop:win:x64
```

### Run without an installer

`pnpm dev:desktop` starts the desktop app from the source. `pnpm dev` starts the server and prints a link for the browser.

Use these two to try changes. See [Development](../operations/00_development.md).

### Update your own build

Get the new source, build again and install over the old version:

```sh
git pull
pnpm install --frozen-lockfile
pnpm dist:desktop:linux     # or the command for Windows
```
