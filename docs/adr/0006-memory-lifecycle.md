# 0006. Memory Lifecycle: Central Policy, Frugal by Default

Status: accepted

Supersedes the last consequence of ADR 0005 ("A browser webview lives as long as its Pane").

Long sessions with several **Workspaces** push the **Cockpit** into multiple gigabytes. Measured on Windows 11 (32 GB): each Claude agent with its MCP servers and shells holds 650 to 1,100 MB, the Cockpit's WebView2 about 840 MB (one renderer per visited tab, never released until the tab closes), the Rust process 42 MB, each PowerShell 80 to 110 MB. The terminal backlog was 128 KB, so history was partly lost on every Workspace switch, and unsaved editor text vanished when its Workspace was switched away.

Decision: one Rust policy engine (`apps/cockpit/src-tauri/src/memory/`) decides, for every **Resource**, whether it stays Awake, becomes Frozen or goes Asleep. The decision is a pure function `decide()` over live signals (visibility, interaction, output, busy, dirty, audio, pin, measured size), run by a 5 s ticker and unit-tested without processes. Each Resource has a **loss class** (Free, Cheap, Resumable, Never-auto) that sets how eagerly it may sleep. Never-auto Resources, including anything pinned, are never touched automatically.

The Cockpit is frugal by default. It does not wait for memory pressure, because by then other applications are already suffering. Pressure may later tighten thresholds but is never the trigger. Thresholds are tunable constants on `Policy::default()`, not user-facing timers.

Delivery is staged. Stage 1 (this ADR's scope): the Resource contract and policy, editor drafts, capped terminal history on disk, browser tabs Frozen on hide (Windows) and Asleep by the Cheap rules, replacing the fixed 90 s Workspace timer, and `docs/memory-guideline.md`. Stage 2 (planned): agents and shells resumable by Tony-assigned session id. Stage 3 (planned): per-process measurement and the Tony Usage view.

## Consequences

- A browser webview no longer lives as long as its Pane: hidden tabs are frozen after 5 s and closed after about 10 min hidden (halved in an inactive Workspace, scaled by measured cost), or after 30 s when more than three are hidden, then recreated at the saved URL when shown. A frozen tab is thawed before it is shown; a tab hidden under 5 s is never touched.
- A hidden tab that holds typed text stays awake, so a page that never empties its fields can stay loaded until it is shown and emptied, or closed. Text in an embedded page cannot be seen, so a page whose embedded page had the keyboard counts as holding text.
- Unsaved editor text is kept as a draft under `<config_dir>/tony-the-cat/drafts/` and is never written over the real file.
- Terminal history survives Workspace switches and restarts: 2 MiB in memory per Pane, plus a file under `terminal-history/` that compacts to the last 4 MiB once it exceeds 8 MiB.
- On Linux there is no freeze (WebKitGTK has no suspend API); tabs go from Awake straight to Asleep.
- Agents and shells are not yet put to sleep. Until Stage 2 they stay Awake, and agents stay Never-auto until their resume command is verified.
- An idle Claude agent can be slept even if it launched a background program itself: only shells are probed for child processes (agents always have children), so Keep awake is the escape hatch.
- Every new feature must declare its memory behaviour in `docs/memory-guideline.md` terms, including a loss-class test and a sleep then wake round-trip test.
