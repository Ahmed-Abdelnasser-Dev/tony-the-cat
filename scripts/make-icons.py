#!/usr/bin/env python3
"""Makes every icon file from the drawings in assets/icon. Run it after changing one of them.

Needs rsvg-convert (librsvg) and Pillow.
"""
import io
import shutil
import subprocess
import sys
from pathlib import Path

try:
    from PIL import Image
except ImportError:
    sys.exit("make-icons: Pillow is missing. Install python-pillow.")
if not shutil.which("rsvg-convert"):
    sys.exit("make-icons: rsvg-convert is missing. Install librsvg.")

ROOT = Path(__file__).resolve().parent.parent
ICONS = ROOT / "apps/cockpit/src-tauri/icons"


def draw(size):
    """Small sizes have their own drawing: thin lines would disappear."""
    name = "tiny" if size < 24 else "small" if size <= 48 else "full"
    svg = ROOT / f"assets/icon/{name}.svg"
    png = subprocess.run(
        ["rsvg-convert", "-w", str(size), "-h", str(size), str(svg)], check=True, capture_output=True
    ).stdout
    return Image.open(io.BytesIO(png)).convert("RGBA")


def main():
    for name, size in {"32x32.png": 32, "128x128.png": 128, "128x128@2x.png": 256, "icon.png": 512}.items():
        draw(size).save(ICONS / name, optimize=True)
    draw(512).save(ROOT / "assets/tony-the-cat.png", optimize=True)

    ico = [draw(s) for s in (256, 128, 64, 48, 32, 24, 16)]
    ico[0].save(ICONS / "icon.ico", sizes=[i.size for i in ico], append_images=ico[1:])
    icns = [draw(s) for s in (1024, 512, 256, 128, 64, 32, 16)]
    icns[0].save(ICONS / "icon.icns", append_images=icns[1:])


if __name__ == "__main__":
    main()
