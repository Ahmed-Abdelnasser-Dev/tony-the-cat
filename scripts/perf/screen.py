"""Pictures of the whole hidden display, as a person would see it."""
import os
import struct
import zlib

from gi.repository import Gio, GLib


def capture():
    """Returns (width, height, rows of RGB bytes)."""
    bus = Gio.bus_get_sync(Gio.BusType.SESSION)
    read, write = os.pipe()
    fds = Gio.UnixFDList.new()
    handle = fds.append(write)
    reply, _ = bus.call_with_unix_fd_list_sync(
        "org.kde.KWin", "/org/kde/KWin/ScreenShot2", "org.kde.KWin.ScreenShot2", "CaptureWorkspace",
        GLib.Variant("(a{sv}h)", ({}, handle)), None, Gio.DBusCallFlags.NONE, 10000, fds)
    os.close(write)
    info = reply.unpack()[0]
    with os.fdopen(read, "rb") as pipe:
        # Not until the end of the pipe: this process holds a second copy of its other side.
        raw = pipe.read(info["stride"] * info["height"])
    # QImage formats 4 to 6 store blue first, 16 to 18 store red first.
    red, blue = (0, 2) if info["format"] in (16, 17, 18) else (2, 0)
    rows = []
    for y in range(info["height"]):
        row = raw[y * info["stride"] : y * info["stride"] + info["width"] * 4]
        rgb = bytearray(info["width"] * 3)
        rgb[0::3], rgb[1::3], rgb[2::3] = row[red::4], row[1::4], row[blue::4]
        rows.append(bytes(rgb))
    return info["width"], info["height"], rows


def save(path, picture):
    width, height, rows = picture

    def chunk(kind, data):
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))

    data = zlib.compress(b"".join(b"\0" + r for r in rows), 1)
    with open(path, "wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
                + chunk(b"IDAT", data) + chunk(b"IEND", b""))


def colors(picture, left, top, right, bottom):
    """How many different colors an area shows. A blank area has one or two."""
    seen = set()
    for row in picture[2][top:bottom:3]:
        seen.update(row[x * 3 : x * 3 + 3] for x in range(left, right, 3))
    return len(seen)
