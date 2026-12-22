#!/usr/bin/env python3
"""Made-up agent output: a status line redrawn every 16 ms, a new line every 80 ms."""
import argparse
import random
import sys
import time

WORDS = "reads writes checks updates the total tax coupon test file value result order cart".split()


def frames(count, seed):
    rng = random.Random(seed)
    for n in range(count):
        line = ""
        if n % 5 == 0:
            text = " ".join(rng.choice(WORDS) for _ in range(10))
            line = f"\r\x1b[2K\x1b[3{rng.randint(1, 6)}m{n:06d}\x1b[0m {text}\r\n"
        yield f"{line}\r\x1b[2K\x1b[32m✻ Thinking\x1b[0m ({n} steps)".encode()


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--seconds", type=float, default=3600)
    p.add_argument("--seed", type=int, default=1)
    p.add_argument("--no-wait", action="store_true", help="print at once instead of in real time")
    args = p.parse_args()
    out = sys.stdout.buffer
    for frame in frames(int(args.seconds / 0.016), args.seed):
        out.write(frame)
        out.flush()
        if not args.no_wait:
            time.sleep(0.016)


if __name__ == "__main__":
    main()
