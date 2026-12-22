# Speed and memory: design

Date: 2026-12-22
Status: approved 2026-12-22
Part 1 of 3 of the next version (1 speed and memory, 2 new look, 3 motion). Parts 2 and 3 get their own documents.

## Why

The user reports high memory use, an app that gets slower over time, and the web browser as the worst part. The new look and its motion also need a window that can draw smoothly.

## What was measured (2026-12-22, Linux, KDE Wayland, RTX 4060 Mobile, WebKitGTK 2.54)

The user's running app, read-only, four hours after launch, no browser tab open. "Core" means one processor core.

| | App process | Web process |
|---|---|---|
| Average since launch | 7% of a core | 3% |
| While an agent writes in a terminal (three 8 s samples) | 34 to 47% | 28 to 36% |
| Memory (Pss, plus swapped out) | 183 MB + 34 MB | 283 MB + 86 MB |

Almost all of the busy time is on the main thread of each process. The app is not busy when nothing happens; **live terminal output is the cost**.

A separate test page with three xterm terminals, one of them written to continuously, in a hidden 1600x900 display. One run of about 4 s per row, so small differences mean nothing:

| Graphics card | Write every | App process | Web process | Web memory |
|---|---|---|---|---|
| off (Tony today) | 16 ms | 15 to 17% | 27% | 124 to 130 MB |
| off | 33 ms | 13% | 18% | 123 MB |
| off | 60 ms | 12% | 13% | 118 MB |
| on | 16 ms | 6% | 24% | 180 MB |
| on | 60 ms | 5% | 12% | 171 MB |

- Fewer, larger writes cut the web process's work by about half.
- Drawing with the graphics card cuts the app process's work by more than half, for about 50 MB more memory in the web process.
- xterm's WebGL renderer: slower with the card off (55 to 63% web process). With the card on it used 10%, but the page never reported back, so that result is not trusted.

## What the code shows

1. `src-tauri/src/main.rs` turns WebKit's graphics path off on Wayland with NVIDIA, because of crashes and blank windows. It has not been retested on current versions here.
2. That setting is inherited by every program started in a Tony terminal.
3. `lib.rs` sends one `pty-output` event per read (at most 4 KB) with `app.emit`, to every listener. Each `TerminalPane` receives all output and drops what is not its own.
4. `telemetry-update` arrives every 2 s and is stored in `App.tsx`, so the whole window re-renders. Only the usage window and System Panes show it.
5. `BrowserPane.tsx` watches every change under `document.body`, including terminal rows. A busy terminal beside a web page therefore re-measures the page position up to once per frame.
6. Hidden browser tabs stay fully awake for up to about 30 minutes, with no limit on how many. Linux cannot freeze them (ADR 0006).

**Not yet known:** whether the app really slows down over hours, and why. Nothing measured so far proves a leak. Step 1 below tests it before anything is claimed or fixed.

## Goals

Measured with the same recorded output, before and after:

1. While an agent writes: at most half of today's processor use, app and web process combined.
2. Nothing happening: under 3% of a core combined.
3. After a compressed long session (step 1), memory within 10% of its value at the start with the same Panes open.
4. No more than 3 hidden browser tabs awake at a time, not counting protected ones.
5. Typing feels at least as immediate as today: a lone key's echo is never held back.

## Non-goals

- Visual changes. The app looks the same after this part.
- Reducing what agents themselves use.
- Replacing xterm, Tauri or WebKitGTK.

## Anti-goals

- Lost, repeated or reordered terminal output.
- A blank or crashing window, on any machine.
- A browser tab that reloads while it plays sound, is pinned, or was just used.

## Approaches considered

For the order of the whole version, the user picked speed first, then look, then motion.

For this part:

- **Fix the measured causes in place (chosen).** Small, separately testable changes, each checked against the baseline.
- **Switch the terminal to WebGL drawing.** Worse without the graphics card, unproven with it. Can be revisited after step 3.
- **Draw terminals natively, outside the web view.** Fastest in theory, but a rewrite, and native surfaces sit above menus, as browser tabs already do.

## The work, in order

### 1. A repeatable measurement
A script in the repository that replays recorded terminal output and reports processor use and memory for the app and web processes. The recording must be synthetic: no real session text. It includes a compressed long session (many Workspace switches, tabs opened and closed, and megabytes of output) to find anything that keeps growing. If something does, its fix joins this part; if nothing does, say so. Must run in about a minute per scenario, separate from the user's running app and settings.

### 2. Send terminal output in batches
- Collect output per Pane and send at most about 30 batches a second. The first output after a quiet moment goes out at once, so typing is not delayed.
- Cap a batch by size, so a flood neither grows without limit nor blocks other Panes.
- Send each batch only to the Pane it belongs to, and never to web pages.
- Keep `session` and `end` meaning what they mean now, because replay on remount depends on them. Flush what is waiting before `pty-exit`.

### 3. Use the graphics card when it is safe
- Retest current WebKitGTK and NVIDIA with several browser tabs open, resizing, hiding and showing.
- If stable: on by default, with a safety net. Tony notes that a start with the graphics card is in progress and clears the note once the window has drawn and stayed up briefly. If the note is still there at the next start, that start and later ones use the current mode. A setting can turn it back on. An environment variable set by the user always wins.
- If not stable: keep today's mode and report it. Steps 2, 4 and 5 stand on their own, but goal 1 may then not be met.
- In both cases, stop passing Tony's own graphics setting to programs in terminals. A value the user set themselves is still passed on.

### 4. Stop redrawing the whole window
- Telemetry is read and sent only while a view that shows it is open.
- State that changes often lives in the part that shows it, not in `App.tsx`.

### 5. A lighter browser
- Re-measure the page position only when something relevant changes: the Pane's size or place, layout dragging, scrolling, or an overlay opening or closing. Terminal output must not trigger it.
- Keep at most 3 hidden tabs awake across the app; when a fourth is hidden, the one hidden longest sleeps. Sleep hidden tabs after 10 minutes instead of 30, with the existing scaling. Waking works as today: the page reloads at its saved address.
- Never sleep a tab automatically if it plays sound, is pinned, or holds unsaved form text. Detecting form text is new; if it cannot be read for a page, treat the tab as holding some.
- Tabs protected this way do not count toward the 3.
- A visible page covered by a menu or dialog is not hidden, so it never sleeps because of it. Today it counts as hidden.

## Memory statement (docs/memory-guideline.md)

1. **Holds:** one waiting batch per Pane, capped (64 KB); one small note file for step 3. Graphics mode adds roughly 50 MB in the web process.
2. **Resource kind and loss class:** no new kind. Browser tabs stay Cheap and become Never-auto while they hold form text.
3. **Sleep and wake:** unchanged. A batch is not saved separately; the existing backlog already holds that output.
4. **Short and long sessions:** batches are removed with their Pane; hidden awake tabs are now limited.
5. **Measurement:** unchanged in Tony Usage; step 1 adds the repeatable script.
6. **Tests:** see below.

## Tests

- Batching: order kept, nothing lost or repeated, immediate first output, size cap, flush before exit, removal with the Pane, and remount in the middle of output.
- Graphics choice as a pure function: every mix of platform, user variable, note file and setting.
- Terminal environment: Tony's setting is absent, the user's own is kept.
- Tab policy: fourth hidden tab, 10 minutes, sound, pin, form text, unreadable form state, and a sleep then wake round trip.
- Browser position: terminal output causes no re-measure; opening a menu, resizing and scrolling do.
- Before and after numbers from step 1 go in each pull request.
- Windows tests keep passing; batching and tab limits apply there too.

## Decided by whom

- **User:** speed first, then look, then motion.
- **Claude's calls, open to change:** 30 batches a second, 64 KB, 3 awake hidden tabs, 10 minutes, the form text rule, and the graphics safety net.
- **Left to the builder:** module boundaries, how a batch reaches only its Pane, and the script's form.
