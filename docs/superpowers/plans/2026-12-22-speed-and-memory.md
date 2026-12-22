# Speed and Memory Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Halve the Cockpit's processor use while an agent writes, and keep its memory flat over a long session, with no visible change.

**Architecture:** Terminal output is batched per Pane in Rust and delivered by one listener that routes by Pane. WebKit's graphics path is chosen by a pure function with a crash marker on disk. Hidden browser tabs are limited by the existing memory policy.

**Tech Stack:** Rust (Tauri 2.12, tokio, portable-pty), React 19, xterm 6, Vitest, WebKitWebDriver and `kwin_wayland --virtual` for measuring.

**Spec:** `docs/superpowers/specs/2026-12-22-speed-and-memory-design.md`

## Global Constraints

- Branch `perf/speed-and-memory` from `origin/main` (bb22aa3 or later).
- Terminal output is never lost, repeated or reordered.
- About 30 batches a second (`33 ms`); first output after a quiet moment goes out at once; a batch holds at most `64 KB`.
- At most `3` hidden browser tabs awake, protected ones not counted; hidden tabs sleep after `10 min`, existing scaling kept (so 5 min in an inactive Workspace).
- A user-set `WEBKIT_DISABLE_DMABUF_RENDERER` always wins.
- No visual change except one Settings row (Task 4). No new runtime dependency.
- Never touch the user's running Tony, its settings or its processes. Test runs use a temporary `HOME`, `XDG_CONFIG_HOME`, `XDG_DATA_HOME` and `XDG_CACHE_HOME`.
- Linux and Windows suites both pass. Commits end with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.

## Review Focus

1. A Pane remounts halfway through a batch: the part already replayed is not shown again (Task 2).
2. A menu or dialog covers a visible web page for minutes: the page does not reload (Task 7).
3. A character split across two batches, such as an emoji: shown correctly (Task 2).
4. Tony is closed or killed seconds after starting: the graphics card may be switched off, and the user can switch it back on in Settings (Task 4).
5. Text typed in an embedded frame, such as a comment box: the tab is kept awake (Task 8).

---

### Task 1: Repeatable measurement

**Files:**
- Create: `scripts/perf/measure.py`, `scripts/perf/replay.py`, `scripts/perf/README.md`
- Test: `scripts/perf/test_measure.py` (standard library `unittest`)

**Interfaces:**
- Produces: `python3 scripts/perf/measure.py --app <binary> --scenario idle|busy|long [--graphics on|off] --out <file.json>`, printing one line per process. JSON keys: `scenario`, `graphics`, `app_cpu`, `web_cpu` (percent of one core), `app_mb`, `web_mb` (Pss + SwapPss), `start_mb`, `end_mb`.

- [ ] **Step 1:** Failing tests: `cpu_percent(ticks_before, ticks_after, seconds)` gives `50.0` for 100 ticks over 2 s at 100 Hz; `parse_rollup(text)` adds `Pss` and `SwapPss` and ignores other lines; `replay.py --seconds 1 --seed 1` gives identical bytes on two runs and contains no path from the real home folder.
- [ ] **Step 2:** Run `python3 -m unittest scripts/perf/test_measure.py`. Expected: fail, module missing.
- [ ] **Step 3:** Implement. `replay.py` writes synthetic agent output: a status line rewritten every 16 ms and a new colored line every 80 ms. `measure.py` starts the app inside `kwin_wayland --virtual --width 1600 --height 900` with its own socket name and the temporary folders; the temporary home's `.bashrc` runs `replay.py`, and a seeded `workspaces.toml` opens three terminal Panes. It stops only processes it started. `long` drives the app through `WebKitWebDriver` with `TAURI_WEBVIEW_AUTOMATION=true`: 40 Workspace switches, 12 browser tabs opened and closed on a local page, 20 MB of output, then compares memory with the start.
- [ ] **Step 4:** Rerun the tests. Expected: pass. Each scenario finishes in about 60 s.
- [ ] **Step 5:** Build a release binary of the unchanged app into a separate target folder and record `idle`, `busy` and `long`, three runs each, medians in `README.md` as the baseline. Do not run scenarios at the same time: they would disturb each other.
- [ ] **Step 6:** If `long` ends more than 10% above its start, find what grows (compare app and web process, then a WebKit heap snapshot) and add its fix as Task 1b with a failing test first. Otherwise write "no growth found" in the README.
- [ ] **Step 7:** Commit: `test: repeatable speed and memory measurement`

### Task 2: Terminal output in batches

**Files:**
- Create: `apps/cockpit/src-tauri/src/pty_batch.rs`, `apps/cockpit/src/lib/ptyStream.ts`
- Modify: `apps/cockpit/src-tauri/src/lib.rs` (`spawn_background_loops`), `apps/cockpit/src/components/TerminalPane.tsx:340-370`
- Test: in `pty_batch.rs`; `apps/cockpit/src/lib/ptyStream.test.ts`; `TerminalPane.test.tsx`

**Interfaces:**
- Produces (Rust):
  ```rust
  pub const BATCH_INTERVAL: Duration = Duration::from_millis(33);
  pub const BATCH_MAX_BYTES: usize = 64 * 1024;
  pub struct Batch { pub pane_id: String, pub data: Vec<u8>, pub session: u64, pub end: u64 }
  impl OutputBatcher {
      pub fn push(&mut self, pane_id: &str, data: &[u8], session: u64, end: u64, now: Instant) -> Vec<Batch>;
      pub fn next_due(&self) -> Option<Instant>;
      pub fn take_due(&mut self, now: Instant) -> Vec<Batch>;
      pub fn finish(&mut self, pane_id: &str) -> Option<Batch>; // rest of the output; forgets the Pane
  }
  ```
- Produces (TypeScript): `subscribePty(paneId: string, handlers: { onOutput(e: PtyOutputEvent): void; onExit(e: PtyExitEvent): void }): Promise<() => void>`, and `unseenBytes(bytes: Uint8Array, end: number, replayedEnd: number): Uint8Array`.

- [ ] **Step 1:** Failing Rust tests:
  - `first_output_is_immediate`: a push after 33 ms of quiet returns one batch and leaves `next_due()` as `None`.
  - `later_output_waits`: a push 5 ms later returns nothing; `take_due` at +33 ms returns it.
  - `joins_in_order`: `a`, `b`, `c` pushed while waiting come out as `abc` with the last `end`.
  - `size_cap_sends_early`: 70 KB pushed while waiting gives batches of at most 64 KB, nothing missing, each `end` matching its last byte.
  - `new_session_flushes_old`: a push with another `session` first returns the old session's bytes.
  - `panes_are_independent`, `finish_returns_rest_and_forgets`.
- [ ] **Step 2:** Failing TypeScript tests:
  - `unseenBytes`: `end` 10, 6 bytes, replayed to 7 gives the last 3 bytes; replayed to 10 gives none; replayed to 4 gives all 6.
  - `one listener serves every pane`: two subscriptions call `listen` once per event name, each Pane gets only its own, and the listeners are removed with the last subscription.
  - `TerminalPane`: a backlog ending inside a batch writes only the unseen part; an emoji split across two batches reaches `term.write` as unchanged bytes.
- [ ] **Step 3:** Run `cargo test -p tony-the-cat-desktop --lib pty_batch` and `pnpm test --run ptyStream TerminalPane`. Expected: fail.
- [ ] **Step 4:** Implement. The loop in `lib.rs` waits on the channel and `next_due()` together. Keep `note_output` per chunk. Check `is_pane_active` when a batch is sent, and drop it if inactive: the backlog already holds it. Before `pty-exit`, send what `finish` returns. Send both events with `emit_to("main", ..)`.
- [ ] **Step 5:** Rerun both. Expected: pass. Run `busy` from Task 1 and add the result to the README.
- [ ] **Step 6:** Commit: `perf: send terminal output in batches`

### Task 3: Keep Tony's graphics setting out of terminals

**Files:**
- Create: `apps/cockpit/src-tauri/src/graphics.rs`
- Modify: `main.rs`, `cockpit.rs:862,888`, `crates/tony-pty/src/lib.rs` (`PtySpawnConfig`, `spawn`), every `PtySpawnConfig { .. }` literal
- Test: `crates/tony-pty/tests/pty_registry.rs`, and in `graphics.rs`

**Interfaces:**
- Produces: `PtySpawnConfig.env_remove: Vec<String>`, applied before `env`; `graphics::env_to_hide() -> Vec<String>`, which is `["WEBKIT_DISABLE_DMABUF_RENDERER"]` only when Tony itself set it.

- [ ] **Step 1:** Failing tests: `env_remove_hides_variable` (a shell started with it removed prints an empty value); `env_wins_over_env_remove`; `env_to_hide` is empty when the user set the variable.
- [ ] **Step 2:** Run `cargo test -p tony-pty -p tony-the-cat-desktop env`. Expected: fail. Implement, moving the block from `main.rs` into `graphics::apply_at_startup()`, still called before any thread starts. Rerun. Expected: pass.
- [ ] **Step 3:** Commit: `fix: stop passing Tony's graphics setting to terminals`

### Task 4: Graphics card, with a safety net

**Files:**
- Modify: `apps/cockpit/src-tauri/src/graphics.rs`, `lib.rs`, `browser.rs` (`browser_show`), `apps/cockpit/src/App.tsx`, `apps/cockpit/src/components/Overlays.tsx` (Settings), `apps/cockpit/src/lib/api.ts`
- Test: in `graphics.rs`; `Overlays.test.tsx`

**Interfaces:**
- Consumes: `graphics::apply_at_startup()` from Task 3.
- Produces:
  ```rust
  pub struct Saved { pub choice: Choice /* Auto | Off */, pub starting: bool, pub failed: bool } // <app data>/graphics.json
  pub enum Mode { Untouched, On, Off }
  pub fn choose(needs_care: bool, user_set_env: bool, saved: &Saved) -> Mode; // needs_care: Wayland and NVIDIA
  ```
  Commands `graphics_ready()`, `get_graphics() -> { available: bool, on: bool, failed: bool }`, `set_graphics(on: bool)`.

- [ ] **Step 1: Stability trial, before any code.** With the release build in the hidden display and the variable set to `0` or absent, then `1` for comparison: three visits each to six browser tabs across two Panes, 50 resizes, 50 hide and show rounds, 10 minutes of output, with screenshots. Pass means no crash and no blank screenshot. Write the result in the README. A hidden display is not the real screen, so ask the user to run the trial build once on theirs before it becomes the default. **If it fails, make `choose` return `Off` for `Auto`, skip Steps 4 and 5, and report it.**
- [ ] **Step 2:** Failing tests for `choose`: not `needs_care` gives `Untouched`; user variable gives `Untouched` whatever is saved; `Auto` and clean gives `On`; `starting` left over gives `Off`; `failed` gives `Off`; `Choice::Off` gives `Off`. Also: a damaged `graphics.json` reads as the default; `apply_at_startup` turns a leftover `starting` into `failed`; `set_graphics(true)` clears `failed`.
- [ ] **Step 3:** Run `cargo test -p tony-the-cat-desktop --lib graphics`. Expected: fail. Implement, writing through a temporary file. Rerun. Expected: pass.
- [ ] **Step 4:** Set `starting` before the window opens. `App.tsx` calls `graphics_ready` 10 s after its second animation frame, which clears it. The first browser tab of a run sets it again for 10 s, because the known crashes involve several web views. A normal quit clears it.
- [ ] **Step 5:** Settings row, shown only when `available`: label "Use the graphics card", note "Changes apply the next time Tony starts." After a failure the note is "Turned off because Tony did not start properly last time." Test: hidden when unavailable, toggles, shows the failure note.
- [ ] **Step 6:** Run both suites and `busy` with graphics on and off. Commit: `perf: draw with the graphics card when it is safe`

### Task 5: Stop redrawing the whole window

**Files:**
- Create: `apps/cockpit/src/lib/telemetryStore.ts`
- Modify: `App.tsx`, `CockpitCanvas.tsx`, `PaneViews.tsx`, `TonyUsage.tsx`, `src-tauri/src/lib.rs:1141-1156`
- Test: `apps/cockpit/src/lib/telemetryStore.test.ts`, `TonyUsage.test.tsx`

**Interfaces:**
- Produces: `useTelemetry(active: boolean): TelemetrySnapshot | null` and `setTelemetry(snap: TelemetrySnapshot): void`. All users share one poll of `api.getTelemetry()` every 2 s.

- [ ] **Step 1:** Failing tests: no user means no call; two users mean one call every 2 s; the last one leaving stops it; a slow answer never overlaps the next call; `setTelemetry` updates every user.
- [ ] **Step 2:** Run `pnpm test --run telemetryStore`. Expected: fail. Implement with `useSyncExternalStore`. Use it in the usage window (`active` is `open`) and the System Pane, remove the `telemetry` props and App state, and delete the 2 s loop and the `telemetry-update` event in Rust.
- [ ] **Step 3:** Run the full Vitest suite and `tsc --noEmit`. Expected: pass. Commit: `perf: read system usage only while it is shown`

### Task 6: Browser position ignores terminal output

**Files:**
- Create: `apps/cockpit/src/lib/relevantMutation.ts`
- Modify: `BrowserPane.tsx:868-877`
- Test: `apps/cockpit/src/lib/relevantMutation.test.ts`, `BrowserPane.test.tsx`

**Interfaces:**
- Produces: `hasRelevantMutation(records: MutationRecord[]): boolean`, false when every target is inside `.xterm`.

- [ ] **Step 1:** Failing tests: records only inside `.xterm` give false; one outside among many gives true. In `BrowserPane`: changing terminal rows causes no `getBoundingClientRect` on the host; adding a `role="menu"` hides the page; a Pane `style` change, scrolling and resizing still move it.
- [ ] **Step 2:** Run them. Expected: fail. Implement; rerun. Expected: pass. Commit: `perf: web pages ignore terminal output`

### Task 7: At most three hidden tabs awake

**Files:**
- Modify: `src-tauri/src/memory/policy.rs`, `src-tauri/src/browser.rs` (`browser_hide`), `src/lib/api.ts`, `BrowserPane.tsx` (`syncVisibility`)
- Test: in `policy.rs` and `manager.rs`; `BrowserPane.test.tsx`

**Interfaces:**
- Produces: `Policy.max_hidden_tabs: usize` (3); `cheap_sleep_after` becomes 10 min; `browser_hide(pane_id, tab_id, covered: bool)` and `api.browserHide(paneId, tabId, covered)`.

- [ ] **Step 1:** Failing policy tests: three hidden tabs all stay; with four, the one hidden longest sleeps; sound, pinned and visible tabs are neither counted nor slept; a tab in its wake grace is counted but not slept; Frozen tabs count, since they still hold memory; 9 min hidden stays and 11 min sleeps in the active Workspace; no tab is slept twice in one decision.
- [ ] **Step 2:** Failing cover test: `browser_hide` with `covered` leaves the tab counted as visible, and hiding it afterwards without `covered` starts its hidden time then. In `BrowserPane`: an overlay sends `covered: true`; a tab switch or unmount sends `false`.
- [ ] **Step 3:** Run `cargo test -p tony-the-cat-desktop --lib memory` and `pnpm test --run BrowserPane`. Expected: fail. Implement; rerun. Expected: pass, with existing tests updated from 30 to 10 min where they pin the old value.
- [ ] **Step 4:** Commit: `perf: keep at most three hidden tabs awake`

### Task 8: Never drop typed text

**Files:**
- Modify: `browser.rs` (`INITIALIZATION_SCRIPT`), `memory/policy.rs` (`loss_class`), `memory/manager.rs`, `lib.rs` (`memory_tick`)
- Test: in `policy.rs`, `manager.rs`; `apps/cockpit/src/lib/holdsText.test.ts` runs the script in jsdom

**Interfaces:**
- Consumes: Task 7's policy.
- Produces: page function `window.__tonyHoldsText(): boolean`; `MemoryManager::note_unsaved(&ResourceId, bool)`, cleared by `note_shown`; `loss_class` returns `NeverAuto` for a `BrowserTab` whose `dirty` is true.

- [ ] **Step 1:** Failing tests. Script: typed text in an input, textarea, editable element or shadow root gives true; cleared or removed again gives false; untouched prefilled fields give false; keyboard focus having entered an embedded frame gives true. Policy: a tab holding text never sleeps and does not count toward the 3. Round trip: text held stays awake; after being shown, emptied and hidden, it sleeps and wakes at its saved address.
- [ ] **Step 2:** Run them. Expected: fail.
- [ ] **Step 3:** Implement. Like `probe_sleeping_shells`, ask each tab about to sleep, before `lock_native`, with `eval_with_callback` and a 1 s limit. Anything but a clear `false` counts as holding text. Only that yes or no leaves the page, never the text. "Make idle" chosen by the user keeps today's behaviour.
- [ ] **Step 4:** Rerun. Expected: pass. Commit: `feat: keep tabs with typed text awake`

### Task 9: Finish

- [ ] **Step 1:** Update the constants and the browser row in `docs/memory-guideline.md`, add the 3-tab limit to ADR 0006's consequences, and add batching, tab limit and covered-page checks to `docs/windows-test-checklist.md`.
- [ ] **Step 2:** Run at the same time: `cargo test --workspace`, `cargo clippy --workspace`, full Vitest, `tsc --noEmit`. Expected: pass, no new warnings.
- [ ] **Step 3:** Run all three scenarios, three times each, one after another. Check the goals: busy at most half the baseline, idle under 3%, `long` within 10%. Report any goal missed as missed.
- [ ] **Step 4:** Commit: `docs: record speed and memory results`. The pull request carries the before and after numbers and the spec's memory statement.
