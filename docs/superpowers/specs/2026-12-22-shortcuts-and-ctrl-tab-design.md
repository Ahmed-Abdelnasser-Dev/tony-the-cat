# Shortcuts and Ctrl+Tab: Design

Date: 2026-12-22
Status: approved 2026-12-22
Piece 1 of 3 for the next version. Piece 2 is copy and paste, piece 3 is right-click menus; each gets its own design.

## Why

- Ctrl+Tab misbehaves when a Webpage **Pane** is open: intermittently on Linux, sometimes not at all on Windows.
- The Cockpit takes Ctrl+K and Ctrl+B everywhere, so agents never receive them. Example: Ctrl+K approves a subagent request in Antigravity CLI (`agy`).

## Goals

1. Ctrl+Tab and Ctrl+Shift+Tab work the same with focus in a web page, a terminal, an agent or the Cockpit UI, on Linux and Windows.
2. When a terminal or agent has keyboard focus, Ctrl+K and Ctrl+B reach it.
3. Clicking outside the **Panes** gives the keyboard to the Cockpit, so its shortcuts win over the agent's or the web page's.
4. Every Cockpit shortcut can be changed or turned off in Settings, and one switch turns them all off.

## Non-goals

- Per-agent lists of keys. They go stale as the tools change.
- Remapping keys inside the agents, or the terminal's own copy/paste keys (piece 2).
- Tab, zoom and find shortcuts inside the Webpage Pane toolbar.

## Must not happen

- A Workspace switcher left open after Ctrl is released.
- A shortcut pressed once acting twice.
- Keys typed after clicking outside the Panes still reaching an agent, a terminal or a web page.
- A user locked out: Settings always stays reachable with the mouse.

## What the user sees

### Default shortcuts

| Action | Works everywhere | Also works outside terminals and agents |
|---|---|---|
| Command palette | Ctrl+Shift+P | Ctrl+K |
| Toggle sidebar | Ctrl+Shift+B | Ctrl+B |
| Next / previous Workspace | Ctrl+Tab / Ctrl+Shift+Tab | |
| Jump to Workspace 1-9 | Ctrl+Alt+1-9 | |
| Focus Pane by direction | Ctrl+Alt+arrows | |
| Next / previous Pane | Ctrl+Alt+] / Ctrl+Alt+[ | |
| Tony usage | Ctrl+Alt+R | |
| Focus layout | Ctrl+Alt+F | |

"In a terminal or agent" means the keyboard focus is really in its input. Being the highlighted Pane is not enough.

### Clicking outside the Panes (defocus)

Clicking the top bar, sidebar, status bar, or the empty space around the Panes takes the keyboard away from the current Pane.

| | A Pane has the keyboard | The Cockpit has the keyboard |
|---|---|---|
| How you get there | Click anywhere in a Pane, its header included | Click anything outside the Panes |
| Ctrl+K, Ctrl+B in a terminal or agent Pane | Go to the agent | Open the palette, toggle the sidebar |
| Ordinary typing | Goes to the Pane | Goes nowhere, unless a text field such as the sidebar filter was clicked |
| Look | Pane border highlighted | No Pane highlighted, even when only one is open |

- The Cockpit remembers the last Pane. Clicking it, Esc, or a move-between-Panes shortcut gives the keyboard back.
- Actions that open or pick a Pane (New menu, a Pane in the sidebar, switching Workspace) give that Pane the keyboard.
- Closing a dialog or menu returns to the state before it opened.
- Space or Enter after clicking a top bar button does not press that button again.
- Programs keep running and printing as before. Only the keyboard moves.

### Settings

```
Keyboard shortcuts                      [ On ]   Reset all
----------------------------------------------------------
Command palette      [ Ctrl+Shift+P ]  [ Ctrl+K ]*    x
Toggle sidebar       [ Ctrl+Shift+B ]  [ Ctrl+B ]*    x
Next workspace       [ Ctrl+Tab ]                     x
Focus layout         [ Off ]                      Reset
...
* Goes to the agent when a terminal or agent is focused
```

- Click a key, then press the new one. Esc cancels. `x` turns that shortcut off.
- A shortcut needs Ctrl, Alt or Meta, except function keys. Terminal copy, paste and select-all keys are refused.
- If the key is already used, Settings names the other action and offers to move it.
- Choosing Ctrl+letter for the "everywhere" key is allowed, with a note that agents will no longer receive it.
- Jump to Workspace and focus by direction are changed as a group: only the modifier keys change.
- While a key is being recorded, no shortcut fires.
- With the main switch off, every key goes to whatever is focused, including Ctrl+Tab.
- Tooltips and palette hints show the current key, or nothing if it is off.

## Ctrl+Tab: what is wrong

- **Confirmed by a throwaway test:** `App.tsx` reads the switcher's open state from a ref that only updates on render. When a web page forwards Ctrl+Tab and the Ctrl release before that render, the release is dropped. The switcher stays open and no switch happens. This was tested at the React level, not yet in the running app.
- **Fragile by design:** keys are caught by a script injected into each page (`INITIALIZATION_SCRIPT` in `browser.rs`). It depends on the page having loaded and running our script.
- **Unproven:** why it can fail entirely on Windows. The plan must log each step there (key seen, message sent, focus moved, switcher opened) before claiming a fix.

## Approaches considered

### Catching keys while a web page is focused

1. **Native key hooks (chosen).** WebView2 `AcceleratorKeyPressed` on Windows, GTK key events on Linux. Works whatever the page is doing. Cost: separate code per OS, and Windows needs a real machine to test.
2. **Repair the injected script.** Smaller, but keeps the dependency on the page.
3. **System-wide hotkeys.** Would take Ctrl+Tab from other apps, and Wayland restricts them.

### Conflicts with agents

1. **Agent first, with editable shortcuts (chosen by the user).**
2. **Exceptions per agent.** Fewer changes, but goes stale and behaves differently between Panes.
3. **Editable shortcuts only.** Leaves the default conflict in place.

## How it fits together

- **One shortcut module** (`lib/shortcuts.ts`) owns the actions, defaults, user changes, matching and labels. Its matching takes the key event and whether a terminal has focus. `App.tsx`, `TerminalPane`, Settings and all hints use it.
- **Storage:** only changes from the defaults, in `localStorage` like the theme. Unreadable data falls back to defaults.
- **Native hooks:** the UI sends Rust the list of active keys at startup and on every change. A browser webview's hook consumes only those keys and sends the existing `browser-shortcut` event. The shortcut part of the injected script is removed; favicon handling stays.
- **Keyboard owner:** the Cockpit keeps one explicit value, "Pane" or "Cockpit", separate from `focused_pane_id` (which stays as the last Pane). Today there is no such value: a lone Pane always counts as focused, and clicking an already highlighted Pane returns early without giving it the keyboard. Moving to "Cockpit" removes DOM focus from the Pane and moves native focus from the browser webview to the main one. Background updates never take the keyboard back.
- **Switcher state** updates immediately when a key arrives, not on the next render. Releasing Ctrl commits exactly once, whether the release arrives from the web page or the main UI.
- **Focus handover** from the web page to the main UI must not count as the window losing focus, which would cancel the switcher.

## Memory

No new **Resource**. It holds one small settings object and one key list, both fixed in size, plus one native handler per browser webview that is released with it. Sleep, wake and loss classes do not change. A tab that wakes gets its handler when it is recreated.

## Testing

- **Unit:** matching with and without terminal focus, changed keys, turned-off keys, main switch off, duplicate keys, bad stored data.
- **App:** forwarded press and release before a render commits once; two quick Tabs move two steps; Ctrl+K reaches a focused terminal and opens the palette elsewhere.
- **Defocus:** clicking each bar gives the Cockpit the keyboard; typing then sends nothing to the terminal; Ctrl+K opens the palette; clicking the Pane body or header, or Esc, gives it back; one-Pane Workspaces behave the same; new output or a refresh does not take it back.
- **Rust:** key matching from native key codes and modifiers.
- **By hand, Linux and Windows:** quick tap, hold and cycle, Shift, Esc, and clicking each bar and then using shortcuts, on a normal page, a page still loading, a failed page and a woken tab. Windows steps go in `docs/windows-test-checklist.md`, for the user to run on a CI build.

## Documentation

- README shortcut table: it is already out of date (it lists Ctrl+Alt+[ / ] as Workspace keys; they move between Panes).
- ADR 0005: replace the note that shortcuts do not work while a web page is focused.

## Calls made here, not by the user

- Esc returns to the last Pane, and no Pane is highlighted while the Cockpit has the keyboard.
- The exact Settings layout and its rules for refused or duplicate keys.
- Storing changes in `localStorage`, so they do not sync between machines.
- Ctrl+K and Ctrl+B still belong to the Cockpit when a web page is focused.

## Left to the builder

- File layout beyond the shortcut module, wording of messages, and how native key codes are mapped.
