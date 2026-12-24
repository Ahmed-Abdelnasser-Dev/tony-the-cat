#!/usr/bin/env bash
# Builds the Linux .deb and a .tar.gz with an install script.
# Usage: scripts/package-linux.sh [out-dir]   (default: dist-linux)
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
out=$(realpath -m "${1:-$root/dist-linux}")
version=$(node -p "require('$root/apps/cockpit/src-tauri/tauri.conf.json').version")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# The package installs the program under its own name.
sed -e 's/^Exec=.*/Exec=tony-the-cat-desktop/' -e 's/^Icon=.*/Icon=tony-the-cat-desktop/' \
    "$root/assets/tony-the-cat.desktop" > "$work/deb.desktop"
cat > "$work/linux.json" <<JSON
{"bundle": {
  "active": true, "targets": ["deb"], "category": "DeveloperTool",
  "shortDescription": "Desktop cockpit for developers",
  "icon": ["icons/32x32.png", "icons/128x128.png", "icons/128x128@2x.png", "icons/icon.png"],
  "linux": {"deb": {
    "desktopTemplate": "$work/deb.desktop",
    "depends": ["libc6 (>= 2.39)"],
    "recommends": ["gstreamer1.0-plugins-good", "gstreamer1.0-libav"]
  }}
}}
JSON

cd "$root/apps/cockpit"
pnpm install --frozen-lockfile
rm -rf "$root/target/release/bundle/deb"
pnpm tauri build --features custom-protocol --config "$work/linux.json"

mkdir -p "$out"
cp "$root"/target/release/bundle/deb/*_"${version}"_amd64.deb "$out/TonyTheCat_${version}_amd64.deb"

name="TonyTheCat_${version}_linux_x86_64"
install -Dm755 "$root/target/release/tony-the-cat-desktop" "$work/$name/tony-the-cat-desktop"
install -m644 "$root/assets/tony-the-cat.png" "$root/assets/tony-the-cat.desktop" "$work/$name/"
install -m755 "$root/assets/linux/install.sh" "$work/$name/"
tar -C "$work" --owner=0 --group=0 -czf "$out/$name.tar.gz" "$name"
ls -l "$out"
