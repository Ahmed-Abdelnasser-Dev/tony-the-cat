#!/usr/bin/env python3
"""Measures Tony's processor use and memory in a hidden display. See README.md."""
import argparse
import json
import os
import shlex
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import long_session  # noqa: E402
import screen  # noqa: E402
import stability  # noqa: E402
from driver import Tony, free_port  # noqa: E402

GRAPHICS_VAR = "WEBKIT_DISABLE_DMABUF_RENDERER"


def cpu_percent(before, after, seconds, ticks_per_second=None):
    ticks_per_second = ticks_per_second or os.sysconf("SC_CLK_TCK")
    return round((after - before) / ticks_per_second / seconds * 100, 1)


def parse_rollup(text):
    """Memory in MB: this process's share of its pages, in RAM and swapped out."""
    kb = 0
    for line in text.splitlines():
        name, _, rest = line.partition(":")
        if name in ("Pss", "SwapPss"):
            kb += int(rest.split()[0])
    return round(kb / 1024, 1)


def stat(pid):
    raw = Path(f"/proc/{pid}/stat").read_text()
    name = raw[raw.index("(") + 1 : raw.rindex(")")]
    fields = raw[raw.rindex(")") + 2 :].split()
    return name, int(fields[1]), int(fields[11]) + int(fields[12])


def tony_processes(app_pid):
    """The app and its web processes, as {pid: "app" | "web"}."""
    found = {app_pid: "app"}
    for entry in os.listdir("/proc"):
        if entry.isdigit():
            try:
                name, parent, _ = stat(entry)
            except OSError:
                continue
            if parent == app_pid and name.startswith("WebKitWebProc"):
                found[int(entry)] = "web"
    return found


def memory(app_pid):
    total = {"app": 0.0, "web": 0.0}
    for pid, kind in tony_processes(app_pid).items():
        try:
            total[kind] += parse_rollup(Path(f"/proc/{pid}/smaps_rollup").read_text())
        except OSError:
            continue  # it ended just now
    return total


def sample(app_pid, seconds):
    procs = tony_processes(app_pid)
    before = {pid: stat(pid)[2] for pid in procs}
    started = time.monotonic()
    time.sleep(seconds)
    elapsed = time.monotonic() - started
    use = {"app": 0.0, "web": 0.0}
    for pid, kind in procs.items():
        use[kind] += cpu_percent(before[pid], stat(pid)[2], elapsed)
    return use


def workspace(index, home, port):
    """One made-up project: three terminals, the first one busy. The fourth project also has a browser."""
    ws = f"perf-{index}"
    lines = ["[[workspaces]]", f'id = "{ws}"', f'name = "{ws}"', f'root_dir = "{home}"', 'layout = "split70_30"']
    for n in range(3):
        role, target = "shell", "bash"
        if (index, n) in ((3, 1), (4, 1), (4, 2)):
            role, target = "browser", f"http://127.0.0.1:{port}/start"
        folder = home / ("busy" if n == 0 else "quiet")
        lines += ["[[workspaces.panes]]", f'id = "{ws}-pane-{n}"', f'title = "Pane {n}"',
                  f'role = "{role}"', f'cwd = "{folder}"', f'target = "{target}"']
    return "\n".join(lines)


def prepare(root, scenario, port):
    home = root / "home"
    for folder in ("busy", "quiet"):
        (home / folder).mkdir(parents=True)
    config = root / "config" / "tony-the-cat"
    config.mkdir(parents=True)
    text = 'active_workspace_id = "perf-0"\n\n' + "\n\n".join(workspace(i, home, port) for i in range(5))
    (config / "workspaces.toml").write_text(text + "\n")
    busy = "" if scenario == "idle" else f'[ "$PWD" = "{home}/busy" ] && {sys.executable} {HERE}/replay.py\n'
    (home / ".bash_profile").write_text("PS1='$ '\n" + busy)


def environment(root, graphics):
    keep = ("PATH", "LANG", "XDG_RUNTIME_DIR", "WAYLAND_DISPLAY", "DBUS_SESSION_BUS_ADDRESS", "XDG_SESSION_TYPE")
    env = {k: os.environ[k] for k in keep if k in os.environ}
    env.update(HOME=str(root / "home"), SHELL="/bin/bash", GDK_BACKEND="wayland", NO_AT_BRIDGE="1",
               # Web pages in a test run may only come from this computer.
               http_proxy="http://127.0.0.1:9", https_proxy="http://127.0.0.1:9", no_proxy="127.0.0.1,localhost")
    for name in ("config", "data", "cache", "state"):
        (root / name).mkdir(exist_ok=True)
        env[f"XDG_{name.upper()}_HOME"] = str(root / name)
    if graphics == "off":
        env[GRAPHICS_VAR] = "1"
    elif graphics == "on":
        env[GRAPHICS_VAR] = "0"
    return env


def median_of(values):
    return sorted(values)[len(values) // 2]


def steady(app):
    """Processor use and memory while nothing changes but the terminal output."""
    app.open_workspace(1)
    time.sleep(6)
    start = memory(app.pid)
    samples = [sample(app.pid, 5) for _ in range(4)]
    end = memory(app.pid)
    return {
        "app_cpu": median_of([s["app"] for s in samples]),
        "web_cpu": median_of([s["web"] for s in samples]),
        **summary(start, end),
    }


def summary(start, end):
    return {
        "app_mb": round(end["app"], 1),
        "web_mb": round(end["web"], 1),
        "start_mb": round(sum(start.values()), 1),
        "end_mb": round(sum(end.values()), 1),
    }


def inside(args):
    """Runs in the hidden display."""
    root = Path(args.root)
    app = Tony(args.app, environment(root, args.graphics))
    try:
        app.wait_for("return document.body.innerText.includes('perf-0')", seconds=15)
        if args.scale != "1":
            app.run("""[...document.querySelectorAll('button')]
                .find((b) => /^maximi[sz]e/i.test(b.ariaLabel ?? '')).click()""")
        if args.scenario == "long":
            result = long_session.run(app, args.port, memory, summary, args.only, args.rounds)
        elif args.scenario == "sleep":
            result = stability.run_sleep(app, args.port)
        elif args.scenario == "stable":
            result = stability.run(app, args.port, args.minutes)
        else:
            result = steady(app)
        if args.shot:
            screen.save(args.shot, screen.capture())
    except Exception:
        if args.shot:
            screen.save(args.shot, screen.capture())
        raise
    finally:
        app.close()
    (root / "result.json").write_text(json.dumps(result))


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--app", required=True)
    p.add_argument("--scenario", choices=["idle", "busy", "long", "stable", "sleep"], required=True)
    p.add_argument("--graphics", choices=["on", "off", "auto"], default="auto")
    p.add_argument("--size", default="1600x900", help="size of the hidden display")
    p.add_argument("--scale", default="1", help="its scale; the window is maximized when this is given")
    p.add_argument("--out")
    p.add_argument("--shot", help="save a picture of the window here")
    p.add_argument("--only", nargs="+", choices=list(long_session.ACTIVITIES), help="long only: repeat just these, in this order")
    p.add_argument("--rounds", type=int, default=1, help="long only: how often to repeat it")
    p.add_argument("--minutes", type=float, default=0.5, help="stable only: how long to go on")
    p.add_argument("--root", help=argparse.SUPPRESS)
    p.add_argument("--port", type=int, help=argparse.SUPPRESS)
    args = p.parse_args()
    if args.root:
        return inside(args)

    root = Path(tempfile.mkdtemp(prefix="tony-perf-"))
    try:
        port = free_port()
        width, height = args.size.split("x")
        prepare(root, args.scenario, port)
        inner = [sys.executable, str(Path(__file__).resolve()), "--root", str(root), "--app",
                 str(Path(args.app).resolve()), "--scenario", args.scenario, "--graphics", args.graphics, "--port", str(port), "--scale", args.scale]
        inner += ["--rounds", str(args.rounds), "--minutes", str(args.minutes)] + (["--only", *args.only] if args.only else [])
        if args.shot:
            inner += ["--shot", str(Path(args.shot).resolve())]
        cmd = ["dbus-run-session", "--", "kwin_wayland", "--virtual", "--width", width, "--height", height, "--scale", args.scale,
               "--socket", f"tony-perf-{os.getpid()}", "--no-lockscreen", "--exit-with-session", shlex.join(inner)]
        # Output goes to a file: services started on the private bus would hold a pipe open.
        with (root / "display.log").open("w") as log:
            display = subprocess.Popen(cmd, stdout=log, stderr=log, start_new_session=True,
                                       env={**os.environ, "KWIN_SCREENSHOT_NO_PERMISSION_CHECKS": "1"})
            try:
                display.wait(150 + args.minutes * 60 + args.rounds * 60)
            finally:
                try:
                    os.killpg(display.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
        result_file = root / "result.json"
        if not result_file.exists():
            print((root / "display.log").read_text()[-2500:], file=sys.stderr)
            return 1
        result = {"scenario": args.scenario, "graphics": args.graphics, **json.loads(result_file.read_text())}
        print(json.dumps(result))
        if args.out:
            Path(args.out).write_text(json.dumps(result, indent=2) + "\n")
        return 0
    finally:
        shutil.rmtree(root, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
