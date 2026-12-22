# Data Safety and Freezes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stop the editor and startup from losing work, stop pastes and Docker from freezing the window, and stop releases that fail tests.

**Architecture:** PTY input becomes cancellable (non-blocking master fd plus `poll` on Unix) and slow Tauri commands leave the main thread. File reading and saving move from `lib.rs` into one module, `text_files.rs`, which owns line endings, permissions, symlinks and change detection. A Pane gets one optional persisted `target`.

**Tech Stack:** Rust 2024, Tauri 2, portable-pty, libc (Unix), React, Vitest, GitHub Actions.

**Spec:** `docs/research/2026-12-22-bug-audit.md`, items 1-7, 9 and 16. Items 10-14 are a later plan; 8 is the shortcuts plan; 15 is the copy/paste design.

## Global Constraints

- Linux and Windows both stay supported; Windows-only code can only be compiled and tested in CI or by the user.
- Existing `workspaces.toml` and draft files must still load.
- Test first: see each new test fail before writing the fix.
- Use glossary terms (**Cockpit**, **Workspace**, **Pane**) in user-facing copy and docs.
- Commits end with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`. No push without the user's go-ahead.
- Commands: `cargo test -p <crate>` from the repo root; `./node_modules/.bin/vitest run <file>` from `apps/cockpit`.

## Review Focus

- A read-only file: saving must fail with a message, not replace it (Task 4).
- A file with mixed line endings: the user is told before the endings are unified (Tasks 4, 5).
- A file deleted while open: saving asks first, then can recreate it (Tasks 4, 5).
- Closing a Pane in the middle of a stuck paste: the Pane closes and nothing is left waiting (Task 2).
- Settings file damaged twice: the second recovery must not overwrite the first backup (Task 6).

---

### Task 1: Green tests, and releases that require them

**Files:**
- Modify: `apps/cockpit/src-tauri/tests/cockpit_state.rs`
- Modify: `apps/cockpit/src-tauri/src/cockpit.rs` (test `terminal_path_contains_resolver_discovery_directories`)
- Modify: `.github/workflows/ci.yml`, `.github/workflows/release.yml`

- [ ] **Step 1:** Run `cargo test -p tony-the-cat-desktop --no-fail-fast`. Expected: 9 failures (8 in `cockpit_state.rs`, 1 in `cockpit.rs`).
- [ ] **Step 2:** In `cockpit_state.rs`, call `mgr.set_active_workspace(Some("ws-1")).unwrap()` after each first load that expects an open Workspace. The app deliberately starts with none. Add a test that pins this:

```rust
#[test]
fn starts_with_no_active_workspace() {
    let dir = tempdir().unwrap();
    let mgr = CockpitManager::load(WorkspaceConfigStore::new(dir.path().join("w.toml"))).unwrap();
    assert_eq!(mgr.workspaces().len(), 1);
    assert_eq!(mgr.active_workspace_id(), None);
}
```

- [ ] **Step 3:** In the PATH test, use a `tempdir()` path instead of `C:\Users\Jane\.opencode\bin`; `:` separates PATH entries on Linux.
- [ ] **Step 4:** Rerun Step 1. Expected: all pass.
- [ ] **Step 5:** In `ci.yml`, add `workflow_call:` under `on:` and `"fix/**"` to the push branches. In `release.yml`, add job `test` with `uses: ./.github/workflows/ci.yml`, and `needs: test` on job `windows`.
- [ ] **Step 6:** Commit: `test: fix stale startup tests and require CI for releases`

### Task 2: Pastes never hang

**Files:**
- Modify: `crates/tony-pty/src/lib.rs`, `crates/tony-pty/Cargo.toml` (`[target.'cfg(unix)'.dependencies] libc = "0.2"`)
- Modify: `apps/cockpit/src-tauri/src/lib.rs` (`pty_write`)
- Test: `crates/tony-pty/tests/pty_registry.rs`

**Interfaces:**
- Produces: `PtyRegistry::write(&self, pane_id: &str, data: &[u8]) -> anyhow::Result<()>` keeps its signature. It may wait while the program is busy, and returns an error once the Pane closes or the program exits.

Measured on Linux: a blocking write to a PTY whose program stops reading never returns, even after that program exits. A non-blocking master plus `poll` delivered 200,000 bytes intact to a slow reader, and ended at once on `POLLHUP`.

- [ ] **Step 1:** Write failing `#[cfg(unix)]` tests. Each runs `write` on a thread and checks `is_finished()` against a deadline, so a failure cannot hang the suite. The busy program is `/bin/sh -c "stty raw -echo; sleep 30"`.
  - `blocked_write_ends_when_pane_closes`: write 200,000 bytes, wait 500 ms, assert not finished, `close("p")`, assert finished with `Err` within 2 s.
  - `blocked_write_ends_when_program_exits`: the same with `sleep 1` and no `close`; finished with `Err` within 4 s.
  - `large_write_reaches_slow_reader_intact`: program `stty raw -echo; echo go; sleep 1; head -c 200000 | wc -c`; after `go`, write 200,000 bytes; output contains `200000`.
  - `blocked_write_does_not_block_other_panes`: with one Pane blocked, a write to a second Pane running `cat` finishes within 500 ms.
- [ ] **Step 2:** Run `cargo test -p tony-pty --test pty_registry`. Expected: the first two fail.
- [ ] **Step 3:** Implement:
  - Replace `ActivePty.writer` with `input: Arc<PtyInput>`, where `PtyInput { writer: Mutex<Box<dyn Write + Send>>, closed: AtomicBool, #[cfg(unix)] poll_fd: OwnedFd }`. `poll_fd` is a duplicate, so it stays valid after the master is dropped.
  - Unix: set `O_NONBLOCK` on the master before cloning the reader. The reader has its own duplicated fd, and on `WouldBlock` waits in `poll(POLLIN, -1)`.
  - Unix write loop: handle partial writes; on `WouldBlock`, `poll(POLLOUT, 100 ms)`; stop with `BrokenPipe` on `POLLHUP`, `POLLERR` or `closed`; retry on `Interrupted`.
  - `close` sets `closed` before killing the child and never takes the writer lock.
  - Windows keeps the blocking write.
- [ ] **Step 4:** Make `pty_write` an `async fn` that runs the write in `tauri::async_runtime::spawn_blocking`, as `clipboard_read_text` does. `TerminalPane` already sends one 4 KB chunk at a time, so order is kept.
- [ ] **Step 5:** Run `cargo test -p tony-pty` and `cargo test -p tony-the-cat-desktop`. Expected: pass.
- [ ] **Step 6:** Commit: `fix(pty): make terminal input cancellable and keep it off the main thread`

### Task 3: Slow commands leave the main thread

**Files:**
- Modify: `crates/tony-core/src/kitty_cli.rs` (`SystemProcessRunner`)
- Modify: `apps/cockpit/src-tauri/src/lib.rs`
- Test: `crates/tony-core/tests/process_runner.rs` (create)

**Interfaces:**
- Produces: `pub const PROCESS_TIMEOUT: Duration = Duration::from_secs(30)` and `pub fn run_with_timeout(program: &str, args: &[String], timeout: Duration) -> std::io::Result<CommandOutput>`; `SystemProcessRunner::run` uses both. 30 s because `docker stop` itself waits 10 s by default.

- [ ] **Step 1:** Write failing `#[cfg(unix)]` tests using `sh -c`:
  - `sleep 5` with a 200 ms timeout returns `ErrorKind::TimedOut` in under 2 s.
  - `sleep 5 & wait` does the same, although a grandchild keeps the output pipe open.
  - `head -c 300000 /dev/zero; echo err >&2; exit 3` returns 300,000 stdout bytes, stderr `err\n` and code 3.
- [ ] **Step 2:** Run `cargo test -p tony-core --test process_runner`. Expected: compile error, function missing.
- [ ] **Step 3:** Implement: read both pipes on threads, poll `try_wait`, kill and reap at the deadline, and never join a reader thread without a limit.
- [ ] **Step 4:** Make `get_telemetry`, `start_container` and `stop_container` async with `spawn_blocking`. Mark `list_dir_entries`, `read_text_file`, `write_text_file` and the three `drafts::*` commands `#[tauri::command(async)]`.
- [ ] **Step 5:** Run both crates' tests. Expected: pass. Commit: `fix: time out stuck helpers and stop blocking the window`

### Task 4: Safe file reading and saving

**Files:**
- Create: `apps/cockpit/src-tauri/src/text_files.rs` (takes over `read_text_file` and `write_text_file` from `lib.rs`; tests inside)
- Modify: `apps/cockpit/src-tauri/src/lib.rs`, `src/drafts.rs` (`fnv1a64` becomes `pub(crate)`), `apps/cockpit/src/types.ts`

**Interfaces:**
- Produces, Rust:
  - `enum LineEnding { Lf, Crlf }`, serialized as `"lf"` / `"crlf"`
  - `struct TextFile { content: String, version: String, line_ending: LineEnding, mixed_endings: bool }`; `content` always uses `\n`; `version` is the 16-digit hex `fnv1a64` of the raw bytes
  - `#[serde(tag = "status")] enum SaveOutcome { Saved { version: String }, Conflict }`, tags `"saved"` / `"conflict"`
  - `read_text(path: &Path) -> Result<TextFile, String>`
  - `save_text(path: &Path, content: &str, line_ending: LineEnding, expected_version: Option<&str>) -> Result<SaveOutcome, String>`; `None` means overwrite whatever is there
- Produces, TypeScript: matching `TextFile` and `SaveOutcome`; `api.readTextFile(path): Promise<TextFile>`; `api.writeTextFile(path, content, lineEnding, expectedVersion: string | null): Promise<SaveOutcome>`

- [ ] **Step 1:** Write failing tests:
  - `crlf_round_trips`: bytes `a\r\nb\r\n` read as `a\nb\n`, `Crlf`, not mixed; saving `a\nb\nc` writes `a\r\nb\r\nc`.
  - `mixed_endings_are_reported`: `a\r\nb\r\nc\n` gives `Crlf` (the majority; a tie is `Lf`) and `mixed_endings == true`.
  - `save_keeps_mode` (Unix): 0755 stays 0755.
  - `save_through_symlink_keeps_link` (Unix): the link is still a link and its target has the new text.
  - `read_only_file_is_refused`: `Err("file is read-only")`, contents unchanged.
  - `changed_or_deleted_file_conflicts`: with an old `expected_version`, both cases return `Conflict` and write nothing; with `None`, both save.
  - `binary_and_oversized_files_are_refused`: the messages in use today.
- [ ] **Step 2:** Run `cargo test -p tony-the-cat-desktop --lib text_files`. Expected: fail.
- [ ] **Step 3:** Implement. Resolve symlinks first, check read-only and version, write a temp file beside the real target, copy its permissions, sync, rename, and remove the temp file on any error.
- [ ] **Step 4:** Rerun. Expected: pass. Tasks 4 and 5 go in one commit, because the UI does not compile between them.

### Task 5: Editor refuses unsafe saves

**Files:**
- Modify: `apps/cockpit/src/components/PaneViews.tsx` (`TextEditorView`)
- Test: `apps/cockpit/src/components/PaneViews.test.tsx`

**Interfaces:**
- Consumes: Task 4's TypeScript API.

- [ ] **Step 1:** Write failing tests:
  - After `readTextFile` rejects, Ctrl+S makes no `writeTextFile` call and the text area is read-only.
  - The same while loading is still pending.
  - Saving passes the loaded `line_ending` and `version`; a second save passes the version returned by the first.
  - On `conflict`: an alert reads "This file changed on disk since you opened it." with buttons `Reload` and `Overwrite`; the text stays unsaved and its draft is kept.
  - `Overwrite` saves with `expectedVersion: null`. `Reload` reads the file again, replaces the text and clears the draft.
  - A file with `mixed_endings` shows "Mixed line endings. Saving will use CRLF throughout." (or LF).
  - Typing while a save is running leaves the newer text marked unsaved.
- [ ] **Step 2:** Run `./node_modules/.bin/vitest run src/components/PaneViews.test.tsx`. Expected: the new tests fail.
- [ ] **Step 3:** Implement in `TextEditorView`: `save(force = false)` returns early unless `loaded`. A restored draft whose file changed starts in the conflict state, so its first save also asks.
- [ ] **Step 4:** Run the whole Vitest suite, `./node_modules/.bin/tsc --noEmit` and the desktop crate's tests. Expected: pass.
- [ ] **Step 5:** Commit Tasks 4 and 5: `fix(editor): never overwrite unloaded or changed files, keep endings and permissions`

### Task 6: Damaged settings no longer delete drafts

**Files:**
- Create: `apps/cockpit/src-tauri/src/startup.rs` (tests inside)
- Modify: `apps/cockpit/src-tauri/src/lib.rs` (`run`), `apps/cockpit/src/types.ts`, `apps/cockpit/src/App.tsx`

**Interfaces:**
- Produces: `startup::load_or_recover(config_path: &Path, set_aside: &[PathBuf], now_ms: u64) -> anyhow::Result<(CockpitManager, Option<String>)>`; command `take_startup_notice() -> Option<String>`, which returns the notice once; `api.takeStartupNotice()`.

- [ ] **Step 1:** Write failing tests with an invalid `workspaces.toml` and a draft file present:
  - The config moves to `workspaces.toml.corrupt-<now_ms>` and `drafts` to `drafts.recovered-<now_ms>`, with the draft inside.
  - A second recovery with another `now_ms` keeps the first backup.
  - A valid config moves nothing and gives no notice.
- [ ] **Step 2:** Run `cargo test -p tony-the-cat-desktop --lib startup`. Expected: fail.
- [ ] **Step 3:** Implement and call it from `run` with the drafts and terminal-history folders, before the cleanup sweeps. Moving the folders matters: merely skipping one sweep would only delay deletion to the next start.
- [ ] **Step 4:** Notice text: "Tony could not read its settings and started fresh. Your old settings and unsaved drafts were kept in <config folder>." Show it in the existing error banner after bootstrap; add an `App.test.tsx` test for that.
- [ ] **Step 5:** Run both suites. Expected: pass. Commit: `fix: keep drafts when settings cannot be read`

### Task 7: Panes remember what they had open

**Files:**
- Modify: `crates/tony-core/src/domain.rs`, `crates/tony-daemon/src/persistence.rs`, `apps/cockpit/src-tauri/src/cockpit.rs`, and every `Pane { .. }` literal the compiler reports
- Test: `apps/cockpit/src-tauri/tests/cockpit_state.rs`, `crates/tony-daemon/tests/persistence_and_folders.rs`

**Interfaces:**
- Produces: `Pane.target: Option<String>` and the same field on `PersistedPane`, both `#[serde(default, skip_serializing_if = "Option::is_none")]`. It holds the editor's file path, the terminal's shell id or the web Pane's address. `PaneKind::to_target(&self) -> Option<String>`; `PaneKind::from_core(role: &PaneRole, target: Option<&str>) -> PaneKind` replaces `from_core_role`.

- [ ] **Step 1:** Write failing tests:
  - `restart_keeps_editor_file_shell_and_url`: open an editor on `/x/notes.md`, a terminal with shell `fish` and a web Pane on `http://localhost:9999`; reload; every title and kind is equal.
  - `config_without_target_still_loads`: a TOML with no `target` gives today's defaults.
  - `update_pane_url` followed by a reload keeps the new address.
- [ ] **Step 2:** Run both test files. Expected: fail. Implement, then rerun. Expected: pass.
- [ ] **Step 3:** Commit: `fix: restore editor files, shells and web addresses after restart`

### Task 8: Finish

- [ ] **Step 1:** Mark the fixed items in the audit with their commits. In `docs/windows-test-checklist.md`, add: paste 1 MB into a program that is not reading, then close its Pane; the window keeps responding throughout.
- [ ] **Step 2:** Run at the same time: `cargo test --workspace`, `cargo clippy --workspace`, the full Vitest suite, and `tsc --noEmit`. Expected: all pass, with no new clippy warnings.
- [ ] **Step 3:** Commit: `docs: record audit fixes`

**Memory statement for the PR:** no new Resource; loss classes, sleep and wake are unchanged. Each PTY adds two duplicated file descriptors on Unix, released with its Pane. A stuck paste holds one worker thread until its Pane closes. Recovered folders are kept until the user deletes them.
