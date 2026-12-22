"""Looks for crashes and blank windows while web pages open, hide, move and resize."""
import sys
import time

import screen
from long_session import Page, click, serve, type_address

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


def tabs(app):
    """How many browser tabs are loaded, and how many sleep."""
    panes = [p for w in app.invoke("get_tony_usage", refresh=False)["workspaces"] for p in w["panes"]]
    return sum(p["tabs_live"] for p in panes), sum(p["tabs_asleep"] for p in panes)


def run_sleep(app, port):
    """Opens a page with typed text and five more. Three hidden ones may stay, plus the typed one."""
    serve(port)
    app.open_workspace(4)
    for name in ("typed", "one", "two", "three", "four", "five"):
        click(app, "New tab")
        time.sleep(0.2)
        type_address(app, f"http://127.0.0.1:{port}/{name}")
        app.wait_for("return !!document.querySelector(`[aria-label='Close tab /${arguments[0]}']`)", name)
        time.sleep(0.5)
    open_tabs = len(app.run("return [...document.querySelectorAll('[role=tab]')].map((t) => t.innerText)"))
    end = time.monotonic() + 45  # the limit leaves a tab alone for its first 30 s
    while tabs(app)[0] > 5 and time.monotonic() < end:
        time.sleep(1)
    time.sleep(6)  # long enough for one more pass, which must change nothing
    live, asleep = tabs(app)
    before = Page.loads.count("typed"), Page.loads.count("one")
    for name in ("typed", "one"):
        app.run("""[...document.querySelectorAll('[role="tab"]')]
            .find((t) => t.innerText.includes('/' + arguments[0])).click()""", name)
        time.sleep(2)
    after = Page.loads.count("typed"), Page.loads.count("one")
    return {"tabs": open_tabs, "loaded": live, "asleep": asleep,
            "typed_text_kept": before[0] == after[0], "slept_tab_reloaded": after[1] == before[1] + 1}


def run(app, port, minutes):
    serve(port, COLORS)
    names = list(COLORS)
    window = app.web_processes()  # only the main window's, before any page is open
    app.run("""window.__slept = 0;
        const t = window.__TAURI_INTERNALS__;
        t.invoke('plugin:event|listen', { event: 'browser-tab-slept', target: { kind: 'Any' },
            handler: t.transformCallback(() => window.__slept++) })""")
    app.open_workspace(5)
    count = {"tabs": 0, "resizes": 0, "covers": 0}
    for n, name in enumerate(names):
        area = pane(1 + n % 2)
        click(app, "New tab", area)
        time.sleep(0.2)
        type_address(app, f"http://127.0.0.1:{port}/{name}", area)
        check(app, [name], f"opening {name}")
        count["tabs"] += 1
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
    if not window or not window <= app.web_processes():
        raise RuntimeError("the main window's process was replaced, so it crashed")
    # A page may load again only because Tony put it to sleep.
    again = sum(name in COLORS for name in Page.loads) - len(COLORS)
    slept = app.run("return window.__slept")
    if again > slept:
        raise RuntimeError(f"{again} pages loaded again but only {slept} slept")
    return {"stable": True, "turns": turn, **count, "slept": slept, "loaded_again": again}
