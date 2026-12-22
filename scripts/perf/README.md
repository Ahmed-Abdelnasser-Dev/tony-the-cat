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

## Results

RTX 4060 Mobile, KDE Wayland, WebKitGTK 2.54. App plus web process, middle of three runs.

| Version | Idle | Busy | Long: start to end |
|---|---|---|---|
| Before (bb22aa3), graphics card off | 2.4% | 32.8% | 481 to 666 MB (+48%) |

Repeating one part at a time on the version before: project switches and browser tabs level off, so they do not leak. Output floods kept growing the app process (187, 232, 241 MB over three rounds): messages piled up faster than the window could take them. Sending output in batches stopped that.
