# Memory Lifecycle — Stage 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Introduce the Resource contract and pure memory policy, fix the two Stage-1 data-safety gaps (editor drafts, terminal history), and put browser tabs under policy control (Frozen on Windows, Asleep on both OSes), replacing the fixed 90 s workspace timer.

**Architecture:** A new `memory` module in the Tauri crate holds the types and a pure `decide()` function (unit-tested with synthetic `Instant`s), plus a small `MemoryManager` registry that `browser.rs` feeds with show/hide/close notes. A 5 s ticker in `spawn_background_loops` snapshots the registry, calls `decide()`, and executes actions through `browser.rs` (`freeze_tab`, `sleep_tab`). Terminal history moves from a 128 KB in-memory backlog to a 2 MiB ring plus a capped per-Pane file in `tony-pty`. Editor drafts live in a new `drafts.rs` store with three commands.

**Tech Stack:** Rust (Tauri 2, tokio, webview2-com 0.39), React 19 + Vitest, xterm.js 6.

**Spec:** `docs/superpowers/specs/2026-12-06-memory-lifecycle-design.md`

## Global Constraints

- Branch: `feat/memory-lifecycle`. Commit after each task; message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Never-auto Resources are never acted on automatically. Pinned counts as Never-auto.
- Nothing may grow without bound: every buffer, file and map in this plan has a cap or is removed on Pane/Workspace removal.
- Drafts are never written over the user's real file.
- On-disk data lives under the same base dir as `browser-state.json`: `<config_dir>/tony-the-cat/` (see `default_browser_state_path` in `browser_store.rs`). Drafts → `drafts/`, terminal history → `terminal-history/`.
- Linux has no freeze: `freeze` is a no-op returning `Ok(false)` and the policy skips Frozen when `supports_freeze` is false.
- Freeze failures (e.g. audio playing) mean "stay Awake", never a user-facing error.
- Policy defaults (named constants on `Policy::default()`): `freeze_after = 5 s`, `cheap_sleep_after = 30 min`, `resumable_sleep_after = 60 min`, `wake_grace = 2 min`, `reference_bytes = 300 MiB`, inactive-Workspace factor `0.5`, cost factor clamp `[0.25, 2.0]`.
- Terminal caps: in-memory ring `2 MiB`; history file compacts to the last `4 MiB` when it exceeds `8 MiB`.
- Tests: `cargo test --workspace` and `pnpm --dir apps/cockpit exec vitest run` must stay green.

## Review Focus

1. **Quick back-and-forth switching** (tabs or Workspaces within seconds): must never freeze or sleep a tab hidden for < 5 s, and a frozen tab must always be thawed before it is shown. Otherwise the user sees a stale or blank page. Tests in Task 1 and Task 2.
2. **Restored terminal history starts mid-escape-sequence or in alt-screen mode** (Claude's TUI): the restored text must start at a line boundary and be followed by a terminal reset, so the new shell is not garbled. Test in Task 4.
3. **File changed on disk while a draft exists:** restore the draft but tell the user, and never overwrite the file. Test in Task 5.
4. **Same file open in two Workspaces:** drafts must not collide. Test in Task 5.
5. **History/draft directory unwritable:** PTY output and events must keep flowing, and the editor must keep working. Tests in Task 4 and Task 5.

---

### Task 1: Memory policy core (pure)

**Files:**
- Create: `apps/cockpit/src-tauri/src/memory/mod.rs` (re-exports), `apps/cockpit/src-tauri/src/memory/policy.rs`
- Modify: `apps/cockpit/src-tauri/src/lib.rs` (add `mod memory;`)
- Test: `#[cfg(test)] mod tests` in `policy.rs`

**Interfaces:**
- Produces (all `pub`, in `memory::policy`, re-exported from `memory`):
  - `#[derive(Clone, Debug, PartialEq, Eq, Hash)] struct ResourceId { workspace_id: String, pane_id: String, sub_id: Option<String> }`
  - `#[derive(Clone, Copy, Debug, PartialEq, Eq)] enum ResourceKind { BrowserTab, Agent, Shell, Editor, Files, System }`
  - `#[derive(Clone, Copy, Debug, PartialEq, Eq)] enum LifecycleState { Awake, Frozen, Asleep }`
  - `#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)] enum LossClass { Free, Cheap, Resumable, NeverAuto }`
  - `#[derive(Clone, Debug, Default)] struct Signals { visible: bool, hidden_since: Option<Instant>, last_interaction: Option<Instant>, last_output: Option<Instant>, busy: bool, dirty: bool, audio: bool, pinned: bool, workspace_active: bool, woken_at: Option<Instant>, measured_bytes: Option<u64>, supports_freeze: bool }`
  - `#[derive(Clone, Debug)] struct ResourceSnapshot { id: ResourceId, kind: ResourceKind, state: LifecycleState, signals: Signals }`
  - `#[derive(Clone, Debug, PartialEq, Eq)] enum Action { Freeze(ResourceId), Sleep(ResourceId) }`
  - `#[derive(Clone, Debug)] struct Policy { freeze_after: Duration, cheap_sleep_after: Duration, resumable_sleep_after: Duration, wake_grace: Duration, reference_bytes: u64 }` + `impl Default` with the Global Constraints values
  - `fn loss_class(kind: ResourceKind, s: &Signals) -> LossClass`
  - `fn decide(policy: &Policy, resources: &[ResourceSnapshot], now: Instant) -> Vec<Action>`

Rules `loss_class` must implement:
- `pinned` → NeverAuto (any kind).
- BrowserTab: `audio` → NeverAuto, else Cheap.
- Files, System: Free.
- Editor: `dirty` → NeverAuto, else Free.
- Agent, Shell: `busy` → NeverAuto, else Resumable.

Rules `decide` must implement, per resource:
- Skip if `visible`, if class is NeverAuto, if `state == Asleep`, or if `woken_at` is within `wake_grace`.
- `hidden_for = now - hidden_since`. If `hidden_since` is None, treat it as hidden since forever (never shown).
- Threshold scaling for Cheap/Resumable: `base × cost_factor × ws_factor`. `cost_factor = clamp(reference_bytes / measured_bytes, 0.25, 2.0)`, or 1.0 when unmeasured. `ws_factor = 0.5` when `!workspace_active`, else 1.0.
- Free: `hidden_for ≥ freeze_after` → `Sleep`.
- Cheap: if `Awake && supports_freeze && hidden_for ≥ freeze_after` → `Freeze`. Independently, if `hidden_for ≥ scaled(cheap_sleep_after)` → `Sleep` (the Sleep replaces the Freeze for that resource; emit one action per resource).
- Resumable: `idle_for = now - max(hidden_since, last_interaction, last_output)` (missing values ignored). Sleep when `idle_for ≥ scaled(resumable_sleep_after)`.
- Output order: all `Freeze` first, then `Sleep` ordered BrowserTab, Files, System, Editor, Shell, Agent.

- [ ] **Step 1: Write failing tests** in `policy.rs` (helper `snap(kind, state, signals)` and a fixed `t0 = Instant::now()`):
  - `visible_resources_are_never_touched`: hidden_since = t0−1 h but visible → `decide` returns `[]`.
  - `tab_hidden_under_freeze_after_is_untouched`: hidden 4 s, supports_freeze → `[]`.
  - `tab_hidden_past_freeze_after_freezes_when_supported`: hidden 6 s → `[Freeze(id)]`; with `supports_freeze=false` → `[]`.
  - `frozen_tab_is_not_refrozen`: state Frozen, hidden 6 s → `[]`.
  - `tab_sleeps_after_cheap_threshold`: hidden 31 min, workspace_active → `[Sleep(id)]` (not Freeze).
  - `inactive_workspace_halves_cheap_threshold`: hidden 16 min, `workspace_active=false` → `[Sleep]`; same with active → `[Freeze]`.
  - `expensive_resource_sleeps_sooner`: Resumable Agent, measured 1200 MiB (factor 0.25), idle 16 min → `[Sleep]`; measured 50 MiB, idle 16 min → `[]`.
  - `audio_pinned_dirty_busy_are_never_auto`: one case each → `[]` even after 10 h.
  - `wake_grace_blocks_resleep`: hidden 10 h but `woken_at = now − 30 s` → `[]`.
  - `resumable_idle_counts_latest_activity`: hidden 2 h but `last_output = now − 10 min` → `[]`.
  - `actions_ordered_freeze_then_cheapest_sleep`: mixed Agent sleep, Tab sleep, Tab freeze, Files sleep → order `[Freeze tab, Sleep tab, Sleep files, Sleep agent]`.
- [ ] **Step 2:** Run `cargo test -p tony-the-cat-desktop memory::`. Expected: compile failure / FAIL.
- [ ] **Step 3:** Implement the types and functions above in `policy.rs`; add `mod memory;` to `lib.rs` (allow dead_code until Task 2 uses it).
- [ ] **Step 4:** Rerun. Expected: all PASS.
- [ ] **Step 5:** Commit `feat(cockpit): memory policy core with pure decide()`.

---

### Task 2: Memory manager + browser tab sleep (both OSes), replace 90 s timer

**Files:**
- Create: `apps/cockpit/src-tauri/src/memory/manager.rs`
- Modify: `apps/cockpit/src-tauri/src/browser.rs` (notes on show/hide/close; `sleep_tab`; thaw-before-show hook), `apps/cockpit/src-tauri/src/lib.rs` (manage `MemoryManager`, ticker, remove `schedule_idle_workspace_sleep` + `IDLE_WORKSPACE_WEBVIEW_GRACE`, keep the PTY IPC skip), `apps/cockpit/src-tauri/src/cockpit.rs` (add `workspace_of_pane(&self, pane_id) -> Option<String>` and `active_workspace_id() -> Option<String>` if not present), `apps/cockpit/src/types.ts` (`onBrowserTabSlept`), `apps/cockpit/src/components/BrowserPane.tsx` (on slept event: drop tab id from `createdTabsRef`)
- Test: `manager.rs` tests; `BrowserPane.test.tsx` one test

**Interfaces:**
- Consumes: Task 1 types, `decide`, `Policy`.
- Produces:
  - `pub struct MemoryManager` (interior `Mutex<HashMap<ResourceId, Tracked>>`), managed as Tauri state.
  - `MemoryManager::new() -> Self`
  - `fn note_shown(&self, id: ResourceId, kind: ResourceKind, supports_freeze: bool, now: Instant)`: inserts if missing; sets visible, clears hidden_since. If state was Frozen or Asleep, sets `woken_at = now`. Returns the **previous** `LifecycleState` (so the caller knows to thaw).
  - `fn note_hidden(&self, id: &ResourceId, now: Instant)`: visible=false, hidden_since=now (only if currently visible or unset).
  - `fn note_state(&self, id: &ResourceId, state: LifecycleState)`
  - `fn note_audio(&self, id: &ResourceId, playing: bool)`
  - `fn forget(&self, id: &ResourceId)`; `fn forget_panes(&self, pane_ids: &[String])`
  - `fn snapshot(&self, active_workspace: Option<&str>) -> Vec<ResourceSnapshot>` (fills `workspace_active`)
  - In `browser.rs`: `pub fn sleep_tab<R: Runtime>(app: &AppHandle<R>, pane_id: &str, tab_id: &str)` closes the webview, notes `Asleep`, and emits `browser-tab-slept` `{ pane_id, tab_id }` to `main`. `pub fn tab_resource_id(workspace_id: &str, pane_id: &str, tab_id: &str) -> ResourceId` with `sub_id = Some(tab_id)`.
  - Event `browser-tab-slept` payload `BrowserTabSleptPayload { pane_id: String, tab_id: String }`; TS `api.onBrowserTabSlept(cb) => Promise<UnlistenFn>`.

Notes:
- `browser_show`, `browser_hide`, `hide_pane_siblings`, `browser_close_tab` and `close_for_panes` call the manager. The workspace id comes from `CockpitManager::workspace_of_pane`. If it's unknown, skip noting.
- A slept tab's webview is gone. The existing `browser_show` already recreates it from the URL the UI passes, so waking needs no extra code. `browser_navigate` on a missing webview keeps returning its error. The UI only navigates visible tabs, and visible tabs are never slept.
- The ticker runs every 5 s inside `spawn_background_loops`: snapshot, `decide(&Policy::default(), …)`, then execute. `Sleep` on a BrowserTab → `sleep_tab`. `Freeze` → `browser::freeze_tab` (Task 3; in this task a stub that returns `Ok(false)` and does nothing). Other kinds are not registered in Stage 1.
- Action dispatch lives in one `pub fn execute<R: Runtime>(app: &AppHandle<R>, snapshot: &ResourceSnapshot, action: &Action)` in `memory/manager.rs` that matches on `ResourceKind`. This is the contract seam the spec describes; Stage 2 adds Agent/Shell arms, and Stage 1 handles only BrowserTab (other kinds: no-op).
- Run actions under the existing `SHOW_LOCK`, and re-check that the tab is still hidden before acting (the user may have shown it meanwhile).

- [ ] **Step 1: Write failing tests** in `manager.rs`:
  - `shown_then_hidden_produces_hidden_snapshot`: after `note_shown` then `note_hidden(t)`, snapshot has `visible=false, hidden_since=Some(t)`.
  - `note_shown_reports_previous_state_and_sets_woken_at`: after `note_state(Frozen)`, `note_shown` returns `Frozen` and the snapshot has `woken_at=Some(now)`.
  - `snapshot_marks_workspace_active`: two tabs in ws "a" and "b", `snapshot(Some("a"))` → only "a" has `workspace_active=true`.
  - `forget_panes_removes_all_tabs_of_pane`.
  - `hide_twice_keeps_first_hidden_since`.
- [ ] **Step 2: Write failing UI test** in `BrowserPane.test.tsx`: `tab slept event forgets the created tab so the next show recreates it`. Emit the mocked `browser-tab-slept` for a background tab. Switch to that tab. Assert `browserShow` is called for it with the tab's saved URL.
- [ ] **Step 3:** Run both suites; expected FAIL.
- [ ] **Step 4:** Implement the manager, wire `browser.rs`, add the ticker, remove `schedule_idle_workspace_sleep`/`IDLE_WORKSPACE_WEBVIEW_GRACE` and its call in `switch_workspace`, call `forget_panes` from `close_pane`/`remove_workspace`, and add the TS event + handler.
- [ ] **Step 5:** Run `cargo test --workspace` and `vitest run`. Expected: PASS.
- [ ] **Step 6:** Commit `feat(cockpit): memory manager puts hidden browser tabs to sleep`.

---

### Task 3: Freeze / thaw browser tabs on Windows

**Files:**
- Modify: `apps/cockpit/src-tauri/src/browser.rs` (`win_hooks::freeze`, `win_hooks::thaw`, public `freeze_tab`, thaw in `browser_show`)

**Interfaces:**
- Consumes: `MemoryManager::note_state`, `note_audio`, and `note_shown`'s returned previous state (Task 2).
- Produces:
  - `pub fn freeze_tab<R: Runtime>(app: &AppHandle<R>, pane_id: &str, tab_id: &str) -> Result<bool, String>`: `Ok(true)` means frozen. On non-Windows it returns `Ok(false)`.
  - `win_hooks::freeze(controller: &ICoreWebView2Controller) -> FreezeOutcome` with `enum FreezeOutcome { Frozen, PlayingAudio, Unsupported, Failed }`.
  - `win_hooks::thaw(controller: &ICoreWebView2Controller)`.

Approach:
- Freeze, via `webview.with_webview` (runs on the UI thread):
  - Cast the core to `ICoreWebView2_8`. If `IsDocumentPlayingAudio` is true → `PlayingAudio`; the caller calls `note_audio(true)` and leaves the tab Awake.
  - Cast to `ICoreWebView2_19` → `SetMemoryUsageTargetLevel(COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW)`.
  - Cast to `ICoreWebView2_3` → `TrySuspend` with a `TrySuspendCompletedHandler`. Success → `note_state(Frozen)`.
  - A cast that fails → `Unsupported` (state unchanged).
- Thaw: `ICoreWebView2_3::Resume()` and memory target `NORMAL`. Call it in `browser_show` when `note_shown` returned `Frozen`, **before** `show()`.
- Wire `Action::Freeze` in the ticker (Task 2 stub) to `freeze_tab`.
- `TrySuspend` requires the controller to be invisible. Tauri's `hide()` sets `IsVisible=false`, and the ticker re-checks that the tab is hidden.

- [ ] **Step 1: Write failing test** (cross-platform logic only): in `manager.rs`, `audio_tab_is_never_frozen`. After `note_audio(true)`, `decide` on the snapshot returns `[]` at hidden 10 min.
- [ ] **Step 2:** Run; expected FAIL if `note_audio` doesn't feed `Signals.audio` yet, otherwise PASS. Fix the snapshot mapping if needed.
- [ ] **Step 3:** Implement the Windows freeze/thaw behind `#[cfg(windows)]`, plus a non-Windows `freeze_tab` that returns `Ok(false)`.
- [ ] **Step 4:** Run `cargo build -p tony-the-cat-desktop` and `cargo test --workspace` on Windows. Expected: build OK, tests PASS. Also run `cargo check --target x86_64-unknown-linux-gnu -p tony-the-cat-desktop` if that target is installed; otherwise note it as skipped.
- [ ] **Step 5:** Commit `feat(cockpit): freeze hidden browser tabs on Windows (TrySuspend + low memory target)`.

---

### Task 4: Terminal history: 2 MiB ring + on-disk file, restored on fresh start

**Files:**
- Modify: `crates/tony-pty/src/lib.rs`, `apps/cockpit/src-tauri/src/lib.rs` (`ensure_pty_started`, `close_pane`, `remove_workspace`, registry construction), `apps/cockpit/src/types.ts` (`EnsurePtyResult.restored_b64`), `apps/cockpit/src/components/TerminalPane.tsx`
- Test: `tony-pty` unit tests; `TerminalPane.test.tsx`

**Interfaces:**
- Produces (in `tony-pty`):
  - `const MAX_BACKLOG_BYTES: usize = 2 * 1024 * 1024;`, `const HISTORY_COMPACT_AT: u64 = 8 * 1024 * 1024;`, `const HISTORY_KEEP: u64 = 4 * 1024 * 1024;`
  - `PtyRegistry::with_history_dir(event_tx, dir: PathBuf) -> Self`. `new()` keeps working with no history.
  - `pub fn saved_history(&self, pane_id: &str) -> Vec<u8>`: up to `MAX_BACKLOG_BYTES` from the end of the file. The result starts after the first `\n` within the read window, unless the window holds the whole file.
  - `pub fn forget_history(&self, pane_id: &str)`: deletes the file.
  - `pub fn history_file_name(pane_id: &str) -> String`: sanitised (`[A-Za-z0-9_-]`, other chars → `_`) + `.log`.
  - `close()` **keeps** the file; only `forget_history` deletes it.
- Produces (Tauri): `EnsurePtyResult { started: bool, backlog_b64: String, restored_b64: String }`. On a fresh spawn, `restored_b64` = `saved_history(pane)` read **before** `spawn`.
- Produces (TS): `TerminalPane` writes restored history, then `RESTORE_DIVIDER`, then any output that was queued during startup.

Behaviour:
- The reader thread appends each chunk to the history file through a `BufWriter`, flushed at least once per second or every 64 KiB. Once the file exceeds `HISTORY_COMPACT_AT`, rewrite it to keep the last `HISTORY_KEEP`. Write errors are swallowed after one `eprintln!`; history is disabled for that pane, and the backlog and events continue.
- After the restored bytes, the UI writes the reset `\x1b[?1049l\x1b[0m\x1b[?25h`, then the divider `\r\n\x1b[2m── restored session ──\x1b[0m\r\n`.
- While `ensurePtyStarted` is pending, `TerminalPane` queues output events and flushes them after writing `restored`/`backlog`.
- `close_pane` and `remove_workspace` call `state.pty.forget_history(pid)`. The registry is built with `with_history_dir(<base>/terminal-history)`.

- [ ] **Step 1: Write failing Rust tests** (temp dir):
  - `history_persists_after_close`: spawn a short echo command (`cmd /C echo hello` on Windows, `sh -c 'echo hello'` elsewhere). Wait for exit, `close`. `saved_history` contains `hello`.
  - `forget_history_deletes_file`.
  - `saved_history_starts_at_line_boundary_when_truncated`: write 3 MiB of numbered lines directly to the history file. The result is ≤ 2 MiB and starts with a complete line.
  - `compaction_keeps_tail`: unit test on a helper `compact_history(path, compact_at, keep)` using small limits.
  - `unwritable_history_dir_does_not_break_output`: history dir path is an existing *file*. Spawn echo; an `Output` event still arrives.
  - `backlog_cap_is_2_mib`: `append_capped_backlog` with the new constant keeps the last 2 MiB.
- [ ] **Step 2: Write failing UI test** in `TerminalPane.test.tsx`: `writes restored history, reset and divider before live output`. Mock `ensurePtyStarted` to resolve `{started:true, backlog_b64:"", restored_b64: b64("old\r\n")}`, after a queued live event `"new"`. Assert the write order: `old`, then a string containing `restored session`, then `new`.
- [ ] **Step 3:** Run; expected FAIL.
- [ ] **Step 4:** Implement.
- [ ] **Step 5:** Run both suites; expected PASS.
- [ ] **Step 6:** Commit `feat(pty): persistent capped terminal history restored on fresh start`.

---

### Task 5: Editor drafts

**Files:**
- Create: `apps/cockpit/src-tauri/src/drafts.rs`
- Modify: `apps/cockpit/src-tauri/src/lib.rs` (manage `DraftStore`, register commands, clear on `remove_workspace`), `apps/cockpit/src/types.ts`, `apps/cockpit/src/components/PaneViews.tsx` (`TextEditorView` gets `workspaceId`), `apps/cockpit/src/components/CockpitCanvas.tsx` (pass `workspaceId`), `apps/cockpit/src/App.tsx` (discard-on-close clears the draft)
- Test: `drafts.rs` tests; `PaneViews.test.tsx`

**Interfaces:**
- Produces (Rust):
  - `pub struct DraftStore { dir: PathBuf }`, `DraftStore::new(dir: PathBuf) -> Self`
  - `fn fnv1a64(bytes: &[u8]) -> u64` (stable hash; private)
  - `pub fn draft_file_name(workspace_id: &str, file_path: &str) -> String` = `"{sanitized ws}__{fnv1a64(file_path):016x}.json"`
  - `pub fn save(&self, workspace_id: &str, file_path: &str, content: &str) -> io::Result<()>`. The first save records `base_hash = fnv1a64(current disk bytes)` (0 if the file is missing); later saves keep the existing `base_hash`.
  - `pub fn load(&self, workspace_id: &str, file_path: &str) -> io::Result<Option<LoadedDraft>>`, with `#[derive(Serialize)] struct LoadedDraft { content: String, file_changed: bool }` (`file_changed = base_hash != fnv1a64(current disk bytes)`)
  - `pub fn clear(&self, workspace_id: &str, file_path: &str) -> io::Result<()>`, `pub fn clear_workspace(&self, workspace_id: &str) -> io::Result<()>`
  - Commands: `draft_save(workspace_id, file_path, content)`, `draft_load(workspace_id, file_path) -> Option<LoadedDraft>`, `draft_clear(workspace_id, file_path)`
- Produces (TS): `api.draftSave`, `api.draftLoad`, `api.draftClear`. `TextEditorView({ workspaceId, filePath, onDirtyChange })`.

UI behaviour:
- After `readTextFile`, call `draftLoad`. If a draft exists and differs from the file, set `content` to the draft and keep `savedContent` as the file, so the editor shows "Unsaved". Set status to `Restored unsaved changes`, or `Restored unsaved changes — file changed on disk since` when `file_changed`. If the draft equals the file, clear it.
- While dirty, debounce `draftSave` by 500 ms, and also flush on unmount (fire-and-forget). When content becomes equal to `savedContent` (including after a successful save), call `draftClear`.
- Draft errors are shown nowhere and never block editing (`.catch(() => {})`).

- [ ] **Step 1: Write failing Rust tests:**
  - `save_then_load_roundtrip`
  - `draft_never_touches_real_file`: real file bytes are unchanged after `save`.
  - `file_changed_detected`: save, then modify the real file → `load().file_changed == true`.
  - `base_hash_kept_across_saves`: save, modify the file, save again → still `file_changed == true`.
  - `same_file_two_workspaces_do_not_collide`
  - `clear_workspace_removes_only_that_workspace`
  - `unwritable_dir_returns_err_not_panic`
- [ ] **Step 2: Write failing UI tests** in `PaneViews.test.tsx`:
  - `restores draft as unsaved`: `readTextFile`→"a", `draftLoad`→{content:"b", file_changed:false}. The textarea shows "b", "Unsaved" is visible, and "Restored unsaved changes" is shown.
  - `shows file-changed warning`: same with `file_changed:true` → status contains "file changed on disk".
  - `flushes draft on unmount while dirty`: type, unmount before 500 ms → `draftSave` called with the typed content.
  - `save clears draft`.
- [ ] **Step 3:** Run; expected FAIL.
- [ ] **Step 4:** Implement (including the `CockpitCanvas` prop pass-through and `App.tsx` discard → `draftClear`).
- [ ] **Step 5:** Run both suites; expected PASS.
- [ ] **Step 6:** Commit `fix(cockpit): keep unsaved editor text as drafts across Workspace switches`.

---

### Task 6: Memory guideline, ADR, glossary

**Files:**
- Create: `docs/memory-guideline.md`, `docs/adr/0006-memory-lifecycle.md`
- Modify: `GLOSSARY.md` (add **Resource**, **Awake / Frozen / Asleep**, **Loss class**), `docs/adr/0005-native-browser-webviews.md` (last bullet → "superseded by ADR 0006"), `AGENTS.md` (one "Memory" section linking the guideline with the 6-point checklist)

Content: copy the six required points from the spec's "The memory guideline" section, the loss-class table, the per-kind table, and the Stage-1 constants (pointing to `memory/policy.rs` as the source of truth). The ADR records the decision (central policy, frugal by default, no pressure trigger), its context (measurements), and its consequences.

- [ ] **Step 1:** Write the docs.
- [ ] **Step 2:** Check every constant named in the docs against `Policy::default()` and `tony-pty` (grep).
- [ ] **Step 3:** Commit `docs: memory guideline and ADR 0006`.
