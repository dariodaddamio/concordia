# Install Concordia

Install or update Concordia with one command, or [build it yourself](#build-it-yourself).

Windows 10 or 11, in PowerShell:

```powershell
irm https://github.com/dariodaddamio/concordia/releases/latest/download/install.ps1 | iex
```

Linux:

```sh
curl -fsSL https://github.com/dariodaddamio/concordia/releases/latest/download/install.sh | sh
```

The command checks the download against its checksum and installs nothing if they differ. Close Concordia before you update this way.

Then open Concordia. The [Welcome page](./welcome-page.md) installs an agent and signs you in.

| System                                           | File                            | Download | Installed | To remove it                                    |
| ------------------------------------------------ | ------------------------------- | -------- | --------- | ----------------------------------------------- |
| Windows 10 or 11, for your account only          | `Concordia-<version>-x64.exe`   | 187 MB   | 672 MB    | **Settings → Apps → Installed apps** in Windows |
| Ubuntu 22.04, Debian 12 or newer                 | `Concordia-<version>-amd64.deb` | 186 MB   | 657 MB    | `sudo apt remove concordia-app`                 |
| Other Linux with glibc 2.34 or newer, needs FUSE | `Concordia-x86_64.AppImage`     | 250 MB   | 250 MB    | The `rm` command that the installation prints   |

It needs a 64-bit Intel or AMD processor. There is no version for macOS or ARM. A phone uses the [web app](./remote-access.md#open-it-on-your-phone).

Removing Concordia keeps your chats in the folder `.concordia` in your user folder.

## Install a file by hand

Download it from the [releases page](https://github.com/dariodaddamio/concordia/releases/latest) and compare its checksum with the one in `SHA256SUMS`:

- **Windows**: `Get-FileHash .\Concordia-*.exe`. The installer is not signed, so Windows shows **Windows protected your PC**. Choose **More info**, then **Run anyway**. With Smart App Control on, Windows can block it completely.
- **Linux**: `sha256sum --check --ignore-missing SHA256SUMS`. Then run `sudo apt install ./Concordia-*-amd64.deb`, or make the AppImage executable and start it. On Ubuntu, take the `.deb`, because the AppImage can lose the browser's sandbox there.

## Update

Concordia looks for a new version every hour, downloads it and shows a button at the bottom of the sidebar. It installs the version when you click, and asks first if chats are working.

In **Settings → Advanced → About → Update channel**, **Stable** gets finished versions and **Early** also gets those still being tried out. To install an early version with the command, set `CONCORDIA_CHANNEL`:

```powershell
$env:CONCORDIA_CHANNEL = 'early'; irm https://github.com/dariodaddamio/concordia/releases/latest/download/install.ps1 | iex
```

```sh
curl -fsSL https://github.com/dariodaddamio/concordia/releases/latest/download/install.sh | CONCORDIA_CHANNEL=early sh
```

Up to version 0.3.0, the app was called **Concordia (Beta)**. The update renames it and keeps your chats, settings and sign-ins. Two things can still show the old name:

- **Windows**: the program file `Concordia (Beta).exe`, and an icon that you pinned to the taskbar before. The icon still starts Concordia. To change its name, unpin it and pin it again.
- **Ubuntu and Debian**: `/opt/Concordia (Beta)`, now a link to `/opt/Concordia`. It goes away when you remove Concordia.

If another program on Windows already has a shortcut called **Concordia**, that one stays as it is, and yours is called **Concordia for coding agents**.

To be able to go back to an older version, close Concordia and copy `~/.concordia/userdata` before you update. An older version may not open chats that a newer one has changed.

## Command line

The `concordia` command works in Concordia's own [terminals](./terminal.md). To use it in others, choose **Add to PATH** under **Settings → Advanced → About → concordia command**. See the [CLI reference](./cli.md).

## Build it yourself

A build takes 5 to 15 minutes and about 10 GB of disk space.

1. Install [Git](https://git-scm.com/downloads) and the build tools for [Linux](#build-on-linux) or [Windows](#build-on-windows).
2. Install [Rust](https://rustup.rs), [Node.js 26.14.0](https://nodejs.org/dist/v26.14.0/) and pnpm with `npm install --global pnpm@12.26.0`.
3. Get the source:

   ```sh
   git clone https://github.com/dariodaddamio/concordia.git
   cd concordia
   pnpm install --frozen-lockfile
   ```

4. Build for your system. The result is in the folder `release`.

To update, run `git pull`, then repeat the last two commands. Your own build does not look for updates. To start it without an installer, see [Development](../operations/00_development.md).

### Build on Linux

```sh
sudo apt-get install build-essential libsecret-1-dev pkg-config imagemagick
pnpm dist:desktop:linux
```

On a server or in a container, also install `libnss3 libgtk-3-0t64 libgbm1 libasound2t64` (names of Ubuntu 24.04). The build runs only on systems with the same or a newer glibc.

### Build on Windows

Install the [Visual Studio C++ build tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/), then run:

```sh
pnpm dist:desktop:win:x64
```

For ARM, use `pnpm dist:desktop:win:arm64`. Nobody has tried that yet.

To build the x64 installer on Linux:

```sh
sudo apt-get install gcc-mingw-w64-x86-64
rustup target add x86_64-pc-windows-gnu
CONCORDIA_DESKTOP_WINDOWS_RUST_ABI=gnu pnpm dist:desktop:win:x64
```
