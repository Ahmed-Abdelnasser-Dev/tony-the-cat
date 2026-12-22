#!/usr/bin/env python3
"""Opens the real app in a hidden display with made-up projects, and takes pictures. See README.md."""
import argparse
import http.server
import importlib.util
import json
import os
import shlex
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import traceback
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "perf"))

import screen  # noqa: E402
from driver import Tony, free_port  # noqa: E402
from measure import environment  # noqa: E402

PAGE = """<!doctype html><title>Your cart</title><body style="margin:0;font:16px sans-serif;background:#fff;color:#222">
<div style="padding:18px 28px;border-bottom:1px solid #ddd"><b>Corner Shop</b></div><div style="padding:28px">
<h1>Your cart</h1><p>Ceramic mug $18.00<p>Coffee beans $14.50<p><b>Total $29.70</b></div>"""

# id, name, branch, icon, color, sessions as (id, title, role, target)
PROJECTS = [
    ("ws-1", "tony-the-cat", "main", [("pane-11", "Claude", "claude", ""), ("pane-12", "zsh", "shell", "bash")]),
    ("ws-2", "corner-shop", "fix/coupon-tax", [
        ("pane-21", "Fix coupon total", "claude", ""), ("pane-22", "Email receipts", "codex", ""),
        ("pane-23", "pnpm dev", "shell", "bash")]),
    ("ws-3", "acme-storefront-orders-service", "search", [("pane-31", "Your cart", "browser", "PAGE"),
                                                       ("pane-32", "bash", "shell", "bash")]),
    ("ws-4", "field-notes", "main", [("pane-41", "Files", "files", ""), ("pane-42", "System", "resources", ""),
                                    ("pane-43", "notes.md", "editor", "notes.md")]),
    ("ws-5", "empty-studio", "main", []),
]


def prepare(root, port, extra):
    home = root / "home"
    (root / "bin").mkdir()
    for name in ("claude", "codex"):
        os.symlink(HERE / "agent.py", root / "bin" / name)
    projects = PROJECTS + [(f"ws-{n}", f"another-project-with-a-long-name-{n}", "main", []) for n in range(6, 6 + extra)]
    text = ['active_workspace_id = "ws-1"']
    for ws, name, branch, sessions in projects:
        folder = home / "Projects" / name
        (folder / ".git").mkdir(parents=True)
        (folder / ".git" / "HEAD").write_text(f"ref: refs/heads/{branch}\n")
        (folder / "src").mkdir()
        (folder / "notes.md").write_text("# Notes\n\nThe quick brown cat.\n")
        text += ["[[workspaces]]", f'id = "{ws}"', f'name = "{name}"', f'root_dir = "{folder}"', 'layout = "split70_30"'] + ([] if sessions else ["panes = []"])
        for pane, title, role, target in sessions:
            target = f"http://127.0.0.1:{port}/cart" if target == "PAGE" else str(folder / target) if role == "editor" else target
            text += ["[[workspaces.panes]]", f'id = "{pane}"', f'title = "{title}"', 'role = { custom = "files" }' if role == "files" else f'role = "{role}"',
                     f'cwd = "{folder}"'] + ([f'target = "{target}"'] if target else [])
    config = root / "config" / "tony-the-cat"
    config.mkdir(parents=True)
    (config / "workspaces.toml").write_text("\n".join(text) + "\n")
    (home / ".bash_profile").write_text("PS1='$ '\n")


class Look:
    """What a steps file gets."""

    def __init__(self, app, root, out):
        self.app, self.root, self.out = app, root, out

    def shot(self, name, wait=0.6):
        time.sleep(wait)
        screen.save(self.out / f"{name}.png", screen.capture())

    def say(self, project, agent, text):
        (self.root / "home" / "Projects" / project / f".{agent}-says").write_text(text)

    def run(self, script, *args):
        return self.app.run(script, *args)

    def wait(self, script, *args, seconds=8):
        self.app.wait_for(script, *args, seconds=seconds)

    def text(self, wanted, seconds=8):
        self.wait("return document.body.innerText.includes(arguments[0])", wanted, seconds=seconds)

    def click(self, name):
        """Clicks the first visible button, tab or menu item with this name."""
        self.wait("""const b = [...document.querySelectorAll('button, [role=tab], [role=menuitem]')].find((b) =>
              (b.ariaLabel ?? b.innerText).trim().startsWith(arguments[0]) && b.getClientRects().length > 0 && !b.disabled);
            if (!b) return false;
            for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup'])
              b.dispatchEvent(new (t.startsWith('p') ? PointerEvent : MouseEvent)(t, { bubbles: true, button: 0 }));
            b.click(); return true""", name)

    def key(self, key, target=None, **mods):
        self.run("""(document.querySelector(arguments[2] ?? 'x-none') ?? document.activeElement ?? document.body).dispatchEvent(
              new KeyboardEvent('keydown', { key: arguments[0], bubbles: true, cancelable: true, ...arguments[1] }))""",
                 key, mods, target)

    def theme(self, name):
        self.run("localStorage.setItem('cockpit-theme', arguments[0]); location.reload()", name)
        time.sleep(1)
        self.text("corner-shop")


def inside(args):
    root, out = Path(args.root), Path(args.out)

    class Page(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200)
            self.send_header("Content-Type", "text/html")
            self.end_headers()
            self.wfile.write(PAGE.encode())

        def log_message(self, *_):
            pass

    server = http.server.ThreadingHTTPServer(("127.0.0.1", args.port), Page)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    env = environment(root, "auto")
    env["PATH"] = f"{root}/bin:{env['PATH']}"
    app = Tony(args.app, env)
    result = {"ok": False}
    look = Look(app, root, out)
    try:
        look.text("corner-shop", seconds=15)
        app.run("""[...document.querySelectorAll('button')].find((b) => /^maximi[sz]e/i.test(b.ariaLabel ?? ''))?.click()""")
        time.sleep(0.8)
        spec = importlib.util.spec_from_file_location("steps", args.steps)
        steps = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(steps)
        steps.run(look)
        result["ok"] = True
    except Exception:
        result["error"] = traceback.format_exc()
        look.shot("failed", 0)
    finally:
        app.close()
        (root / "result.json").write_text(json.dumps(result))


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("steps", help="a Python file with run(look)")
    p.add_argument("--app", required=True)
    p.add_argument("--out", required=True, help="folder for the pictures")
    p.add_argument("--size", default="1380x860")
    p.add_argument("--scale", default="1")
    p.add_argument("--extra", type=int, default=0, help="this many more projects with long names")
    p.add_argument("--root", help=argparse.SUPPRESS)
    p.add_argument("--port", type=int, help=argparse.SUPPRESS)
    args = p.parse_args()
    if args.root:
        return inside(args)
    out = Path(args.out).resolve()
    out.mkdir(parents=True, exist_ok=True)
    root = Path(tempfile.mkdtemp(prefix="tony-look-"))
    try:
        port = free_port()
        prepare(root, port, args.extra)
        width, height = args.size.split("x")
        inner = [sys.executable, str(HERE / "look.py"), str(Path(args.steps).resolve()), "--app", str(Path(args.app).resolve()),
                 "--out", str(out), "--root", str(root), "--port", str(port)]
        cmd = ["dbus-run-session", "--", "kwin_wayland", "--virtual", "--width", width, "--height", height, "--scale", args.scale,
               "--socket", f"tony-look-{os.getpid()}", "--no-lockscreen", "--exit-with-session", shlex.join(inner)]
        with (root / "display.log").open("w") as log:
            display = subprocess.Popen(cmd, stdout=log, stderr=log, start_new_session=True,
                                       env={**os.environ, "KWIN_SCREENSHOT_NO_PERMISSION_CHECKS": "1"})
            try:
                display.wait(110)
            finally:
                try:
                    os.killpg(display.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
        try:
            result = json.loads((root / "result.json").read_text())
        except OSError:
            result = {"ok": False, "error": (root / "display.log").read_text()[-2500:]}
        print("ok" if result["ok"] else result["error"])
        return 0 if result["ok"] else 1
    finally:
        shutil.rmtree(root, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
