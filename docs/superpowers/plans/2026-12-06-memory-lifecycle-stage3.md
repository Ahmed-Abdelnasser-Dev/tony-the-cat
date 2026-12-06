# Memory Lifecycle — Stage 3 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:**
- Measure what Tony itself consumes, per Workspace, Pane and process, and feed it to the policy.
- Show it in a global **Tony usage** pop-up, with a slim PC strip and Docker, and in a per-Workspace System Pane.
- Add Make idle / Keep awake / Wake, plus sleep indicators.
- Remove the System and Docker buttons from the status bar.

**Architecture:**
- **Sampling.** A sampler in `memory/measure.rs` builds one process table from `sysinfo` every 3rd memory tick (15 s). It sums the private memory of each PTY Pane's process tree and of Tony's own process plus its WebView2 tree (App core). The result is stored in `MemoryManager`: per-resource `measured_bytes` for the policy, and a cached `UsageSample` for the UI.
- **Commands.** `get_tony_usage` returns a `TonyUsage` tree. `make_workspace_idle` and `set_workspace_keep_awake` act on Workspaces. A `memory-state` event tells the UI which Workspaces are asleep.
- **React.** It adds `TonyUsageModal`, a reworked `SystemView` (scoped to the Workspace), Sidebar dots and dimmed asleep tabs.

**Tech Stack:** Rust (sysinfo 0.40.4, Tauri 2), React 19 + Vitest.

**Spec:** `docs/superpowers/specs/2026-12-06-memory-lifecycle-design.md` (Measurement; UI; Staged delivery 3)

## Global Constraints

- Branch `feat/memory-lifecycle`. Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Private memory:**
  - Windows: `sysinfo::Process::virtual_memory()`. On Windows this is `PrivateUsage` (verified in sysinfo-0.40.4 `src/windows/process.rs:359`).
  - Linux: the `Pss:` line of `/proc/<pid>/smaps_rollup` (kB × 1024), falling back to `Process::memory()` (RSS) if unreadable.
  - Elsewhere: RSS.
- **Attribution:**
  - A PTY Pane = the sum over its root pid and every descendant.
  - App core = Tony's own pid plus every descendant that is not inside a PTY Pane tree. This includes the WebView2 browser, GPU, utility and all renderers, so browser tabs are reported inside App core.
  - Per-tab renderer attribution is out of scope. The spec allows a per-Pane total; here the Browser Pane shows its live/asleep tab counts instead.
- **Sampling period:** every 3rd tick of the existing 5 s `MEMORY_TICK` (15 s), plus once on demand when `get_tony_usage` is called with `refresh: true`.
- **"Saved by sleeping"** = the sum of the last measured bytes of each resource at the moment it was slept. A resource's entry is removed when it wakes.
- **Make idle** is only offered for **inactive** Workspaces (an active Workspace is on screen). Without `force` it refuses and lists its blockers: busy agents (output within `BUSY_WINDOW`) and shells with a running child program. With `force` it sleeps everything in the Workspace.
- **Keep awake** is Workspace-level only. It's persisted as `DesktopWorkspace.keep_awake: bool` (`#[serde(default)]`) and in the core `Workspace` (`#[serde(default, skip_serializing_if = "std::ops::Not::not")]`). It makes every resource of that Workspace pinned. *Ruling:* Pane-level pins are deferred (YAGNI); revisit if requested.
- New overlays must set `aria-modal="true"` so ADR 0005's rule hides browser webviews under them.
- `Ctrl+Alt+R` and the command palette entry `open-system` (renamed "Tony usage") open the pop-up. The Sidebar footer gains a "Usage" button next to Apps & Tools / Settings.
- Status bar keeps only the Workspace name and branch.
- Tests stay green: `cargo test --workspace`, `pnpm --dir apps/cockpit exec vitest run`, `pnpm --dir apps/cockpit exec tsc --noEmit`.

## Review Focus

1. **A process exits between listing and reading** (pid reuse, `/proc` read fails). The sample must skip it silently, never panic or abort the whole sample. Test in Task 1.
2. **Cycles or orphans in parent links** (ppid points to itself, or to a pid not in the table): the tree walk must terminate. Test in Task 1.
3. **A sleeping Workspace shows 0 bytes, not stale numbers.** Asleep panes report 0 measured bytes and state `asleep`. Test in Task 2.
4. **Make idle on a Workspace with a busy agent, without force:** nothing is slept and the blocker is listed. Test in Task 2.
5. **Modal over a Webpage Pane:** the webview must hide (`aria-modal`). Test in Task 3.

---

### Task 1: Measurement core

**Files:**
- Create: `apps/cockpit/src-tauri/src/memory/measure.rs`
- Modify: `crates/tony-pty/src/lib.rs` (`pub fn pid(&self, pane_id: &str) -> Option<u32>`), `apps/cockpit/src-tauri/src/memory/manager.rs` (store measurements, saved bytes), `apps/cockpit/src-tauri/src/lib.rs` (sample every 3rd tick; record saved bytes on sleep; clear on wake)

**Interfaces:**
- Produces (`memory::measure`):
  - `#[derive(Clone, Debug)] pub struct ProcRow { pub pid: u32, pub parent: Option<u32>, pub name: String, pub private_bytes: u64 }`
  - `pub fn read_process_table() -> Vec<ProcRow>`. It uses `sysinfo::System` refreshed for processes with memory; it is platform-specific per Global Constraints. Rows that fail to read are skipped.
  - `pub fn descendants(table: &[ProcRow], root: u32) -> Vec<u32>`. Includes the root if present, is cycle-safe (visited set), and works for any table order.
  - `pub fn tree_bytes(table: &[ProcRow], root: u32) -> u64`
  - `#[derive(Clone, Debug, Default, Serialize)] pub struct ProcUsage { pub pid: u32, pub name: String, pub bytes: u64 }`
  - `pub fn tree_processes(table: &[ProcRow], root: u32) -> Vec<ProcUsage>`. Sorted by bytes, descending.
  - `#[derive(Clone, Debug, Default)] pub struct UsageSample { pub taken_at: Option<Instant>, pub pane_processes: HashMap<String, Vec<ProcUsage>>, pub app_core: Vec<ProcUsage> }`
  - `pub fn build_sample(table: &[ProcRow], self_pid: u32, pane_roots: &[(String, u32)]) -> UsageSample`. App core = `descendants(self_pid)` minus every pid inside any pane tree.
- Produces (`MemoryManager`):
  - `fn set_sample(&self, sample: UsageSample)`. Also sets `measured_bytes` for each Agent/Shell resource from its pane's sum.
  - `fn sample(&self) -> UsageSample`
  - `fn note_slept_bytes(&self, id: &ResourceId)`. Records the last measured bytes.
  - `fn saved_bytes(&self) -> u64`
  - `note_shown` and `note_pty_started` clear the saved entry.

- [ ] **Step 1: Write failing tests** in `measure.rs` with synthetic tables:
  - `tree_bytes_sums_root_and_descendants`: 1 → {2, 3}, 3 → {4}; bytes 10/20/30/40 → `tree_bytes(1) == 100`, `tree_bytes(3) == 70`.
  - `descendants_terminates_on_cycle`: 1 ↔ 2 parent loop and a self-parent 5 → finite results.
  - `missing_root_yields_zero`.
  - `orphan_parent_is_ignored`: parent 99 not in table → that row counts only under its own root.
  - `app_core_excludes_pane_trees`: self 1 → {2 (webview), 3 (pty root) → 4}. Pane ("p", 3) → app_core pids {1, 2}, pane "p" pids {3, 4}.
  - `tree_processes_sorted_desc`.
  - In `manager.rs`: `set_sample_feeds_measured_bytes_to_agent_resources`; `saved_bytes_recorded_on_sleep_and_cleared_on_wake`.
- [ ] **Step 2:** Run; expected FAIL.
- [ ] **Step 3:** Implement. `read_process_table` uses `System::new()` + `refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing().with_memory())`. Check the exact sysinfo 0.40.4 API names in `~/.cargo/registry`. On Linux, read `smaps_rollup` per pid only for pids inside Tony's tree, to keep it cheap: filter after building parent links. Run sampling inside `spawn_blocking` so the ticker never blocks the async runtime. `execute()` calls `note_slept_bytes` before sleeping a resource.
- [ ] **Step 4:** Run the full suites; expected PASS. Commit `feat(cockpit): measure Tony's private memory per Pane and App core`.

---

### Task 2: Usage model, commands, Workspace idle / keep-awake, memory-state event

**Files:**
- Create: `apps/cockpit/src-tauri/src/memory/usage.rs`
- Modify: `apps/cockpit/src-tauri/src/lib.rs` (commands, event), `apps/cockpit/src-tauri/src/cockpit.rs` (`keep_awake` field + setter + persist), `crates/tony-core/src/domain.rs` (`Workspace.keep_awake`), `apps/cockpit/src-tauri/src/memory/manager.rs` (pinned from keep_awake; workspace asleep computation), `apps/cockpit/src/types.ts`

**Interfaces:**
- Produces (Rust, `Serialize`, snake_case):
  - `TonyUsage { total_bytes: u64, saved_bytes: u64, app_core_bytes: u64, app_core: Vec<ProcUsage>, workspaces: Vec<WorkspaceUsage>, sampled_ms_ago: Option<u64> }`
  - `WorkspaceUsage { id, name, active: bool, asleep: bool, keep_awake: bool, bytes: u64, panes: Vec<PaneUsage> }`
  - `PaneUsage { id, title, kind: String /* "agent"|"terminal"|"webpage"|"editor"|"files"|"system" */, state: String /* "working"|"waiting"|"asleep"|"live" */, bytes: u64, processes: Vec<ProcUsage>, tabs_live: u32, tabs_asleep: u32 }`
  - `pub fn build_usage(cockpit: &CockpitManager, snapshot: &[ResourceSnapshot], sample: &UsageSample, saved: u64, now: Instant) -> TonyUsage`. A pure function. State rules:
    - PTY Pane not running → `asleep`, 0 bytes, no processes;
    - running and busy → `working`;
    - running and not busy → `waiting`;
    - other kinds → `live`.
    - Webpage Panes count tab resources by state.
    - A Workspace is `asleep` when it is inactive and none of its PTY Panes is running and none of its tabs is Awake or Frozen.
  - Commands:
    - `get_tony_usage(refresh: bool) -> TonyUsage`
    - `make_workspace_idle(workspace_id: String, force: bool) -> MakeIdleResult { slept: bool, blockers: Vec<IdleBlocker { pane_id: String, title: String, reason: String /* "agent_working"|"process_running" */ }> }`. Refuses an active Workspace with an `Err("workspace is active")`.
    - `set_workspace_keep_awake(workspace_id: String, keep_awake: bool) -> BootstrapSnapshot`
  - Event `memory-state` `{ asleep_workspace_ids: Vec<String> }`, emitted by the ticker only when the set changes.
  - TS: matching interfaces; `api.getTonyUsage`, `api.makeWorkspaceIdle`, `api.setWorkspaceKeepAwake`, `api.onMemoryState`; `DesktopWorkspace.keep_awake?: boolean`.
- `make_workspace_idle` with `force` (or no blockers) executes `Action::Sleep` for every Awake/Frozen resource of the Workspace through `execute()` (under the native lock), bypassing `decide`.

- [ ] **Step 1: Write failing tests** (`usage.rs` with a hand-built `CockpitManager` from a temp store, plus synthetic snapshot and sample):
  - `asleep_pty_pane_reports_zero_and_asleep`
  - `busy_agent_is_working_idle_is_waiting`
  - `workspace_asleep_only_when_nothing_live`
  - `totals_sum_panes_and_app_core`
  - `webpage_pane_counts_live_and_asleep_tabs`
  - In `cockpit.rs`: `keep_awake_persists_and_defaults_false` (legacy TOML loads false).
  - In `manager.rs`: `keep_awake_workspace_pins_its_resources` (decide returns `[]` after 10 h).
  - Pure helper `idle_blockers(snapshot_for_ws, has_child: impl Fn(&str) -> bool) -> Vec<IdleBlocker>` in `usage.rs`: `busy_agent_blocks_idle_without_force`, `shell_with_child_blocks`, `quiet_workspace_has_no_blockers`.
- [ ] **Step 2:** Run; expected FAIL.
- [ ] **Step 3:** Implement and wire the commands and event.
- [ ] **Step 4:** Run the full suites; expected PASS. Commit `feat(cockpit): Tony usage model, make idle, keep awake`.

---

### Task 3: Tony usage pop-up, status bar cleanup, entry points

**Files:**
- Create: `apps/cockpit/src/components/TonyUsage.tsx` (the `TonyUsageModal`, plus a reusable `UsageTree` and `PcStrip` used by Task 4), `apps/cockpit/src/components/TonyUsage.test.tsx`
- Modify: `apps/cockpit/src/App.tsx` (state `usageOpen`; `Ctrl+Alt+R` and the palette `open-system` open it, palette label "Tony usage"; pass to Sidebar), `apps/cockpit/src/components/Sidebar.tsx` (footer "Usage" button with a `Gauge` icon from lucide-react), `apps/cockpit/src/components/StatusBar.tsx` (remove the System and Docker buttons and the `telemetry` and `onOpenSystem` props), plus the tests of StatusBar, Sidebar and App that change accordingly

**Interfaces:**
- Consumes: Task 2 TS API; the existing `telemetry` state in App (PC strip: CPU %, RAM used/total, GPU %); Docker data and start/stop from the existing `SystemView` (`api.startContainer`/`stopContainer`, `telemetry.docker`). **Move** that Docker UI into the modal.
- Produces:
  - `TonyUsageModal({ open, onClose, telemetry, activeWorkspaceId, onSwitchWorkspace })`. Shape from the spec's mock:
    - PC strip, then a Docker section.
    - Header "Tony {total} · saved by sleeping {saved}".
    - Workspace rows, expandable, active first. Each shows bytes and ● active / ○ asleep, plus **Keep awake** toggle, **Make idle** (inactive and not asleep only) and **Wake** (asleep only; switches to it via `onSwitchWorkspace`).
    - Pane rows show kind, state and bytes, expanding to processes.
    - App core row.
  - Polls `getTonyUsage(false)` every 3 s while open; the first call uses `refresh: true`.
  - Make idle with blockers shows an inline confirm listing them ("Claude is still working", "A program is running in Terminal"), with **Stop anyway** (force) and **Cancel**.
  - `export function formatBytes(n: number): string`: `0 → "0 MB"`, `< 1 GiB → "<n> MB"` (integer MiB), else `"<n.n> GB"` (GiB, one decimal).
  - `aria-modal="true"`, `role="dialog"`, `aria-label="Tony usage"`, Escape closes. Follow the `AppsModal` structure and styling in `Overlays.tsx`.

- [ ] **Step 1: Write failing tests** in `TonyUsage.test.tsx` (mock `api`):
  - `renders total saved and workspace rows`
  - `make idle with blockers asks for confirmation then forces`
  - `wake switches to the workspace`
  - `keep awake toggles via api`
  - `dialog is aria-modal`
  - `formatBytes formats MB and GB`
  - In App or StatusBar tests: `status bar no longer shows system or docker buttons`; `Ctrl+Alt+R opens Tony usage`.
- [ ] **Step 2:** Run; expected FAIL. **Step 3:** Implement. **Step 4:** Run the full suites; expected PASS.
- [ ] **Step 5:** Commit `feat(cockpit): Tony usage pop-up; status bar keeps only workspace info`.

---

### Task 4: Per-Workspace System Pane, sidebar sleep dots, dimmed asleep tabs

**Files:**
- Modify: `apps/cockpit/src/components/PaneViews.tsx` (`SystemView`), `apps/cockpit/src/components/CockpitCanvas.tsx` (pass `workspaceId`), `apps/cockpit/src/components/Sidebar.tsx` (asleep dot), `apps/cockpit/src/App.tsx` (subscribe to `onMemoryState`, pass the asleep set to Sidebar), `apps/cockpit/src/components/BrowserPane.tsx` (track asleep tab ids from `onBrowserTabSlept`; clear on show; dim them in the tab strip with `opacity: 0.55` and title suffix " (asleep)"); tests for each

**Interfaces:**
- Consumes: `UsageTree`, `PcStrip`, `formatBytes` from Task 3; `api.getTonyUsage`, `api.onMemoryState` from Task 2.
- Produces:
  - `SystemView({ workspaceId, telemetry })`. It shows `PcStrip`, then **only** this Workspace's `WorkspaceUsage` (pane rows with processes), polling every 3 s while mounted. It drops top processes and Docker (now in the pop-up) and keeps an "Open Tony usage" link button that calls a new `onOpenUsage` prop.
  - Sidebar: each Workspace row shows a small dot: filled for active or awake, hollow (`○`) with `aria-label="asleep"` when its id is in `asleepWorkspaceIds`.

- [ ] **Step 1: Write failing tests:**
  - `system pane shows only its workspace` (two workspaces in the mocked usage; only the matching one is rendered)
  - `sidebar marks asleep workspaces`
  - `asleep tab is dimmed until shown again` (fire the slept event → the tab has the asleep title; activate it → title restored)
- [ ] **Step 2:** Run; expected FAIL. **Step 3:** Implement. **Step 4:** Run the full suites; expected PASS.
- [ ] **Step 5:** Update `docs/memory-guideline.md`: measurement and UI shipped; the Measurement row lists private-memory sources. Commit `feat(cockpit): per-Workspace System Pane and sleep indicators`.
