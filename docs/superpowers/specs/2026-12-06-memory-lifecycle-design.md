# Memory Lifecycle & Tony Usage View — Design

Date: 2026-12-06
Status: draft, awaiting approval

## Intent

Long sessions with 4+ **Workspaces** open push the **Cockpit** into multiple gigabytes. The user lets an agent run in one project, works in another, and comes back later. They must never lose a chat, terminal context, browser tabs, or unsaved text, and must never have to rebuild a Workspace by hand.

The goal is **frugality by default**: the Cockpit always holds the least memory that costs the user nothing they would notice. It does not wait for the machine to run short. A Cockpit that reacts only under pressure is still the app that froze or crashed the user's other programs.

The second goal is **visibility**: the user can see what Tony itself consumes, per Workspace, per Pane, and per process.

The third goal is **durability as a practice**: a written guideline so every future feature declares its memory behaviour up front.

## Findings that motivated this (measured 2026-12-06, Windows 11, 32 GB)

| Holder | Measured | Notes |
|---|---|---|
| Each Claude agent: `claude.exe` + ~3 MCP servers (`node`) + shells | 650–1,100 MB | The largest consumer by far |
| Cockpit WebView2 (main UI + browser tabs) | ~840 MB working set (overcounts shared memory) | One shared browser process, one GPU process, one renderer per site/tab |
| `tony-the-cat.exe` (Rust) | 42 MB | Already small |
| PowerShell shells | 80–110 MB each | |

Other apps' WebView2 processes (`com.sehaz.bloom`, a `LocalState` store app) appear under the same name in Task Manager and inflated the user's first impression.

Current behaviour in code:

- PTYs start lazily on first mount (`ensure_pty_started`, `apps/cockpit/src-tauri/src/lib.rs:90`). Never-visited Workspaces spawn no processes.
- Only the active Workspace's Panes are rendered (`CockpitCanvas`). On a switch, `TerminalPane` disposes xterm and remounts later. The PTY keeps running and replays a **128 KB** backlog (`crates/tony-pty/src/lib.rs:123`). For a busy agent TUI, 128 KB is a few screens, so terminal history is already partly lost on every switch.
- Browser tab webviews are only hidden on tab switch and Pane unmount (`hide_pane_siblings`, `browser.rs:505`; `BrowserPane.tsx` cleanup). They are destroyed only when a tab, Pane or Workspace is closed. Every tab ever visited keeps a renderer alive.
- Uncommitted WIP: `schedule_idle_workspace_sleep` (`lib.rs`) closes every inactive Workspace's webviews 90 s after a switch, and the PTY output loop skips IPC for inactive Panes. This design replaces the fixed 90 s timer. The IPC skip stays.
- **Bug (data loss today):** `TextEditorView` holds unsaved text in React state. Closing a dirty editor Pane is guarded (`App.tsx:460`), but switching Workspaces unmounts it and the edits vanish.
- **Bug (data loss today):** agent Panes launch plain `claude`/`codex`/`gemini` with no session id. Restarting the Cockpit starts fresh chats.

## Goals

1. Memory stays close to "what is visible + what is doing work for the user" over a 13-hour session with 4+ Workspaces.
2. Nothing the user cares about is lost by any sleep: chats, terminal context, tab lists, unsaved text, running tasks.
3. Waking feels like returning, not restarting: the same chat, same folder, same tabs, same scroll position where possible.
4. The user can see Tony's usage broken down by Workspace → Pane → process, and can see and override sleep states.
5. A guideline doc makes memory behaviour a required part of every new feature.

## Non-goals

- Reducing the memory of third-party agent CLIs or their MCP servers while they run. Tony can only decide whether they run.
- Whole-PC process management (killing other apps).
- Rewriting the main UI renderer.

## Anti-goals (failure even if it "works")

- An agent or dev server stopped mid-task.
- Unsaved text lost, or a draft written over the user's real file.
- Sleeping that surprises the user: something stopped with no visible indication or way to wake it.
- Waking that needs manual steps (re-run the agent, find the chat, reopen tabs).
- Fixed timers as the main mechanism ("idle after 3 h").
- Acting only when memory is low.

## Core principle

> Anything the user cannot see, and that is not doing work for them, should cost as little as possible, as early as it is safe to.

Each decision weighs **what sleeping would cost the user** against **what keeping it costs in memory**, using live signals rather than fixed timeouts. System memory pressure may make the policy stricter, but is never the trigger.

## Concepts (new glossary terms)

- **Resource:** anything that holds meaningful memory on behalf of the user: an agent process tree, a shell process tree, a browser tab webview, an editor buffer, a file listing, a telemetry poller. Future features add new Resource kinds.
- **Awake / Frozen / Asleep:**
  - *Awake*: running normally.
  - *Frozen*: kept in memory but paused. Only browser tabs, via WebView2 `TrySuspend` and the `MemoryUsageTargetLevel` Low setting. Page state is fully intact.
  - *Asleep*: torn down, with enough saved to wake it as described below.
- **Loss class:** what sleeping a Resource would cost the user. It decides how eagerly the Resource may sleep:

| Loss class | Meaning | Examples | When it may sleep |
|---|---|---|---|
| **Free** | Nothing lost, instant wake | File listing, System stats poller, hidden browser tab → Frozen | As soon as it is not visible |
| **Cheap** | Re-loadable; small visible cost (reload, scroll reset) | Browser tab → Asleep | When not visible and not recently used (usage-weighted, see Policy) |
| **Resumable** | Restorable with a few seconds' wake | Idle agent (resume by session id), idle shell (fresh shell in the same cwd plus saved history) | When the policy has strong evidence it is not needed: quiet, nothing running, Workspace unused |
| **Never-auto** | Work in progress | Busy agent, shell with a child process (dev server), unsaved editor text without a saved draft, tab playing audio | Never automatically. Manual "Make idle" warns and needs confirmation |

## Architecture (Approach C: central manager, built in stages)

### Approaches considered

- **A. Central memory manager:** one contract for every Resource kind, plus one Rust policy engine that gathers signals and decides. Single place to tune and test, and rules cannot drift. The most up-front work.
- **B. Each feature self-manages, plus a guideline doc:** fastest start, but there is no overall view ("drop tabs before agents" is impossible) and each feature reinvents rules.
- **C. A, built in stages (chosen):** the contract is defined in stage 1, and data-safety fixes and free/cheap savings ship first. Avoids a big-bang rewrite without throwing work away. The user chose C.

Pressure-triggered behaviour (act only when the machine is short) was rejected by the user: by the time it triggers, other apps may already be suffering.

### The Resource contract (Rust)

Every Resource kind implements one trait in a new module (e.g. `apps/cockpit/src-tauri/src/memory/`):

```rust
trait ManagedResource {
    fn id(&self) -> ResourceId;              // (workspace_id, pane_id, sub_id e.g. tab_id)
    fn kind(&self) -> ResourceKind;          // Agent, Shell, BrowserTab, Editor, Files, System, …
    fn state(&self) -> LifecycleState;       // Awake | Frozen | Asleep
    fn loss_class(&self, s: &Signals) -> LossClass; // dynamic: an agent is Never-auto while busy
    fn measured_bytes(&self) -> Option<u64>; // private memory of its process tree / renderer
    fn freeze(&self) -> Result<()>;          // optional; default unsupported
    fn sleep(&self) -> Result<SleepRecord>;  // persist what wake needs, then release
    fn wake(&self, rec: &SleepRecord) -> Result<()>;
}
```

`Signals`, gathered by the manager:
- visible (reported by the UI)
- last user interaction (focus, keystroke, click)
- last output time and output rate (PTY)
- has child process (existing `pty_has_active_child`)
- CPU over the recent window
- audio playing (browser)
- dirty (editor)
- Workspace last-visited time
- user pin

### The policy engine

A **pure function** `decide(resources, signals, now, prefs) -> Vec<Action>`, so it is unit-testable without processes or webviews. A Rust ticker calls it every few seconds; it also runs immediately on visibility changes. Rules:

1. Never-auto Resources are never acted on.
2. Free Resources sleep or freeze immediately when not visible.
3. Cheap and Resumable Resources get an **evidence score**: not visible, time since last interaction, time since last output, Workspace not in use, measured cost. They sleep when the score crosses a threshold. Higher measured cost lowers the threshold (a 900 MB idle agent sleeps sooner than a 40 MB idle shell). Recent use raises it. Thresholds are tunable constants, not user-facing timers.
4. Order of preference: frozen tabs → asleep tabs → file/system → idle shells → idle agents.
5. System memory pressure (optional signal) lowers thresholds but is never required to act.
6. **Hysteresis:** a Resource woken by the user is not re-slept for a minimum period, so a freshly woken item doesn't drop out from under the user.
7. A user **pin** ("Keep awake") on a Pane or Workspace overrides automatic sleep.

### Workspace-level state

A Workspace is **Asleep** when all its Resources are Asleep, and **Active** otherwise. Workspaces start Asleep at launch, as they effectively do today. Clicking one wakes it: visible Panes wake immediately, and hidden browser tabs wake on click. Several Workspaces may be Active at once (the user's "Mea + Tony" case). Manual **"Make idle"** on a Workspace sleeps every Resource. Never-auto items prompt with a list ("Claude is still working · dev server running on :5173") and can be kept running or stopped.

### Per-kind behaviour

| Kind | Sleep saves | Wake does |
|---|---|---|
| **Agent** | Tony-assigned session id (launch with `claude --session-id <uuid>`), cwd, agent kind, terminal history file | `claude --resume <uuid>` in the same cwd. Codex and Gemini: verify equivalents (`codex resume`, `gemini --resume`); until verified, those agents are Never-auto |
| **Shell** | cwd, shell id, terminal history file | Fresh shell in the same cwd. Saved history is written into xterm first, dimmed, with a "restored session" divider |
| **Browser tab** | URL and title (already in `browser_store`); scroll position if cheap to capture | Frozen: `Resume()` and memory target Normal. Asleep: recreate the webview at the saved URL. Only the visible tab wakes on Workspace wake |
| **Editor** | Unsaved text → draft file in app data (keyed by Workspace + file path + content hash). Never written to the real file | Draft restored, still marked "Unsaved". Clearing the draft happens on save or explicit discard |
| **Files** | Current directory | Re-list |
| **System** | Nothing | Restart polling |

Terminal history: replace the in-memory-only 128 KB backlog with a larger capped ring (e.g. 2 MB in memory) plus an on-disk history file per Pane (e.g. 8 MB cap). This preserves context across Workspace switches, sleeps and Cockpit restarts. Exact caps are the builder's call.

Linux note: WebKitGTK has no suspend API. On Linux, browser tabs skip **Frozen** and go straight from Awake to Asleep by the Cheap rules. The contract makes `freeze` optional for this reason.

### Measurement

- Per-process **private** memory, to avoid double-counting shared pages:
  - Windows: private working set.
  - Linux: PSS/USS from `/proc/<pid>/smaps_rollup`.
- `sysinfo` is already in the workspace. The builder decides whether it gives private memory or whether a small platform adapter is needed.
- Agents and shells: sum the PTY child's whole process tree (MCP servers, `node`, `cmd`, `conhost`).
- Browser: attribute renderer processes to tabs via WebView2 `GetProcessExtendedInfos` (frame → renderer pid) where available. The shared browser and GPU processes go under **App core**. Where attribution is impossible, report a per-Pane total.
- Sampling runs in the manager's ticker, so the policy engine and the UI read the same numbers.

## UI

### Tony Usage pop-up (global)

A modal like Apps & Tools and Settings (`Overlays.tsx`, `aria-modal="true"` so ADR 0005's rule hides browser webviews under it). Opened from the top bar, the command palette, and the shortcut `Ctrl+Alt+R`, which moves from the System Pane to this pop-up (builder's call on the exact entry point):

```
┌ Tony usage ───────────────────────────────── ✕ ┐
│ PC  CPU 23% · RAM 18.2/31.8 GB · GPU 12%        │  ← slim whole-PC strip
│ Docker: 2 running  [manage]                     │
├─────────────────────────────────────────────────┤
│ Tony  5.8 GB · saved by sleeping 2.1 GB         │
│ ▾ Mea Cuisine      4.0 GB  ● active  [Make idle] [Pin]│
│     Claude          2.0 GB  working             │
│       └ helpers (3 MCP)  0.6 GB                 │
│     Gemini          1.0 GB  waiting             │
│     Browser (3 tabs)1.0 GB  1 live · 2 asleep   │
│ ▸ Tony the Cat     1.2 GB  ● active             │
│ ▸ Bloom            —       ○ asleep  [Wake]     │
│   App core         0.6 GB  UI + browser engine  │
└─────────────────────────────────────────────────┘
```

"Saved by sleeping" estimates from each Resource's last measured size before it slept.

Docker currently lives in the System Pane and has start/stop actions. It is whole-PC, so it moves to this pop-up's PC section (builder's call: inline list or a collapsible section).

### System Pane (per Workspace)

When opened inside a Workspace, the System Pane shows **that Workspace's** usage only: its Panes and processes, states, and Make idle / Pin / Wake actions. It also shows the slim PC strip for context. Whole-PC detail (top processes, Docker) moves to the pop-up.

### Status bar

Remove the `System: CPU · RAM · GPU` and `Docker` buttons from `StatusBar.tsx`. The workspace name and branch remain. Whether a small "Tony 5.8 GB" chip replaces them is the builder's call. Default: no chip; the pop-up is the entry point.

### Sleep-state indicators

- Sidebar: each Workspace shows active (●) or asleep (○).
- Pane headers: a subtle "asleep · click to wake" state for an asleep Pane, and a "restored" divider in terminals after wake.
- Browser tab strip: asleep tabs dimmed.

## The memory guideline (deliverable)

New doc `docs/memory-guideline.md`, plus an ADR (`docs/adr/0006-memory-lifecycle.md`). The ADR supersedes ADR 0005's line "A browser webview lives as long as its Pane." The guideline requires every new feature or Resource kind to state:

1. **What it holds**, with an expected footprint (idle and busy).
2. **Its Resource kind and loss class**, including how the class changes dynamically (busy → Never-auto).
3. **Sleep / wake behaviour:** what is persisted, where, what the user sees on wake, and the wake latency.
4. **Short- vs long-session behaviour:** what happens after 5 minutes vs 13 hours. Nothing may grow without bound: caches, histories, backlogs and listeners need caps.
5. **Measurement:** how its memory is attributed in the Tony Usage view.
6. **Tests:** a policy-engine test for its loss class, and a sleep → wake round-trip test proving no user data is lost.

A short checklist from this list is added to the PR template or `AGENTS.md`.

## Staged delivery

1. **Safety + free/cheap savings + contract:**
   - Define the `ManagedResource` trait and the pure `decide()` with tests.
   - Editor drafts (fixes the data-loss bug).
   - Terminal history ring + on-disk file.
   - Browser tabs: Frozen on hide (Windows); Asleep by the Cheap rules (both OSes).
   - Replace the WIP fixed 90 s workspace timer with the policy.
   - Guideline doc + ADR.
2. **Resumable agents and shells:**
   - Launch agents with Tony-assigned session ids and persist them per Pane (also fixes chats lost on restart).
   - Wake via resume; shell wake with restored history.
   - Verify Codex/Gemini resume; keep them Never-auto until verified.
3. **Measurement + UI:**
   - Per-process private memory and tree attribution.
   - Tony Usage pop-up; per-Workspace System Pane.
   - Status bar cleanup; sidebar/pane/tab indicators; Make idle / Pin / Wake actions; "saved by sleeping".

Each stage ships independently and leaves the app better than before.

## Left to the builder

- Ticker interval, evidence-score weights and thresholds. Start conservative, tune with measurement, and keep them as named constants with tests.
- Terminal history caps and file format.
- Draft storage location/format and cleanup of stale drafts.
- Whether `sysinfo` suffices for private memory or a platform adapter is needed.
- Exact entry point for the pop-up and whether the status bar gets a small Tony chip.
- How the UI reports visibility and dirty state to Rust (events vs commands).

## Open risks

- `claude --resume` restores the conversation, but not a half-typed prompt or a pending permission prompt. This is acceptable because an agent waiting on a permission prompt counts as "waiting for user" and the policy treats it as recently relevant. Builder: treat a pending prompt as Never-auto if it can be detected.
- WebView2 `TrySuspend` fails for pages playing audio or holding certain locks. Treat failure as "stay Awake", never as an error to the user.
- Wake latency for several agents at once on Workspace wake. Wake visible Panes first and stagger the rest.
