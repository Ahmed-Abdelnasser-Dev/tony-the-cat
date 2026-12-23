# Measuring speed and memory

Runs a release build of Tony in a hidden display, with made-up projects and its own temporary settings. It never touches the Tony you are using, and web pages in it can only come from this computer. Linux only: needs `kwin_wayland`, `dbus-run-session` and `WebKitWebDriver`.

```bash
cd apps/cockpit && pnpm tauri build --no-bundle && cd ../..
python3 scripts/perf/measure.py --app target/release/tony-the-cat-desktop --scenario busy
```

| Scenario | What happens |
|---|---|
| `idle` | One project open, three terminals, nothing running |
| `busy` | The same, with one terminal writing like an agent |
| `long` | 40 project switches, 12 browser tabs opened and closed, 12 MB of output |

`--graphics on|off` sets the graphics mode, `--shot file.png` saves a picture, and `--only bursts --rounds 3` repeats one part of `long` to see whether memory levels off. Run the scenarios one at a time: they disturb each other's processor numbers. Take the middle of three runs.

Processor use is in percent of one core. Memory is Pss plus SwapPss in MB.

Two more check behaviour instead of speed: `stable` (web pages opened, covered and resized for `--minutes`, looking for crashes and blank pages) and `sleep` (the limit of three hidden tabs, and typed text). `--size 2560x1600 --scale 1.25` measures a maximized window on a larger display.

## Results

RTX 4060 Mobile, KDE Wayland, WebKitGTK 2.54. App plus web process, middle of three runs.

| Version | Idle | Busy | Busy, 2560x1600 | Long: start to end |
|---|---|---|---|---|
| Before (bb22aa3), graphics card off | 2.4% | 32.8% | 115% | 481 to 666 MB (+38%) |
| After, graphics card off | not measured | 22.2% | 69% | 368 to 514 MB (+39%) |
| After, graphics card on (the default) | 1.4% | 18.6% | 29% | 630 to 776 MB (+23%) |
| New look, graphics card on | 1.4% | 17.4% | 28.4% | not measured |

Against the goals: idle under 3% is met. Busy at half of before (16.4%) is narrowly missed in the small window and met on the larger display. Memory within 10% after a long session is missed.

What the long session showed:

- Closed terminals are released: 553 opened, and only the 3 on screen are left.
- Repeated, memory levels off after about three rounds instead of growing for ever. The web view keeps the room it needed at its busiest.
- The app process kept freed memory in many heaps (188 MB after 200 project switches). Limited to two heaps it was 67 MB in the same test.
- The graphics card costs memory: about 260 MB more after a long session.

Stability with the graphics card on, at 2048x1280: 10 minutes on an earlier build of this work (288 tab switches, 846 resizes, 846 covers) and 90 seconds on the finished one (54, 144 and 144). No crash and no blank page.
