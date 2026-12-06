# Memory Lifecycle — Stage 2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Claude agent Panes resumable through a Tony-assigned session id. This also fixes chats lost on Cockpit restart. Then put idle agent and shell Panes of background Workspaces to sleep under the Stage-1 policy, with wake happening automatically when the Pane mounts again.

**Architecture:**
- Each Claude agent Pane gets a persisted `agent_session_id` (UUID v4). The first launch is `claude --session-id <id>`; later launches use `claude --resume <id>` once a transcript exists.
- PTY Panes register with the existing `MemoryManager` as `Agent`/`Shell` resources:
  - visibility comes from Workspace activity;
  - `last_output` comes from the PTY output loop;
  - `last_interaction` comes from `pty_write`.
- The ticker's `execute()` gains Agent/Shell arms that close the PTY. History is kept on disk by Stage 1. Waking needs no new code: `TerminalPane` mounts → `ensure_pty_started` spawns (resuming Claude) and restores history.

**Tech Stack:** Rust (Tauri 2, uuid v4), React 19 + Vitest.

**Spec:** `docs/superpowers/specs/2026-12-06-memory-lifecycle-design.md` (Per-kind behaviour: Agent, Shell; Staged delivery 2)

## Global Constraints

- Branch `feat/memory-lifecycle`. Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Codex and Gemini agents are **Never-auto** (their resume is unverified on this machine). The same applies to a Claude Pane without a session id.
- A visible Pane (its Workspace is active) is never slept.
- A shell with a running child program (`PtyRegistry::has_active_child`) is never slept. This is checked right before sleeping, not every tick, because the check scans processes.
- A Pane with output in the last `BUSY_WINDOW = 2 min` is busy (Never-auto).
- Sleeping keeps the terminal history file (`PtyRegistry::close` already keeps it). Only Pane/Workspace removal calls `forget_history`.
- When resuming a Claude session, do **not** replay saved terminal history (`restored_b64` empty): Claude redraws the conversation itself. Shells and non-resumed agents still replay it.
- Tests stay green: `cargo test --workspace`, `pnpm --dir apps/cockpit exec vitest run`, `pnpm --dir apps/cockpit exec tsc --noEmit`.

## Review Focus

1. **The Pane was created before this version (no session id).** It gets one on its next spawn, is persisted, and launches with `--session-id`. Test in Task 1.
2. **Session id exists but Claude never wrote a transcript** (user opened the Pane, typed nothing). `--resume` would fail with "No conversation found", so launch with `--session-id <id>` again. Test in Task 1.
3. **User switches back to a Workspace exactly while its agent is being slept.** The executor re-checks that the Pane's Workspace is still inactive immediately before closing. Test in Task 2.
4. **A dev server running in a background shell** must never be slept, however long it stays quiet. Test in Task 2.
5. **Windows `.cmd` shim launch** (`cmd.exe /C <path>`): the extra args must be appended after the path, unquoted (a UUID is `[0-9a-f-]`). Test in Task 1.

---

### Task 1: Persisted Claude session ids, resume on launch

**Files:**
- Modify: `crates/tony-core/src/domain.rs` (`Pane` gets `#[serde(default, skip_serializing_if = "Option::is_none")] pub agent_session_id: Option<String>`), `apps/cockpit/src-tauri/src/cockpit.rs` (`DesktopPane.agent_session_id`, same serde attrs; load/persist mapping; `ensure_agent_session_id`; spawn args), `apps/cockpit/src-tauri/src/lib.rs` (`ensure_pty_started`), `apps/cockpit/src-tauri/Cargo.toml` (`uuid = { version = "1", features = ["v4"] }`), `apps/cockpit/src/types.ts` (`agent_session_id?: string | null` on `DesktopPane`)
- Test: `cockpit.rs` tests

**Interfaces:**
- Produces:
  - `CockpitManager::ensure_agent_session_id(&mut self, pane_id: &str) -> Option<String>`. For a Claude agent Pane, it returns the existing id or assigns a new UUID v4 and persists it. For any other Pane, or for Gemini/Codex, it returns `None`.
  - `pub fn claude_session_args(session_id: &str, transcript_exists: bool) -> Vec<String>`. Returns `["--resume", id]` when a transcript exists, else `["--session-id", id]`.
  - `pub fn claude_transcript_exists(session_id: &str) -> bool`. The base dir is `CLAUDE_CONFIG_DIR` (if set and non-empty), else `<home>/.claude`. Returns true if any `<base>/projects/*/<session_id>.jsonl` exists. Use `dirs::home_dir`.
  - `agent_spawn_command(bin, default_shell, display_name, platform, extra_args: &[String]) -> (String, Vec<String>)`. Extra args are appended:
    - Unix bin → `args = extra_args`.
    - Windows `.exe` → `args = extra_args`.
    - Windows `.cmd`/`.bat` → `["/C", path, ...extra_args]`.
    - Not-found notice paths ignore extra args.
  - `build_spawn_config` passes `claude_session_args(...)` for Claude Panes that have an id. It also gets a `bool` telling the caller "resuming". Use the existing return plus a new `pub fn is_resuming_agent(&self, pane_id: &str) -> bool` (Claude with id and existing transcript). `ensure_pty_started` uses it to skip `restored_b64`.

- [ ] **Step 1: Write failing tests** in `cockpit.rs`:
  - `claude_args_use_session_id_without_transcript`: `claude_session_args("abc", false) == ["--session-id","abc"]`.
  - `claude_args_resume_with_transcript`: `claude_session_args("abc", true) == ["--resume","abc"]`.
  - `transcript_lookup_scans_project_dirs`: set `CLAUDE_CONFIG_DIR` to a temp dir and create `projects/x/<id>.jsonl` → true; another id → false. Serialize env-var tests with a static mutex.
  - `windows_cmd_shim_appends_args_after_path`: `.cmd` path + extra `["--resume","u-1"]` → `("cmd.exe", ["/C", path, "--resume", "u-1"])`.
  - `windows_exe_and_unix_get_extra_args`: both cases.
  - `ensure_agent_session_id_assigns_once_and_persists`: Claude Pane without id → `Some(id)`. A second call returns the same id. Reloading the manager from the same store keeps it.
  - `non_claude_panes_get_no_session_id`: Gemini, Codex and Terminal → `None`.
  - `legacy_config_without_session_id_loads`: a TOML without the field loads with `None`.
- [ ] **Step 2:** Run `cargo test -p tony-the-cat-desktop cockpit::`. Expected FAIL.
- [ ] **Step 3:** Implement. Update every existing `agent_spawn_command` call and test to pass `&[]` where there are no extra args. `ensure_pty_started` calls `ensure_agent_session_id` (manager lock, then drop it) before `build_spawn_config`. When `is_resuming_agent`, it returns an empty `restored_b64`.
- [ ] **Step 4:** Run the full suites. Expected PASS.
- [ ] **Step 5:** Commit `feat(cockpit): Claude agent Panes resume their own session`.

---

### Task 2: Agent and shell Panes sleep in background Workspaces

**Files:**
- Modify: `apps/cockpit/src-tauri/src/memory/manager.rs`, `apps/cockpit/src-tauri/src/lib.rs` (`switch_workspace`, `ensure_pty_started`, `pty_write`, the PTY output loop, `close_pane`/`remove_workspace` forget, the ticker), `apps/cockpit/src-tauri/src/cockpit.rs` (`pane_kind_info` helper if needed), `apps/cockpit/src/types.ts` (`onPaneSlept`), `docs/memory-guideline.md` (mark Agent/Shell sleep as shipped)
- Test: `manager.rs` tests

**Interfaces:**
- Consumes: `MemoryManager` and `execute()` from Stage 1, `PtyRegistry::{close, has_active_child}`, and `ensure_agent_session_id` from Task 1.
- Produces:
  - `const BUSY_WINDOW: Duration = Duration::from_secs(120);` in `manager.rs`.
  - `MemoryManager::note_pty_started(&self, id: ResourceId, kind: ResourceKind, pinned: bool, now: Instant)`. Upserts the resource as Awake. If it was Asleep, sets `woken_at = now`. `pinned=true` is used for Gemini/Codex and for Claude without an id.
  - `MemoryManager::note_output(&self, pane_id: &str, now: Instant)` and `note_interaction(&self, pane_id: &str, now: Instant)`. Both look up the resource by pane id (`sub_id = None`).
  - `MemoryManager::note_workspace_switch(&self, next_active: &str, now: Instant)`. Records `inactive_since[ws] = now` for the previously active Workspace (tracked inside the manager) and removes `next_active` from that map.
  - `snapshot()` for Agent/Shell:
    - `visible = workspace_active`;
    - `hidden_since = inactive_since[ws]`;
    - `busy = last_output within BUSY_WINDOW of now` (snapshot now takes `now: Instant`; update the Stage-1 call site);
    - `pinned` as noted.
  - `execute()` arm for `Sleep` on Agent/Shell:
    1. re-check `!cockpit.is_pane_active(pane)`;
    2. Shell only: skip if `pty.has_active_child(pane)`;
    3. `pty.close(pane)` and `cockpit.set_pane_running(pane, false)`;
    4. `note_state(Asleep)`;
    5. emit `pane-slept` `{ pane_id }`.
  - TS: `api.onPaneSlept(cb)`. It's only declared here; Stage 3 consumes it.

- [ ] **Step 1: Write failing tests** in `manager.rs` (pure manager plus `decide`, no PTYs):
  - `pty_resource_hidden_since_follows_workspace_switch`: start a Pane in ws "a" (active). Switch to "b" at t. Snapshot: Pane `visible=false`, `hidden_since=Some(t)`.
  - `switching_back_makes_it_visible_again`.
  - `recent_output_marks_busy`: `note_output` 60 s before now → busy. 150 s before → not busy.
  - `idle_background_agent_sleeps_after_threshold`: inactive 31 min, no output, unpinned Agent → `decide` returns `[Sleep]` (60 min × 0.5).
  - `pinned_agent_never_sleeps`: Gemini-style pinned → `[]` after 10 h.
  - `restart_after_sleep_sets_woken_at`: `note_state(Asleep)`, then `note_pty_started` → `woken_at=Some(now)` and state Awake.
  - `interaction_resets_idle`: `note_interaction` 5 min ago on a Pane inactive 2 h → `[]`.
- [ ] **Step 2:** Run; expected FAIL.
- [ ] **Step 3:** Implement the manager changes and wire `lib.rs`:
  - `switch_workspace` → `note_workspace_switch`;
  - `ensure_pty_started` after a successful spawn → `note_pty_started` (kind from `PaneKind`, pinned rule above);
  - the output loop calls `note_output` for **every** chunk, including inactive Panes, before the inactive-IPC skip;
  - `pty_write` → `note_interaction`;
  - `close_pane`/`remove_workspace` → `forget_panes`;
  - the `execute()` arms, with the shell child check only inside `execute`.
- [ ] **Step 4:** Add a focused test for the race guard if `execute`'s re-check can be unit-tested through a small pure helper `should_sleep_pty(pane_active: bool, kind: ResourceKind, has_child: bool) -> bool`: `false` when active, `false` for a Shell with a child, `true` otherwise. Use that helper inside `execute`.
- [ ] **Step 5:** Update `docs/memory-guideline.md`: Agent/Shell sleep is now shipped. State the busy window and the Never-auto rule for Codex/Gemini.
- [ ] **Step 6:** Run the full suites; expected PASS. Commit `feat(cockpit): idle agent and shell Panes sleep in background Workspaces`.
