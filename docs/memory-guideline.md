# Memory guideline

The **Cockpit** must hold the least memory that costs the user nothing they would notice. It does not wait for the machine to run short: anything the user cannot see, and that is not doing work for them, should cost as little as possible, as early as it is safe to. System memory pressure may make the policy stricter later, but is never the trigger. See ADR 0006 and the design in `docs/superpowers/specs/2026-12-06-memory-lifecycle-design.md`.

## Required for every new feature or Resource kind

State all six in the PR description (and in code comments where it helps):

1. **What it holds**, with an expected footprint, idle and busy.
2. **Its Resource kind and loss class**, including how the class changes dynamically (for example, an agent is Never-auto while busy).
3. **Sleep / wake behaviour:** what is persisted, where, what the user sees on wake, and the wake latency.
4. **Short- vs long-session behaviour:** what happens after 5 minutes and after 13 hours. Nothing may grow without bound: caches, histories, backlogs and listeners need caps, or are removed when their **Pane** or **Workspace** is removed.
5. **Measurement:** how its memory is attributed in the Usage window and the per-Workspace System Pane (shipped). Private memory per process: Windows `PrivateUsage` (sysinfo `virtual_memory()`); Linux `Pss` from `/proc/<pid>/smaps_rollup`, falling back to RSS; elsewhere RSS. A PTY Pane is its root pid plus all descendants; App core is Tony's pid plus every other descendant (WebView2 browser, GPU, utility, renderers), so browser tabs show as live/asleep counts, not per-tab bytes. Asleep Workspaces show an outlined tile in the rail and asleep browser tabs are dimmed.
6. **Tests:** a policy test for its loss class, and a sleep then wake round-trip test proving no user data is lost.

## Vocabulary

- **Resource:** anything holding meaningful memory for the user: an agent or shell process tree, a browser tab webview, an editor buffer, a file listing, a telemetry poller.
- **Awake:** running normally. **Frozen:** kept in memory but paused (browser tabs only, WebView2 `TrySuspend` plus a Low memory target). **Asleep:** torn down, with enough saved to wake it.
- **Loss class:** what sleeping a Resource would cost the user.

| Loss class | Meaning | Examples | May sleep |
|---|---|---|---|
| Free | Nothing lost, instant wake | File listing, System poller, clean editor | After 5 s hidden (`freeze_after`) |
| Cheap | Re-loadable, small visible cost | Browser tab (Frozen, then Asleep) | When hidden long enough (scaled, see below), or when more than 3 tabs are hidden: the one hidden longest goes first. Never while it plays sound, is kept awake, or holds typed text; those do not count toward the 3 |
| Resumable | Restorable in a few seconds | Idle agent (resume by session id), idle shell | When there is strong evidence it is not needed |
| Never-auto | Work in progress | Busy agent, shell with a child process, dirty editor, editor Pane or tab playing audio or video, tab holding typed text, anything pinned | Never automatically |

## Per-kind sleep and wake

| Kind | Sleep saves | Wake does | Status |
|---|---|---|---|
| Browser tab | URL and title (`browser-state.json`) | Frozen: resume. Asleep: recreate the webview at the saved URL. A page is asked before it sleeps whether it holds typed text; only a clear no lets it sleep, and the text never leaves the page. A menu or dialog over a page does not make it hidden | Stage 1 |
| Editor | Unsaved text as a draft in `drafts/`, written while the editor is dirty (debounced) and on unmount, not by the sleep policy (a dirty editor is Never-auto) | Draft restored, still marked unsaved; never written over the real file | Stage 1 |
| Audio / video Pane | Position of up to 50 files, in the app's memory only | A Pane that is playing is Never-auto. Hiding the project stops it; showing it again opens the file paused at the same place | Stage 1 |
| Terminal history | Capped history file per Pane in `terminal-history/` | Restored into the terminal on a fresh start | Stage 1 |
| Agent | Tony-assigned session id, cwd, agent kind, history | Resume the same chat in the same cwd. Only Claude Panes with a session id sleep; Codex, Gemini, Ollama, OpenCode and Claude without an id are Never-auto (resume unverified) | Stage 2 |
| Shell | cwd, history | Fresh shell in the same cwd with restored history. A shell with a running child program (checked right before sleeping) is never slept | Stage 2 |
| Files / System | Current directory / nothing | Re-list / restart polling | Planned (policy supports them; not yet wired) |
| Folder watches (live refresh) | Nothing: a watch goes with its Pane and at a window reload. At most 64 folders, in the app core | The Pane watches again and reads its file or folder. Page, zoom and slide of a document come back from the 50 places kept in memory (shared with media positions) | Shipped |

Linux has no freeze (WebKitGTK has no suspend API): `freeze` is a no-op and the policy skips Frozen when `supports_freeze` is false.

## Stage 1 constants

`apps/cockpit/src-tauri/src/memory/policy.rs` (`Policy::default()`) and `crates/tony-pty/src/lib.rs` are the source of truth. If this table disagrees with the code, the code wins; update this file.

| Constant | Value | Where |
|---|---|---|
| Freeze a hidden tab after | 5 s | `freeze_after` |
| Sleep a hidden Cheap Resource after | 10 min | `cheap_sleep_after` |
| Hidden browser tabs that may stay loaded | 3 | `max_hidden_tabs` |
| The limit leaves a hidden tab alone for | 30 s | `limit_grace` |
| Sleep an idle Resumable Resource after | 60 min | `resumable_sleep_after` |
| Wake grace (no re-sleep after a user wake) | 2 min | `wake_grace` |
| Cost reference size | 300 MiB | `reference_bytes` |
| Cost factor | `reference_bytes / measured`, clamped to 0.25 to 2.0 | `scaled()` |
| Inactive Workspace factor | 0.5 | `INACTIVE_WORKSPACE_FACTOR` |
| Busy window (output this recent means Never-auto) | 2 min | `BUSY_WINDOW` in `memory/manager.rs` |
| Policy ticker | every 5 s | `MEMORY_TICK` in `lib.rs` |
| In-memory terminal backlog | 2 MiB per Pane | `MAX_BACKLOG_BYTES` |
| Terminal history file | compacts to the last 4 MiB once it exceeds 8 MiB | `HISTORY_COMPACT_AT`, `HISTORY_KEEP` |

Agent and shell Panes only sleep while their Workspace is inactive, and only once the latest of the Workspace switch-away, last keystroke and last output is older than the halved threshold (30 min).

Thresholds are named constants, not user-facing timers. A higher measured cost shortens the threshold; an inactive Workspace halves it. Sleep order when several qualify: tabs, files, system, editors, shells, agents.

## On-disk data

Everything lives under `<config_dir>/tony-the-cat/` (`app_data_dir` in `browser_store.rs`), next to `browser-state.json`:

- `terminal-history/`: capped terminal history per Pane.
- `drafts/`: unsaved editor text, keyed by Workspace and file path. A startup sweep removes drafts of Workspaces that no longer exist and leftover `.json.tmp` files.

If either directory is unwritable, terminal output and the editor keep working; persistence is skipped, never a user-facing error. A failed freeze (for example audio playing) means the Resource stays Awake.
