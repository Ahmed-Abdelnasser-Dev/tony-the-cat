#!/bin/sh
# Installs Tony The Cat for you only, in ~/.local. Run it again to update. "install.sh --remove" takes it out.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
bin="$HOME/.local/bin"
share="${XDG_DATA_HOME:-$HOME/.local/share}"

if [ "${1:-}" = "--remove" ]; then
    rm -f "$bin/tony-the-cat" "$bin/tony-the-cat-desktop" "$share/icons/tony-the-cat.png" "$share/applications/tony-the-cat.desktop"
    echo "Removed. Your projects and settings are still in ${XDG_CONFIG_HOME:-$HOME/.config}/tony-the-cat."
    exit 0
fi

missing=$(ldd "$here/tony-the-cat-desktop" 2>&1 | grep -E 'not found' || true)
if [ -n "$missing" ]; then
    echo "Tony cannot start on this system yet. Missing:" >&2
    echo "$missing" >&2
    echo "Install WebKitGTK 4.1 and GTK 3 (Arch: webkit2gtk-4.1, Fedora: webkit2gtk4.1, Debian and Ubuntu: libwebkit2gtk-4.1-0)." >&2
    echo "If GLIBC is named, the system is too old: Tony needs 2.39 or later." >&2
    exit 1
fi

install -Dm755 "$here/tony-the-cat-desktop" "$bin/tony-the-cat-desktop"
ln -sf "$bin/tony-the-cat-desktop" "$bin/tony-the-cat"
install -Dm644 "$here/tony-the-cat.png" "$share/icons/tony-the-cat.png"
mkdir -p "$share/applications"
sed -e "s#^Exec=.*#Exec=\"$bin/tony-the-cat\"#" -e "s#^Icon=.*#Icon=$share/icons/tony-the-cat.png#" \
    "$here/tony-the-cat.desktop" > "$share/applications/tony-the-cat.desktop"
echo "Installed. Start Tony The Cat from your app menu, or run $bin/tony-the-cat"
