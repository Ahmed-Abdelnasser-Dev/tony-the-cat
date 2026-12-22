# Shortcuts, Ctrl+Tab and Defocus Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Agents receive their own keys, Ctrl+Tab works from anywhere, clicking outside the Panes gives the Cockpit the keyboard, and every shortcut can be changed or turned off.

**Architecture:** `lib/shortcuts.ts` becomes the only place that knows actions, keys and labels, with a small store around it for user changes. Native key handlers on each browser webview replace the injected page script and consume only the keys the UI sends them. `App.tsx` holds one explicit keyboard owner, `"pane"` or `"cockpit"`.

**Tech Stack:** React, xterm.js, Vitest, Tauri 2, webview2-com 0.39, gtk 0.18, webkit2gtk 2.0.

**Spec:** `docs/superpowers/specs/2026-12-22-shortcuts-and-ctrl-tab-design.md`

**Order:** after `2026-12-22-data-safety-and-freezes.md`, on the same branch.

## Global Constraints

- Default keys exactly as in the spec's table; Settings layout and rules exactly as in its Settings section.
- With the main switch off, every key goes to whatever is focused, including Ctrl+Tab.
- Settings stays reachable with the mouse at all times.
- No per-agent key lists. Browser Pane toolbar keys (tab, zoom, find) are unchanged.
- Never log or store typed text.
- Commits end with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`. No push without the user's go-ahead.
- Commands: `./node_modules/.bin/vitest run <file>` from `apps/cockpit`; `cargo test -p tony-the-cat-desktop` from the repo root.

## Review Focus

- AltGr on European keyboards reports Ctrl+Alt: typing `@` or `€` must not trigger a shortcut (Tasks 1, 4).
- Non-Latin layouts (such as Arabic): Ctrl+K must still work by key position (Tasks 1, 4).
- The switcher moved to a key without modifiers (F8): there is no release to wait for, so it switches at once (Task 2).
- Choosing "Focus Pane" in the palette while the Cockpit has the keyboard: the Pane gets it, not the state from before (Task 5).
- A web page holding the keyboard when its tab closes or sleeps: shortcuts still work (Task 5).

---

### Task 1: The shortcut module

**Files:**
- Modify: `apps/cockpit/src/lib/shortcuts.ts`
- Create: `apps/cockpit/src/lib/shortcutStore.ts`
- Test: `apps/cockpit/src/lib/shortcuts.test.ts`, `apps/cockpit/src/lib/shortcutStore.test.ts`

**Interfaces:**
- Produces, `shortcuts.ts` (keeps `GlobalShortcutAction`, `PaneDirection`, `BrowserShortcutPayload`):

```ts
export type ShortcutId =
  | "palette" | "sidebar" | "workspace-next" | "workspace-prev" | "workspace-jump"
  | "pane-direction" | "pane-next" | "pane-prev" | "usage" | "focus-layout";
export type ShortcutSlot = "everywhere" | "outsideTerminal";
/** Groups use code "Digits" or "Arrows"; only their modifiers can change. */
export interface Chord { ctrl: boolean; alt: boolean; shift: boolean; meta: boolean; code: string; key: string }
export interface Binding { everywhere: Chord | null; outsideTerminal: Chord | null }
export interface ShortcutConfig { enabled: boolean; bindings: Record<ShortcutId, Binding> }
export const DEFAULT_SHORTCUTS: ShortcutConfig;
export function chordFromEvent(e: KeyEventLike): Chord | null; // null for a lone modifier
export function matchesChord(e: KeyEventLike, chord: Chord): boolean;
export function classifyShortcut(e: KeyEventLike, config: ShortcutConfig, terminalFocused: boolean): GlobalShortcutAction | null;
export function checkChord(chord: Chord): "ok" | "needs-modifier" | "terminal-key";
export function findConflict(config: ShortcutConfig, chord: Chord, self: { id: ShortcutId; slot: ShortcutSlot }): ShortcutId | null;
export function formatChord(chord: Chord): string; // "Ctrl+Shift+P"
export function shortcutLabel(config: ShortcutConfig, id: ShortcutId): string | null; // the short key when set, else the everywhere key
export function activeChords(config: ShortcutConfig): Chord[]; // groups expanded; [] when disabled
```

- Produces, `shortcutStore.ts`: `getShortcutConfig()`, `setBinding(id, slot, chord: Chord | null)`, `resetShortcut(id)`, `resetAllShortcuts()`, `setShortcutsEnabled(on: boolean)`, `setShortcutRecording(on: boolean)`, `isShortcutRecording()`, `subscribeShortcuts(fn): () => void`, hook `useShortcutConfig()`. Storage key `tony-shortcuts`, holding changes only.

- [ ] **Step 1:** Write failing tests:
  - Every row of the spec's defaults table maps to its action.
  - Ctrl+K and Ctrl+B return `null` with `terminalFocused`, and their actions without it; Ctrl+Shift+P and Ctrl+Shift+B work in both.
  - With `enabled: false`, everything returns `null`, Ctrl+Tab included.
  - `{ key: "ن", code: "KeyK", ctrlKey: true }` opens the palette. An event with `getModifierState("AltGraph")` true returns `null`.
  - On a layout where the K key is elsewhere, `{ key: "k", code: "KeyV" }` matches and `{ key: "t", code: "KeyK" }` does not.
  - `checkChord`: `K` alone needs a modifier; `F8` is ok; Ctrl+C, Ctrl+V, Ctrl+Shift+C/V/A, Ctrl+Insert and Shift+Insert are terminal keys.
  - `findConflict` finds a key used by a group (Ctrl+Alt+3 is `workspace-jump`).
  - Store: only changes are saved; bad JSON, unknown ids and malformed keys fall back to defaults; while recording, `classifyShortcut` is not consulted by callers because `getShortcutConfig().enabled` reads `false`.
- [ ] **Step 2:** Run both files. Expected: fail.
- [ ] **Step 3:** Implement. Matching rule: when `e.key` is a printable ASCII character, compare characters (letters ignoring case); otherwise compare `code`. For bracket and digit keys accept either. Keep `classifyGlobalShortcut` until Task 2 removes its last caller.
- [ ] **Step 4:** Rerun. Expected: pass. Commit: `feat(shortcuts): one configurable shortcut module`

### Task 2: Use it everywhere, and fix the switcher race

**Files:**
- Modify: `apps/cockpit/src/App.tsx`, `src/components/TerminalPane.tsx`, `TopBar.tsx`, `LayoutPicker.tsx`, `CockpitCanvas.tsx` (hints)
- Test: `src/App.test.tsx`, `src/components/TerminalPane.test.tsx`

**Interfaces:**
- Consumes: Task 1.
- Produces: `data-terminal-pane="true"` on `TerminalPane`'s root; `isTerminalFocused(): boolean` in `shortcuts.ts` (`document.activeElement` is inside such an element); `updateSwitcher(next)` in `App.tsx`, the only writer of the switcher ref and state.

- [ ] **Step 1:** Write failing tests:
  - A forwarded Ctrl+Tab keydown and Ctrl keyup inside one `act`, with no render between: the switcher is closed and `api.switchWorkspace` was called once.
  - Two keydowns in one `act`, then the release: the third Workspace in recent order is chosen.
  - A release arriving from both the web page and the window commits once.
  - A window `blur` within 300 ms of a forwarded keydown does not cancel; a later one does.
  - With the switcher on Ctrl+Alt+N, releasing Alt commits. On F8, it switches at once with no overlay.
  - Ctrl+K with a terminal focused leaves the palette closed, and xterm's key handler returns `true`; with the sidebar focused, it opens.
  - After changing the palette key, the top bar shows the new one; when off, it shows none.
- [ ] **Step 2:** Run both files. Expected: fail.
- [ ] **Step 3:** Implement. `updateSwitcher` sets the ref, then the state; delete the assignment during render. Store the modifiers to wait for in the switcher state. All hints use `shortcutLabel`. Remove `classifyGlobalShortcut` and `isGlobalShortcutChord`.
- [ ] **Step 4:** Run the full Vitest suite and `tsc --noEmit`. Expected: pass. Commit: `fix(shortcuts): agents get their keys and fast Ctrl+Tab always switches`

### Task 3: Settings

**Files:**
- Create: `apps/cockpit/src/components/ShortcutSettings.tsx`, `ShortcutSettings.test.tsx`
- Modify: `src/components/Overlays.tsx` (`SettingsModal`: width 560px, scrolls inside `max-h-[80vh]`), `src/lib/dialogFocus.ts`

**Interfaces:**
- Consumes: Task 1's store. Produces: `<ShortcutSettings />`, no props.

- [ ] **Step 1:** Write failing tests:
  - Click a key, press Ctrl+Alt+P: it is stored and shown. No shortcut fires while recording.
  - Esc while recording cancels it and Settings stays open; `useDialogFocus` ignores keys while `isShortcutRecording()`.
  - `x` shows `Off` with a `Reset` button; `Reset all` restores the defaults.
  - A used key shows "Already used by Toggle sidebar." with `Move it here` and `Cancel`; moving turns the other one off.
  - A refused key shows "Add Ctrl, Alt or Meta." or "The terminal uses this key.", and recording continues.
  - Ctrl+letter in the "everywhere" slot is accepted with "Agents will no longer receive this key."
  - For the two groups, only modifiers are recorded: pressing Ctrl+Shift+4 stores `Ctrl+Shift+1-9`.
  - The main switch turns everything off and on without losing changes.
  - Closing Settings while recording ends the recording.
- [ ] **Step 2:** Run the file. Expected: fail. Implement, then rerun. Expected: pass.
- [ ] **Step 3:** Commit: `feat(settings): change or turn off shortcuts`

### Task 4: Native keys in web pages

**Files:**
- Create: `apps/cockpit/src-tauri/src/browser_keys.rs` (tests inside)
- Modify: `src-tauri/src/browser.rs`, `src-tauri/src/lib.rs`, `apps/cockpit/src/types.ts`, `apps/cockpit/src/App.tsx`

**Interfaces:**
- Consumes: `activeChords`, `subscribeShortcuts`.
- Produces:
  - `struct NativeChord { ctrl, alt, shift, meta: bool, code: String, key: String }`; managed state `ActiveKeys`; command `browser_set_shortcut_keys(keys: Vec<NativeChord>)`, refusing more than 64 keys or names over 64 characters; `api.browserSetShortcutKeys(chords)`
  - `struct KeyPress { ctrl, alt, shift, meta, alt_graph, repeat: bool, code: String, key: String }`
  - `matches(keys: &[NativeChord], press: &KeyPress) -> bool`, the same rule as `matchesChord`
  - `code_from_vk(vk: u32) -> Option<&'static str>` and `code_from_evdev(keycode: u16) -> Option<&'static str>` (GTK hardware keycode minus 8)
  - Event `browser-focused` with `{ pane_id: String, tab_id: String }`; `api.onBrowserFocused(fn)`
  - The existing `browser-shortcut` event and payload, unchanged

- [ ] **Step 1:** Write failing Rust tests:
  - Both code tables cover A-Z, 0-9, F1-F12, arrows, Tab, brackets, Insert, Home, End, and left and right modifiers.
  - `matches` gives the same results as Task 1's cases for Ctrl+K, a non-Latin layout, AltGr, a wrong modifier and an empty list.
  - The command refuses 65 keys.
- [ ] **Step 2:** Run `cargo test -p tony-the-cat-desktop --lib browser_keys`. Expected: fail. Implement the shared part and rerun. Expected: pass.
- [ ] **Step 3:** Linux, in `linux_hooks::attach`: `connect_key_press_event` returns `Propagation::Stop` for a match; `connect_key_release_event` forwards modifier releases after a forwarded press; `connect_focus_in_event` emits `browser-focused`.
- [ ] **Step 4:** Windows, in `win_hooks::attach`: `add_AcceleratorKeyPressed` with `SetHandled(true)` for a match, reading modifiers with `GetKeyState` (right Alt together with Ctrl counts as AltGr) and repeat from `PhysicalKeyStatus`; forward modifier key-ups as on Linux; `add_GotFocus` emits `browser-focused`.
- [ ] **Step 5:** On both, move focus to the main webview through `run_on_main_thread`, not inside the key callback. Remove the shortcut part of `INITIALIZATION_SCRIPT`, `WebMessage::Shortcut` and its test; favicon and find messages stay.
- [ ] **Step 6:** The UI sends `activeChords` at startup and on every store change; `[]` while recording. Add an `App.test.tsx` test for each.
- [ ] **Step 7:** Diagnostics for the unexplained Windows failure: with `TONY_KEY_LOG=1`, append each matched shortcut's steps (`seen`, `sent`, `focus moved`) from Rust to `key-log.txt` in the config folder, stopping at 256 KB. Matched shortcuts only. Test the cap, and that an unmatched key writes nothing.
- [ ] **Step 8:** Run both suites. Expected: pass. Run the app on Linux and check Ctrl+Tab by quick tap and by hold, on a normal page, a page still loading and a failed page. Commit: `fix(browser): catch shortcuts natively in web pages`

Windows code compiles only in CI, so this task is not done until that job passes.

### Task 5: Defocus

**Files:**
- Create: `apps/cockpit/src/lib/keyboardOwner.ts`, `keyboardOwner.test.ts`
- Modify: `src/App.tsx`, `src/components/CockpitCanvas.tsx`, `TerminalPane.tsx`, `BrowserPane.tsx`, `src/types.ts`, `src-tauri/src/browser.rs`, `src-tauri/src/lib.rs`
- Test: `src/App.test.tsx`, `TerminalPane.test.tsx`, `BrowserPane.test.tsx`

**Interfaces:**
- Consumes: `onBrowserFocused` from Task 4.
- Produces:
  - `type KeyboardOwner = "pane" | "cockpit"`; `ownerForPointer(target: Element): KeyboardOwner | null`. Inside `[data-pane-id]` gives `"pane"`; dialogs, menus (`[data-cockpit-overlay]`), dividers and resize handles give `null`; anything else gives `"cockpit"`.
  - In `App.tsx`: `givePaneKeyboard()`, `giveCockpitKeyboard()`, `restoreKeyboard()` (gives it to the current owner), and a hidden `tabIndex={-1}` element that takes DOM focus for the Cockpit.
  - `CockpitCanvas` prop `keyboardInPanes: boolean`; a Pane is `focused` only when it is true, including a lone Pane.
  - Commands `focus_cockpit()` and `browser_focus(pane_id, tab_id)`, with `api.focusCockpit()` and `api.browserFocus(paneId, tabId)`.

- [ ] **Step 1:** Write failing tests:
  - Clicking the top bar, sidebar, status bar and the gap around the Panes each blurs the terminal, removes the highlight and calls `focusCockpit`; Ctrl+K then opens the palette. Repeat with one Pane.
  - Dragging a divider or using a menu does not change the owner.
  - Clicking the sidebar filter keeps the caret in it.
  - Clicking the Pane body, the header of the last Pane, or pressing Esc gives the terminal focus. Esc with a menu or dialog open only closes that.
  - New output, a telemetry update and a late `focusPane` reply leave the Cockpit as owner.
  - Opening a Pane, choosing one in the sidebar or palette, a move-between-Panes shortcut and switching Workspace each give that Pane the keyboard, also when a closing palette would restore the earlier focus.
  - Closing Settings opened from the sidebar leaves the Cockpit as owner; closing the palette opened from a web page returns to the page.
  - After a mouse click on a top bar button without a menu, Space does not press it again. Keyboard activation keeps its focus.
  - `browser-focused` makes that web Pane current and the owner `"pane"`.
  - A web Pane receiving the keyboard calls `browserFocus` when a page is showing, and focuses the address bar on an empty or failed tab.
  - A `browser_tab_slept` or tab close on the focused page calls `focusCockpit`.
- [ ] **Step 2:** Run the four test files. Expected: fail.
- [ ] **Step 3:** Implement with one capture-phase `mousedown` listener in `App.tsx`. `TerminalPane` blurs xterm when `focused` turns false. Every dialog's `onFallbackFocus`, and cancelling the switcher, use `restoreKeyboard`.
- [ ] **Step 4:** Run the full suites and `tsc --noEmit`. Expected: pass. In the running app on Linux, click each bar while a web page has the keyboard and check that Ctrl+K opens the palette. Commit: `feat(cockpit): clicking outside Panes gives the Cockpit the keyboard`

### Task 6: Documentation and final check

- [ ] **Step 1:** Replace the README shortcut list with the spec's table plus Ctrl+S; mention Settings and clicking outside the Panes. In ADR 0005, replace line 16 with the native key handling. Add "Keyboard owner" to `GLOSSARY.md`.
- [ ] **Step 2:** Add the spec's hand tests to `docs/windows-test-checklist.md`, including how to turn on `TONY_KEY_LOG`, plus a fresh check of typing AltGr characters.
- [ ] **Step 3:** Run at the same time: `cargo test --workspace`, `cargo clippy --workspace`, the full Vitest suite, `tsc --noEmit` and a frontend build. Expected: all pass.
- [ ] **Step 4:** Commit: `docs: shortcuts, defocus and Windows checks`

Ctrl+Tab on Windows is reported as fixed only after the user has run the checklist on a CI build.

**Memory statement for the PR:** as in the spec's Memory section, plus the optional key log, capped at 256 KB and off by default.
