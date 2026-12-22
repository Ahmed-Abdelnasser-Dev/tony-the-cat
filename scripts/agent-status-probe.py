#!/usr/bin/env python3
"""Shows what an agent tells its terminal about itself (escape sequence 7501).

Usage: agent-status-probe.py claude|codex

Starts Codex in a throwaway git folder, or Claude in the current one (which you must already trust), answers its question the way Tony does, asks it for one
command that needs approval, refuses it, and asks for a short answer. It uses a little of your plan.
Codex gets its own settings folder that borrows only your login, so your settings stay as they are.
"""

import base64
import fcntl
import os
import pty
import re
import select
import signal
import struct
import subprocess
import sys
import tempfile
import termios
import time

ANSWER = b"\x1b]7501;?;v=1\x07"
OSC = re.compile(rb"\x1b\]7501;([^\x07\x1b]*)(?:\x07|\x1b\\)")
SECONDS = 58


def main() -> None:
    agent = sys.argv[1] if len(sys.argv) > 1 else ""
    if agent not in ("claude", "codex"):
        sys.exit(__doc__)
    with tempfile.TemporaryDirectory() as tmp:
        project = os.path.join(tmp, "project")
        subprocess.run(["git", "init", "-q", project], check=True)
        env = {k: v for k, v in os.environ.items() if not k.startswith("CLAUDE")}
        env["TERM"] = "xterm-256color"
        for name in ("TERM_PROGRAM", "KITTY_WINDOW_ID", "KITTY_PID"):
            env.pop(name, None)
        if agent == "codex":
            home = os.path.join(tmp, "codex")
            os.mkdir(home)
            os.symlink(os.path.expanduser("~/.codex/auth.json"), os.path.join(home, "auth.json"))
            env["CODEX_HOME"] = home
            command = ["codex", "-a", "on-request", "-s", "read-only"]
        else:
            command = ["claude", "--strict-mcp-config", "--model", "haiku", "--settings", '{"permissions":{"ask":["Bash"]}}']
        run(command, project if agent == "codex" else os.getcwd(), env)


def run(command: list[str], cwd: str, env: dict[str, str]) -> None:
    pid, fd = pty.fork()
    if pid == 0:
        os.chdir(cwd)
        os.execvpe(command[0], command, env)
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 120, 0, 0))
    ask = b"Use your shell tool to run exactly: touch made-by-probe. Request approval if you need it."
    # Each step waits for its signal, then a moment more.
    steps = [("idle", ask), (None, b"\r"), ("blocked", b"\x1b"), ("idle", b"Reply with only: ok"), (None, b"\r")]
    start = changed = time.monotonic()
    trusted = False
    waiting, last = b"", ""
    try:
        while (now := time.monotonic() - start) < SECONDS:
            settled = time.monotonic() - changed > 1.5
            if settled and not trusted and "startup/trust" in last and "blocked" in last:
                os.write(fd, b"\r")  # The throwaway folder may be trusted.
                trusted = True
            elif settled and steps and (steps[0][0] is None or f"state={steps[0][0]}" in last):
                os.write(fd, steps[0][1])
                print(f"{now:5.1f}  typed {steps[0][1][:20]!r}")
                steps.pop(0)
                changed = time.monotonic()
            if not select.select([fd], [], [], 0.1)[0]:
                continue
            data = os.read(fd, 65536)
            if b"\x1b[c" in data:
                os.write(fd, b"\x1b[?62;22c")
            if b"\x1b[6n" in data:
                os.write(fd, b"\x1b[1;1R")
            waiting += data
            end = 0
            for m in OSC.finditer(waiting):
                end = m.end()
                text = m.group(1).decode("utf-8", "replace")
                if text == "?":
                    os.write(fd, ANSWER)
                if text != last:
                    print(f"{now:5.1f}  {readable(text)}")
                    changed = time.monotonic()
                last = text
            waiting = waiting[end:][-4096:]
    except OSError:
        print("the agent ended")
    finally:
        try:
            os.kill(pid, signal.SIGTERM)
            os.waitpid(pid, 0)
        except (ProcessLookupError, ChildProcessError):
            pass


def readable(text: str) -> str:
    def decode(m: re.Match[str]) -> str:
        try:
            return "msg=" + repr(base64.b64decode(m.group(1)).decode("utf-8", "replace"))
        except ValueError:
            return m.group(0)

    return re.sub(r"msg=([A-Za-z0-9+/=]+)", decode, text)


if __name__ == "__main__":
    main()
