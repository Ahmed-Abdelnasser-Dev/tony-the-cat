# Clipboard, right-click menus and the last audit bugs

**Why:** copying by dragging, pasting screenshots and pasting paths work only sometimes in agents, and right-click ignores where the user is.

## Copy

- Releasing the mouse after selecting text in a terminal copies it. Settings can turn this off.
- Agents that track the mouse used to receive every drag. In **agent Panes** a drag now selects text and a click still goes to the agent. In **terminal Panes** the program keeps the drag (vim, tmux), and Shift+drag selects. Each Pane's right-click menu can switch this.
- On Windows, Ctrl+C with text selected copies once and clears the selection, so the next Ctrl+C interrupts.

## Paste

One native read decides what the clipboard holds, in this order:

| Clipboard | What the terminal receives |
|---|---|
| Copied files | Their paths, quoted where needed |
| Text | The text |
| A picture | The path of a PNG saved in the cache folder |

- Ctrl+V pastes in agent Panes on every system. In Linux terminal Panes it still reaches the program; Ctrl+Shift+V pastes.
- Files dropped on a terminal paste their paths.
- Escape characters are removed from pasted text, so it cannot end a bracketed paste early.
- Pictures: `tony-the-cat/pasted-images` in the cache folder, readable only by the user, at most 50 files, removed after 7 days.
- An empty or unreadable clipboard says so.

## Right-click

| Where | Menu |
|---|---|
| Terminal, agent | Copy, Paste, Select all, Clear (terminals only), drag switch when the program tracks the mouse |
| Text field, editor | Cut, Copy, Paste, Select all |
| File Explorer item | Open, Copy path, Copy relative path, Copy name, Show in file manager |
| File Explorer background | Copy folder path, Show in file manager, Refresh |
| Workspace in the sidebar | The existing Workspace actions |
| Pane header | Focus layout, Close |
| Web page | The browser's own menu, which knows links, pictures and fields |
| Elsewhere | Copy when text is selected, otherwise nothing |

Menus stay inside their Pane when they fit, so a web page beside them stays visible. Arrow keys, Enter and Esc work.

## Approaches considered

- **Pictures:** forwarding Ctrl+V lets each agent read the clipboard itself. That differs by agent, system and version, so a saved file's path was chosen.
- **Drags:** always selecting would break vim and tmux; always asking for Shift is what fails today.

## Audit bugs 11 to 14

- 11: output carries its session and byte position, so replayed output is neither repeated nor lost.
- 12: a sleeping Pane is recorded through `commitSnap`.
- 13: "Copied" appears only after the copy succeeded.
- 14: Neovim, Micro and kb open in an installed terminal emulator on Linux.

## Memory

No new Resource, loss class, sleep or wake change. A paste holds one decoded picture until it is saved. Each terminal keeps a few fixed-size values. Saved pictures use disk only and are capped.
