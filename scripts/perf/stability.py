"""Looks for crashes and blank windows while web pages open, hide, move and resize."""
import sys
import time

import screen
from long_session import click, serve, type_address

COLORS = {"rose": (192, 48, 96), "teal": (32, 144, 144), "gold": (208, 160, 32),
          "moss": (96, 144, 48), "plum": (112, 64, 160), "rust": (176, 80, 32)}


def shows(picture, color):
    """Whether a fair part of the display has this page's color."""
    want = bytes(COLORS[color])
    found = 0
    for row in picture[2][::8]:
        found += sum(row[x : x + 3] == want for x in range(0, len(row), 24))
    return found > 60


def check(app, colors, what):
    """The pages must appear within two seconds; terminals must keep showing text."""
    app.call("GET", "/status")
    for attempt in range(8):
        time.sleep(0.25)
        picture = screen.capture()
        if all(shows(picture, c) for c in colors):
            break
    else:
        raise RuntimeError(f"blank page after {what}: {colors}")
    if screen.colors(picture, 0, 0, picture[0], picture[1]) < 40:
        raise RuntimeError(f"blank window after {what}")


def pane(n):
    return f'[data-pane-id="perf-4-pane-{n}"]'


def open_palette(app):
    app.run("""window.dispatchEvent(new KeyboardEvent('keydown', { key: 'P', code: 'KeyP',
        ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }))""")
    app.wait_for("return !!document.querySelector('[role=dialog]')")


def close_palette(app):
    app.run("""document.activeElement.dispatchEvent(new KeyboardEvent('keydown',
        { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }))""")
    app.wait_for("return !document.querySelector('[role=dialog]')")


def maximize(app):
    app.run("""[...document.querySelectorAll('button')]
        .find((b) => /^(maximi[sz]e|restore)/i.test(b.ariaLabel ?? '')).click()""")


def run(app, port, minutes):
    serve(port, COLORS)
    names = list(COLORS)
    app.open_workspace(5)
    count = {"tabs": 0, "resizes": 0, "covers": 0}
    for n, name in enumerate(names):
        area = pane(1 + n % 2)
        click(app, "New tab", area)
        time.sleep(0.2)
        type_address(app, f"http://127.0.0.1:{port}/{name}", area)
        check(app, [name], f"opening {name}")
        count["tabs"] += 1
    web = app.web_processes()
    end = time.monotonic() + minutes * 60
    turn = 0
    while turn < 3 or time.monotonic() < end:
        for n in range(3):
            left, right = names[n * 2], names[n * 2 + 1]
            for area, name in ((pane(1), left), (pane(2), right)):
                app.wait_for("""const t = [...document.querySelectorAll(arguments[0] + ' [role="tab"]')]
                    .find((t) => t.innerText.includes('/' + arguments[1])); t?.click(); return !!t""", area, name)
                count["tabs"] += 1
            check(app, [left, right], f"switching to {left} and {right}")
            for _ in range(6):
                maximize(app)
                time.sleep(0.12)
                count["resizes"] += 1
            check(app, [left, right], "resizing")
            # Also proves that this check can tell a missing page from a visible one.
            open_palette(app)
            time.sleep(0.6)
            if any(shows(screen.capture(), c) for c in (left, right)):
                raise RuntimeError("a page stayed on top of the command palette")
            close_palette(app)
            check(app, [left, right], "closing the palette")
            for _ in range(6):
                open_palette(app)
                time.sleep(0.1)
                close_palette(app)
                time.sleep(0.1)
                count["covers"] += 1
            check(app, [left, right], "covering")
        app.open_workspace(1)
        time.sleep(0.3)
        app.open_workspace(5)
        turn += 1
        print(f"turn {turn}: {count}", file=sys.stderr, flush=True)
    if app.web_processes() != web:
        raise RuntimeError("a web process was replaced, so it crashed")
    return {"stable": True, "turns": turn, **count}
