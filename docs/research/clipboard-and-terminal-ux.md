# Terminal and AI Agent Copy-Paste: Codebase Audit & UX Research

Date: 2026-12-11
Scope: Copy, paste, selection, and clipboard shortcuts across Terminal panes and AI Agent panes (Claude Code, Gemini CLI, Codex CLI) on Linux (Wayland/X11), Windows, and macOS.

---

## 1. Current Implementation Map

Both regular shells (`pane.kind.type === "terminal"`) and AI agents (`pane.kind.type === "agent"`) render the exact same `TerminalPane` component:

- **Pane routing:** `apps/cockpit/src/components/CockpitCanvas.tsx:1046-1048` mounts `<TerminalPane paneId={pane.id} focused={focused} theme={theme} />` for both `terminal` and `agent` panes.
- **Terminal emulator:** `@xterm/xterm` `^6.0.0` with `@xterm/addon-fit` (`apps/cockpit/package.json:15-16`). No clipboard addon (`@xterm/addon-clipboard`) is installed.
- **Clipboard backend:** None in Rust. `apps/cockpit/src-tauri/Cargo.toml` does not include `tauri-plugin-clipboard-manager`, and `apps/cockpit/src-tauri/capabilities/default.json` grants no clipboard permissions.
- **Frontend shortcut handler:** `apps/cockpit/src/components/TerminalPane.tsx:140-166` attaches a single `attachCustomKeyEventHandler` that only handles `Ctrl+Shift+C` and `Ctrl+Shift+V` via `navigator.clipboard`.
- **Global shortcuts:** `apps/cockpit/src/App.tsx:603-638` listens in the capture phase on `window` for `Ctrl/Cmd+K`, `Ctrl/Cmd+B`, `Ctrl+Alt+[`/`]`, `Ctrl+Alt+R`, and `Ctrl+Alt+F`. None of these directly conflict with copy/paste, though `Ctrl+K` (kill line in bash/zsh/emacs) and `Ctrl+B` (tmux prefix / cursor back) are intercepted globally.
- **PTY transport:** `apps/cockpit/src-tauri/src/lib.rs:171-180` (`pty_write`) decodes base64 bytes and writes them straight to `portable_pty`'s master writer (`crates/tony-pty/src/lib.rs:342-411`). `TERM=xterm-256color` and `COLORTERM=truecolor` are set on spawn (`crates/tony-pty/src/lib.rs:370-371`).
- **CSS:** `apps/cockpit/src/index.css:281` applies `user-select: none` globally on `html, body, #root`.
- **Tests:** `apps/cockpit/src/components/TerminalPane.test.tsx` has zero tests covering copy, paste, selection, shortcuts, or clipboard behavior.

---

## 2. Bugs & Failure Modes Found in the Current Code

### P0 (Critical): Breaks basic copy-paste right now

1. **Silent clipboard failure on Linux (WebKitGTK + Wayland)**
   - **Where:** `apps/cockpit/src/components/TerminalPane.tsx:148,154-162` (and `BrowserPane.tsx:1241-1242`).
   - **What happens:** Copy and paste call the browser Web API `navigator.clipboard.writeText()` / `navigator.clipboard.readText()` and swallow all errors with `.catch(() => {})`.
   - **Why it breaks:** In Tauri v2 on Linux (WebKitGTK, especially under Wayland/KWin on CachyOS/KDE Plasma), `navigator.clipboard.readText()` is restricted or throws `NotAllowedError` outside a native browser `paste` gesture, and Wayland isolates clipboard access from webviews. Because errors are swallowed, `Ctrl+Shift+V` silently does nothing.
   - **Source:** Tauri v2 official clipboard plugin docs (`tauri-plugin-clipboard-manager` uses Rust `arboard` with `wayland-data-control` to bypass WebKitGTK restrictions).

2. **Paste bypasses `term.paste()`, breaking Bracketed Paste Mode and line endings**
   - **Where:** `apps/cockpit/src/components/TerminalPane.tsx:157-159`.
   - **What happens:** Pasted text is base64-encoded and sent straight to `api.ptyWrite(paneId, b64)` instead of calling `term.paste(text)`.
   - **Why it breaks:**
     - `@xterm/xterm` v6.0.0 exposes `term.paste(data: string)` (`node_modules/@xterm/xterm/typings/xterm.d.ts:1275`), which normalizes CRLF (`\r\n`) to CR (`\r`) and wraps the payload in `\x1b[200~...\x1b[201~` whenever `term.modes.bracketedPasteMode` (`CSI ? 2004 h`) is active, then emits via `term.onData`.
     - Bypassing `term.paste()` strips bracketed paste completely. When pasting multi-line text into Claude Code, Gemini CLI, Codex CLI, bash, zsh, fish, or vim, every newline is interpreted as pressing Enter. Multi-line prompts submit prematurely line-by-line, and multi-line shell commands execute immediately before you can edit them.

3. **`Ctrl+Shift+C` with no selection kills the running terminal or AI agent (`SIGINT`)**
   - **Where:** `apps/cockpit/src/components/TerminalPane.tsx:144-151`.
   - **What happens:**
     ```ts
     if (ev.ctrlKey && ev.shiftKey && !ev.altKey && !ev.metaKey && key === "c") {
       const selection = term.getSelection();
       if (selection) {
         ev.preventDefault();
         void navigator.clipboard?.writeText(selection).catch(() => {});
         return false;
       }
     }
     ```
   - **Why it breaks:** When `selection` is empty, the `if (selection)` block is skipped and the handler returns `true`. xterm.js then processes `Ctrl+Shift+C` as `Ctrl+C` (`0x03`), sending `SIGINT` to the PTY and aborting the active command or AI agent turn.

### P1 (High): Cross-platform, AI agent, and cross-pane gaps

4. **No OS adaptation for shortcuts (Windows vs Linux vs macOS)**
   - **Where:** `apps/cockpit/src/components/TerminalPane.tsx:144,152`.
   - **What happens:** Only `Ctrl+Shift+C` / `Ctrl+Shift+V` are handled on every OS.
   - **Why it breaks:**
     - On **Windows**, users expect smart `Ctrl+C` (copy when text is selected, send `SIGINT` when nothing is selected) and `Ctrl+V` (paste), matching Windows Terminal and VS Code. Currently `Ctrl+C` always kills the process even with selected text, and `Ctrl+V` sends raw `^V` (`0x16`) or collides with WebView2's native paste.
     - On **Linux**, `Ctrl+C` must keep sending `SIGINT` (unless explicitly configured otherwise), while `Ctrl+Shift+C` / `Ctrl+Shift+V` and `Ctrl+Insert` / `Shift+Insert` must work reliably.
     - On **macOS**, `Cmd+C` / `Cmd+V` (`ev.metaKey`) are completely ignored.

5. **Double-paste and event-phase hazards**
   - **Where:** `apps/cockpit/src/components/TerminalPane.tsx:142,152-164`.
   - **What happens:** Only `ev.type === "keydown"` is filtered; `keypress`/`keyup` fall through. More importantly, `TerminalPane` never coordinates with the native `paste` event on `term.textarea`. On platforms where a shortcut or context menu triggers the webview's native `paste` event alongside a custom keydown handler, text can paste twice.

6. **No `OSC 52` clipboard support (breaks AI agent `/copy` commands)**
   - **Where:** `apps/cockpit/src/components/TerminalPane.tsx` (missing `term.parser.registerOscHandler(52, ...)`).
   - **What happens:** Claude Code, Gemini CLI, Codex CLI, tmux, and neovim use `OSC 52` (`\x1b]52;c;<base64>\x07`) to copy code blocks or responses directly to the host clipboard (for example via `/copy`). Without an OSC 52 handler wired to the native clipboard, those commands silently fail inside Tony The Cat.

7. **No terminal context menu or right-click copy/paste**
   - **Where:** `apps/cockpit/src/components/TerminalPane.tsx:402-406`.
   - **What happens:** Right-clicking a terminal or AI agent pane exposes the raw webview menu (or broken browser copy/paste) instead of a terminal-aware menu (`Copy`, `Paste`, `Select All`, `Clear`). Users trying to copy from one pane and paste into another with the mouse have no reliable path.

8. **AI agent mouse reporting blocks normal click-drag text selection**
   - **Where:** Fullscreen TUI agents (Claude Code, Gemini CLI, Codex CLI) enable xterm mouse tracking (`DECSET 1000/1002/1003/1006`).
   - **What happens:** Dragging the mouse sends mouse events to the TUI instead of selecting text in xterm.js. Holding `Shift` while dragging forces local selection in xterm.js, but there is no visual hint, no `macOptionClickForcesSelection`, and no quick toggle or context-menu fallback.

### P2 (Medium): Polish, safety, and cross-pane ergonomics

9. **No selection feedback or inactive-pane selection styling**
   - `TerminalPane.tsx:38-87` omits `selectionInactiveBackground`. When selecting text in Pane A and clicking Pane B, selection visibility/state is unclear, and copying gives no confirmation (nor optional clear-selection-on-copy).
10. **No multiline paste guard when bracketed paste is OFF**
    - In shells or prompts that do not enable bracketed paste (e.g. `cmd.exe`, raw `sh`, or some interactive prompts), pasting multi-line text executes every line immediately without warning.
11. **No image paste bridge for AI agents**
    - Copying a screenshot and pressing paste inside Claude Code / Gemini CLI / Codex fails because `readText()` only handles plain text. Native image clipboard detection (saving to a temp file or passing through the agent's expected paste trigger) is missing.
12. **Unchunked large pastes**
    - `bytesToBase64` concatenates one char at a time in JS and sends the whole paste in one `pty_write` IPC call, which can choke PTY input buffers (especially ConPTY on Windows) on large pastes.

---

## 3. Deep UX Research: How Copy-Paste Should Work

Based on primary behavior in **Windows Terminal**, **VS Code Integrated Terminal**, **Ghostty / Kitty / WezTerm**, and TUI coding agents (**Claude Code**, **Gemini CLI**, **Codex CLI**):

### 3.1 Platform-Adapted Shortcut Matrix

| Action | Linux (Default) | Windows (Default) | macOS (Default) | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **Copy (selection exists)** | `Ctrl+Shift+C`, `Ctrl+Insert` | `Ctrl+C`, `Ctrl+Shift+C`, `Ctrl+Insert` | `Cmd+C` | Never sends `SIGINT`. Optionally clears selection after copy. |
| **Copy (no selection)** | `Ctrl+Shift+C` = **no-op** | `Ctrl+Shift+C` = **no-op**; `Ctrl+C` = **`SIGINT`** | `Cmd+C` = **no-op** | Critical rule: `Ctrl+Shift+C` must NEVER fall through to `^C`. |
| **Interrupt (`SIGINT`)** | `Ctrl+C` (always) | `Ctrl+C` (when no selection) | `Ctrl+C` (always) | Linux users expect `Ctrl+C` to always interrupt, even if stale text is highlighted. |
| **Paste** | `Ctrl+Shift+V`, `Shift+Insert` | `Ctrl+V`, `Ctrl+Shift+V`, `Shift+Insert` | `Cmd+V` | Always routes through `term.paste(text)` so bracketed paste and `\r` normalization work. |
| **Select All** | `Ctrl+Shift+A` (optional) | `Ctrl+Shift+A` (optional) | `Cmd+A` | Avoid bare `Ctrl+A` (start-of-line in bash/zsh/emacs/readline). |
| **Force Selection (TUI mouse mode)** | `Shift+Drag` | `Shift+Drag` | `Option+Drag` / `Shift+Drag` | Bypasses TUI mouse reporting in Claude/Gemini/Codex/vim/tmux. |

**Special case for `Ctrl+V` on Windows & AI Agents:**
- On Windows, `Ctrl+V` pasting text is the standard (Windows Terminal & VS Code).
- If the clipboard contains an **image** (no plain text) inside an AI agent pane, either:
  - Pass `Ctrl+V` through to the PTY when the agent handles clipboard images natively (e.g. Claude Code / Gemini CLI on Linux/macOS), or
  - Use the Rust backend to save the clipboard image to a temp PNG and paste its path / `@path` into the agent prompt (works reliably across Wayland and Windows where CLI tools often fail to read Wayland/Windows clipboards).
- For users who need literal `^V` (e.g. vim visual-block mode on Windows), `Ctrl+Shift+V` can be kept as paste and an optional setting ("Send `Ctrl+C`/`Ctrl+V` to shell" or "Linux-style shortcuts") lets power users override.

### 3.2 Mouse & Cross-Pane Workflows (Terminal <-> Agent <-> Editor <-> Browser)

1. **Cross-pane copy and paste must be frictionless:**
   - **Copy from Pane A -> Paste into Pane B:**
     - Selecting in Pane A and pressing the copy shortcut (or right-click -> Copy) writes to the **OS system clipboard** via Rust (`tauri-plugin-clipboard-manager`). Because it uses the real OS clipboard, copying works identically between:
       - Terminal -> Terminal
       - AI Agent -> Terminal
       - Terminal -> AI Agent
       - AI Agent -> AI Agent
       - Any Pane <-> Browser Pane / Text Editor / External OS apps
     - Clicking Pane B focuses Pane B's xterm instance without losing clipboard contents, and pressing Paste (or right-click -> Paste) pastes via `term.paste(text)`.
2. **Right-click behavior:**
   - Default to a clean, native-feeling **custom terminal context menu** (`Copy`, `Paste`, `Select All`, `Clear Terminal`) with shortcut hints next to each item.
   - Disable `Copy` when no text is selected.
   - Support an optional setting for Windows-Terminal-style **Right-Click Copy/Paste** (right-click copies if text is selected, otherwise pastes immediately).
3. **Linux Primary Selection (Middle-Click Paste) & Copy-on-Select:**
   - On Linux, many terminal users expect **middle-click** to paste the PRIMARY selection (or last selected text). Supporting optional `copyOnSelect` (default off, or configurable) and Linux PRIMARY selection makes Linux UX feel native.
4. **Selection & Copy Feedback:**
   - Show a subtle, non-intrusive toast or brief header indicator ("Copied") when copying via shortcut, context menu, or OSC 52.
   - Set `selectionInactiveBackground` so text selected in an unfocused pane stays visibly distinct from the focused pane.
   - Clear selection after explicit copy (configurable, standard in Windows Terminal) so accidental second presses or visual clutter don't linger.
5. **TUI / AI Agent Ergonomics:**
   - **OSC 52 write support** (enabled by default, with a reasonable size cap, e.g. 1-4 MiB, and **OSC 52 read disabled** for security so untrusted terminal output cannot silently exfiltrate the user's clipboard). This makes `/copy` in Claude Code, Gemini CLI, and Codex CLI work out of the box.
   - **Mouse-mode hint:** When `term.modes.mouseTrackingMode !== "none"` and the user attempts to select or opens the context menu, show a subtle hint: *"Hold Shift while dragging to select text"*.
   - **Multiline paste safety:** When pasting text containing `\n` and `term.modes.bracketedPasteMode === false`, show a compact confirmation modal ("Paste N lines into terminal? Bracketed paste is off, so lines will execute immediately.") with Paste / Cancel actions. When `bracketedPasteMode === true` (normal in modern shells and AI agents), paste immediately without nagging.

---

## 4. Gap Analysis (Current vs Target)

| Capability | Current State | Target State |
| :--- | :--- | :--- |
| **Clipboard transport** | `navigator.clipboard` only (fails silently on WebKitGTK/Wayland) | Native Rust via `tauri-plugin-clipboard-manager` (`arboard` + `wayland-data-control`), with Web API fallback for tests/browser |
| **Paste pipeline** | Raw `api.ptyWrite(b64)` (breaks bracketed paste & CRLF) | `term.paste(text)` with chunked `ptyWrite` for large payloads |
| **`Ctrl+Shift+C` empty selection** | Falls through and sends `SIGINT` (kills terminal/agent) | Always consumed (no-op when selection is empty) |
| **OS-aware shortcuts** | Hardcoded Linux `Ctrl+Shift+C/V` only | OS-aware profile: Linux (`Ctrl+Shift+C/V`, `Ctrl+C` = SIGINT), Windows (smart `Ctrl+C`, `Ctrl+V`, `Ctrl+Shift+C/V`), macOS (`Cmd+C/V`), plus `Ctrl+Insert`/`Shift+Insert` |
| **Double-paste protection** | Uncoordinated keydown + textarea paste | Single unified paste pipeline; suppress duplicate browser paste events |
| **OSC 52 (`/copy` in AI agents)** | Not supported | Supported for write (`52;c;<b64>`) with size cap; read blocked for security |
| **Context menu / Mouse** | Raw webview context menu | Custom terminal context menu (`Copy`, `Paste`, `Select All`, `Clear`) + Shift-drag hint in mouse mode |
| **Multiline paste safety** | None | Warning dialog only when `bracketedPasteMode` is off and paste has newlines |
| **Image paste into AI agents** | None | Detect clipboard image on paste in agent panes and bridge via temp file or passthrough |
| **Automated tests** | 0 clipboard tests | Unit + integration tests for every OS profile, bracketed paste, empty-selection safety, OSC 52, and cross-pane copy-paste |

---

## 5. Recommended Implementation Plan (Phased)

### Phase 1: Core Reliability & Correctness (P0)
1. **Add native Tauri clipboard backend:**
   - Add `tauri-plugin-clipboard-manager = "2"` to `apps/cockpit/src-tauri/Cargo.toml`, register `.plugin(tauri_plugin_clipboard_manager::init())` in `apps/cockpit/src-tauri/src/lib.rs`, add `@tauri-apps/plugin-clipboard-manager` to `apps/cockpit/package.json`, and allow `clipboard-manager:allow-read-text` + `clipboard-manager:allow-write-text` in `apps/cockpit/src-tauri/capabilities/default.json`.
   - Create a small, deep frontend clipboard module (`apps/cockpit/src/lib/clipboard.ts`) that uses Tauri's native clipboard first and falls back to `navigator.clipboard`, with clear error reporting instead of silent `.catch(() => {})`.
2. **Fix paste pipeline to use `term.paste()`:**
   - Replace direct `api.ptyWrite` in paste handlers with `term.paste(text)` so bracketed paste (`\x1b[200~...\x1b[201~`) and `\r\n -> \r` normalization work automatically in shells and AI agents.
   - Chunk large `onData` writes (e.g. 4-8 KiB chunks) so huge pastes do not stall or corrupt ConPTY/PTY buffers.
3. **Fix `Ctrl+Shift+C` kill bug & unify event handling:**
   - Always `ev.preventDefault()` and return `false` for `Ctrl+Shift+C` even when `term.getSelection()` is empty.
   - Guard against double-paste by intercepting the native `paste` event on `term.textarea` (or routing all paste triggers through one function).

### Phase 2: Platform Adaptation & AI Agent Parity (P1)
4. **OS-aware keybinding layer:**
   - Detect platform (`linux` | `windows` | `macos`) via Tauri/navigator helper.
   - Implement the OS shortcut matrix from Section 3.1 (including smart `Ctrl+C` and `Ctrl+V` on Windows, strict `Ctrl+C` = `SIGINT` on Linux, `Cmd+C/V` on macOS, and `Ctrl+Insert`/`Shift+Insert` everywhere).
5. **Enable OSC 52 write handler:**
   - Register `term.parser.registerOscHandler(52, ...)` to decode base64 payloads (capped at e.g. 2 MiB), write to the native clipboard, and show a subtle "Copied" feedback indicator. Reject OSC 52 read queries (`?`) for security.
6. **Custom terminal context menu:**
   - Replace the raw webview context menu on `TerminalPane` with a themed menu: `Copy` (with OS shortcut hint), `Paste`, `Select All`, `Clear`, plus a subtle `Shift+Drag to select` hint when `term.modes.mouseTrackingMode !== "none"`.
7. **Visual polish:**
   - Add `selectionInactiveBackground` to `xtermTheme()`.

### Phase 3: Safety & Power-User UX (P2)
8. **Multiline paste confirmation** when `!term.modes.bracketedPasteMode` and clipboard contains `\n`.
9. **AI agent image paste bridge** (read clipboard image via `tauri-plugin-clipboard-manager` when `readText()` is empty in an agent pane, write to a temp PNG in the app cache dir with capped cleanup, and paste the path into the agent prompt).
10. **User preferences** (optional): copy-on-select, right-click copy/paste mode, and Linux-vs-Windows `Ctrl+C`/`Ctrl+V` override.

### Memory & Testing Checklist (per `docs/memory-guideline.md`)
- Clipboard operations hold no long-lived per-pane buffers; any temp images written for Phase 3 image paste must live in a capped cache directory and be pruned on startup/cleanup.
- Add Vitest coverage in `TerminalPane.test.tsx` (and a dedicated `clipboard.test.ts`) for:
  - `Ctrl+Shift+C` with empty selection does NOT emit `0x03` (`SIGINT`).
  - Windows `Ctrl+C` copies when selected and sends `SIGINT` when unselected; Linux `Ctrl+C` always sends `SIGINT`.
  - Paste calls `term.paste(text)` (verifying bracketed paste wrapping when enabled) and never double-pastes.
  - OSC 52 writes to clipboard and ignores read (`?`) requests.
  - Cross-pane flow: copy from Pane A, focus Pane B, paste into Pane B.
