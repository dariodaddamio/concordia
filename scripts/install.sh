#!/bin/sh
# Installs or updates Concordia on Linux.
#
#   curl -fsSL https://github.com/dariodaddamio/concordia/releases/latest/download/install.sh | sh
#
# For new versions that are still being tried out:  ... | CONCORDIA_CHANNEL=early sh
# It downloads one file from GitHub, compares its checksum and installs it. Nothing else.
# Ubuntu and Debian get the .deb package, which needs sudo. Other systems get the AppImage.
set -eu

releases=https://github.com/dariodaddamio/concordia/releases
data=${XDG_DATA_HOME:-$HOME/.local/share}
appimage=$data/concordia/Concordia.AppImage
entry=$data/applications/concordia-appimage.desktop

stop() {
  echo "$*" >&2
  exit 1
}

fetch() {
  curl -fL --proto '=https' --retry 2 "$@" || stop "Concordia was not installed. The download failed. Check your internet connection and try again."
}

# sort -V puts 0.3.0~alpha.1 before 0.3.0.
newest() { sed 's/^v//; s/-/~/' | sort -V | tail -n 1 | sed 's/~/-/'; }

# Replacing the files of a running Concordia could cut off the chats in it.
stop_if_running() {
  if [ -n "$program" ] && ls -l /proc/[0-9]*/exe 2>/dev/null | grep -qF -- "-> $program"; then
    stop "Concordia is open, so nothing was changed and your chats keep running. Close it and run this command again, or update inside Concordia under Settings > Advanced > About."
  fi
}

# Empty when the package is not installed.
package_folder() { dpkg-query -L concordia-app 2>/dev/null | sed -n 's|^\(/opt/.*/\)concordia$|\1|p' | head -n 1; }

# Everything is in functions, so a download of this script that breaks off runs nothing.
main() {
  case $(uname -s) in
    Linux) ;;
    Darwin) stop "There is no version of Concordia for the Mac yet." ;;
    *) stop "This command is for Linux. For Windows see https://github.com/dariodaddamio/concordia#readme." ;;
  esac
  case $(uname -m) in
    x86_64 | amd64) ;;
    *) stop "Concordia needs a 64-bit Intel or AMD processor. There is no version for ARM computers yet." ;;
  esac

  temp=$(mktemp -d)
  trap 'rm -rf "$temp"' EXIT
  trap 'exit 1' INT TERM
  # apt reads the package as a user of its own.
  chmod 755 "$temp"

  from=$releases/latest/download
  if [ "${CONCORDIA_CHANNEL:-}" = early ]; then
    fetch -sS -o "$temp/releases" "https://api.github.com/repos/dariodaddamio/concordia/releases?per_page=100"
    tag=$(sed -n 's/.*"tag_name": *"\(v[0-9][0-9.]*\(-alpha\.[0-9]*\)\{0,1\}\)".*/\1/p' "$temp/releases" | newest)
    [ -n "$tag" ] || stop "There is no version to download yet."
    from=$releases/download/v$tag
  fi
  fetch -sS -o "$temp/SHA256SUMS" "$from/SHA256SUMS"
  version=$(sed -n 's/^[0-9a-f]\{64\} [ *]Concordia-\([0-9a-z.-]*\)-amd64\.deb$/\1/p' "$temp/SHA256SUMS")
  [ -n "$version" ] || stop "This release has no version for Linux."

  sudo=
  [ "$(id -u)" = 0 ] || sudo=sudo
  if command -v apt-get >/dev/null && { [ -z "$sudo" ] || command -v sudo >/dev/null; }; then
    file=Concordia-$version-amd64.deb
    program=$(package_folder)
    installed=$(dpkg-query -W -f='${db:Status-Status} ${Version}' concordia-app 2>/dev/null | sed -n 's/^installed //p' | sed 's/~/-/')
  else
    file=Concordia-x86_64.AppImage
    program=$appimage
    installed=
    if [ -x "$appimage" ]; then
      installed=$(cd "$temp" && "$appimage" --appimage-extract '*.desktop' >/dev/null 2>&1 && sed -n 's/^X-AppImage-Version=//p' squashfs-root/*.desktop) || true
    fi
  fi
  if [ -n "$installed" ] && [ "$(printf '%s\n' "$installed" "$version" | newest)" = "$installed" ]; then
    echo "Concordia $installed is installed already. The newest version here is $version, so there is nothing to do."
    exit 0
  fi
  stop_if_running

  echo "Downloading Concordia $version from GitHub, about 200 MB..."
  fetch --progress-bar -o "$temp/$file" "$from/$file"
  if ! (cd "$temp" && grep -F "  $file" SHA256SUMS | sha256sum --check --status --strict); then
    stop "Concordia was not installed. The download is damaged or was changed on the way: its checksum is wrong. It was deleted. Please try again."
  fi
  echo "The checksum is right."
  stop_if_running

  if [ "$file" = Concordia-x86_64.AppImage ]; then
    mkdir -p "${appimage%/*}" "${entry%/*}"
    chmod 755 "$temp/$file"
    # A copy beside the old file first, so that a full disk cannot leave half a program.
    mv "$temp/$file" "$appimage.new"
    mv "$appimage.new" "$appimage"
    cat >"$entry" <<END
[Desktop Entry]
Type=Application
Name=Concordia
Exec="$appimage" %U
Icon=io.github.dariodaddamio.concordia
Categories=Development;
StartupWMClass=io.github.dariodaddamio.concordia
END
    where="$appimage"
    remove="rm '$appimage' '$entry'"
  else
    echo "Installing it for this computer${sudo:+. sudo may ask for your password}..."
    $sudo apt-get install -y "$temp/$file" </dev/null
    where=$(package_folder)
    remove="sudo apt remove concordia-app"
  fi

  # The app reads its channel from here. A choice made in the app is never overwritten.
  if [ "${CONCORDIA_CHANNEL:-}" = early ]; then
    settings=${CONCORDIA_HOME:-$HOME/.concordia}/userdata/desktop-settings.json
    if [ -e "$settings" ]; then
      echo "To keep getting early versions, choose Early under Settings > Advanced > About > Update channel."
    else
      mkdir -p "${settings%/*}"
      echo '{"updateChannel":"nightly","updateChannelConfiguredByUser":true}' >"$settings"
    fi
  fi

  echo "Concordia $version is installed in $where. You find it in your list of apps."
  echo "To remove it: $remove"
  echo "Your chats stay in ~/.concordia."
}

main
