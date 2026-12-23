#!/usr/bin/env python3
"""Stands in for claude and codex: prints a made-up conversation and reports its state like they do.

It reports whatever is written to `.<name>-says` in its folder: `working`, `blocked approve Bash: ls`.
"""
import base64
import os
import select
import sys
import time
import tty
from pathlib import Path

name = Path(sys.argv[0]).name
says = Path(f".{name}-says")
app = {"claude": "claude-code"}.get(name, name)
tty.setcbreak(0)


def out(text):
    sys.stdout.write(text.replace("\n", "\r\n"))
    sys.stdout.flush()


out("\x1b]7501;?\x07")
heard = b""
end = time.monotonic() + 3
while time.monotonic() < end and b"7501;?;v=1" not in heard:
    if select.select([0], [], [], 0.1)[0]:
        heard += os.read(0, 1000)
answered = b"7501;?;v=1" in heard

out(f"""\x1b[2J\x1b[H\x1b[1m{name}\x1b[0m \x1b[90mdemo\x1b[0m

\x1b[48;5;237m\x1b[97m > The cart total is wrong when a coupon is used. \x1b[0m

I'll look at how the total is built.

\x1b[90m  Read src/checkout/total.ts\x1b[0m

The coupon is taken off after tax. It should come off before.

\x1b[32m+  return addTax(subtotal - coupon);\x1b[0m
\x1b[31m-  return addTax(subtotal) - coupon;\x1b[0m

\x1b[33mwarning\x1b[0m \x1b[34mblue\x1b[0m \x1b[35mmagenta\x1b[0m \x1b[36mcyan\x1b[0m \x1b[90mquiet\x1b[0m
\u256d{'\u2500' * 34}\u256e
\u2502 Box drawing lines up?            \u2502
\u2570{'\u2500' * 34}\u256f
""")
if not answered:
    out("\x1b[31mnobody answered\x1b[0m\n")
last = None
while True:
    try:
        now = says.read_text().strip()
    except OSError:
        now = "idle"
    if now != last and answered:
        last = now
        state, _, message = now.partition(" ")
        if state == "exit":
            sys.exit(int(message or 0))
        msg = f":kind=permission:msg={base64.b64encode(message.encode()).decode()}" if message else ""
        out(f"\x1b]7501;state={state}:app={app}{msg}\x07")
    if select.select([0], [], [], 0.1)[0]:
        os.read(0, 1000)
