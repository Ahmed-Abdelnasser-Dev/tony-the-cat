# Windows Manual Test Checklist

Run this on the dual-boot Windows 11 against a CI-built artifact. Tick each item and use the `Notes:` line for anything that failed or looked odd (error text, screenshot name, what you expected).

## Where to get the build

1. Open the `release.yml` run: https://github.com/Ahmed-Abdelnasser-Dev/tony-the-cat/actions/runs/46413611419
2. Download the artifact `tony-the-cat-windows` and unzip it. It contains `TonyTheCat_<version>_x64-setup.exe` and `TonyTheCat_<version>_x64_portable.zip`.
3. The binaries are unsigned. If SmartScreen blocks the first run, click **More info**, then **Run anyway**.

## Installer

- [ ] The installer runs with no UAC (administrator) prompt and adds a Start menu entry.
  Notes:
- [ ] The app launches with no console window.
  Notes:

## Terminal and Panes

- [ ] A new terminal **Pane** opens PowerShell and `echo $PSVersionTable.PSVersion` renders.
  Notes:
- [ ] Resizing the window reflows the terminal.
  Notes:
- [ ] Agent **Pane**: if an npm-installed agent CLI (for example `claude`) is present, it is found and starts.
  Notes:
- [ ] With no agent CLI installed, an agent **Pane** opens PowerShell showing the yellow "CLI not found on PATH" notice.
  Notes:

- [ ] Close an idle terminal **Pane**: no "process running" confirmation.
  Notes:
- [ ] In a terminal **Pane** run `ping -t 127.0.0.1`, then close the **Pane**: the confirmation appears.
  Notes:

## File explorer

- [ ] The file explorer goes to `C:\Users`, then up to `C:\`, and stops there.
  Notes:

## System monitor

- [ ] The system monitor shows nonzero CPU and RAM, and the real GPU if you have an NVIDIA card. (The process list may be empty on the first sample and fills on the next poll.)
  Notes:
- [ ] Watch 30 seconds of telemetry: no console windows flash.
  Notes:

## Webpage preview and links

- [ ] The webpage preview loads `https://example.com`.
  Notes:
- [ ] "Open externally" on `https://example.com/?a=1&b=2` opens the browser on exactly that URL.
  Notes:
- [ ] After opening a URL externally, no `cmd` or PowerShell window flashes.
  Notes:

## Speed and memory

- [ ] In PowerShell run `1..200000 | % { "line $_" }`: it stays smooth, Ctrl+C stops it at once, and the last lines are in order.
  Notes:
- [ ] Open six pages in one Webpage **Pane** and visit each. After about 40 seconds only the visible page and three others are still loaded; the rest are dimmed and load again when opened.
  Notes:
- [ ] Type in a form on one page, open five others and wait 40 seconds: go back, and the text is still there.
  Notes:
- [ ] Play a video with sound in one page, open five others and wait 40 seconds: the sound goes on.
  Notes:
- [ ] Open Search over a page and leave it open for a minute, then close it: the page is back at once and did not reload.
  Notes:

## Integrations

- [ ] If Neovim or micro is installed, launching it from "Open in another app" opens it in a visible console window.
  Notes:

## Large pastes and safe saving

- [ ] In a PowerShell **Pane**, run `Start-Sleep 60` and paste about 1 MB of text. The window keeps responding, and closing the **Pane** works while the paste is stuck.
  Notes:
- [ ] Open a file with Windows line endings in the Text Editor, edit one line and save. Only that line shows as changed in `git diff`.
  Notes:

## Shortcuts and keyboard owner

Before starting, turn on the key log. It records only Tony's own shortcuts, never what you type. In PowerShell, set `$env:TONY_KEY_LOG = "1"`, then start the portable `tony-the-cat.exe` from the same window. If a check below fails, attach `%APPDATA%\tony-the-cat\key-log.txt` and note the time.

Have three **Workspaces**, one with a Webpage **Pane**. Click inside the page before each check.

- [ ] Tap Ctrl+Tab quickly, ten times: it switches **Workspace** every time.
  Notes:
- [ ] Hold Ctrl and press Tab twice: the list stays open and moves; releasing Ctrl opens the chosen **Workspace**. Ctrl+Shift+Tab moves backwards. Esc closes the list without switching.
  Notes:
- [ ] Ctrl+Tab also works while a page is still loading, on a page that failed to load, and on a page that was put to sleep and opened again.
  Notes:
- [ ] Click the top bar, the projects and the list in turn. Each time Ctrl+K opens Search, and Esc then returns to the page.
  Notes:
- [ ] In an agent **Pane**, Ctrl+K and Ctrl+B reach the agent. Ctrl+Shift+P opens Search.
  Notes:
- [ ] In Settings, change a shortcut, use it from inside a page, turn all shortcuts off, then reset them.
  Notes:
- [ ] On a keyboard layout with AltGr, type its characters (for example `@`, `{`, `[`, `\`) in a terminal, the editor and a web page. They all arrive, and no shortcut runs.
  Notes:

## Copy, paste and right-click

- [ ] Drag over text in an agent **Pane** and release: "Copied" appears, and it pastes elsewhere. A single click still reaches the agent.
  Notes:
- [ ] Take a screenshot with Snipping Tool and press Ctrl+V in an agent **Pane**: the agent attaches the picture, or its path appears in the prompt. Repeat in every agent you use.
  Notes:
- [ ] Copy a file in Explorer and press Ctrl+V in PowerShell: its path appears, in quotes when it has spaces. Dropping the file on the **Pane** does the same, also with display scaling above 100%.
  Notes:
- [ ] Select text in PowerShell and press Ctrl+C: it is copied and the selection clears. Pressing Ctrl+C again interrupts.
  Notes:
- [ ] Right-click in a terminal, an agent, the editor, the address field, a file, a **Workspace** and a web page: each shows its own menu, and Copy and Paste work.
  Notes:

## Look and cat

- [ ] In both themes, text is sharp and easy to read in the rail, the list, a terminal, Settings and Usage, also with display scaling at 150%.
  Notes:
- [ ] Make the window as small as it goes: every button in the top bar, **+** and the cat can still be reached.
  Notes:
- [ ] The taskbar, the Start menu and Alt+Tab show the brown cat.
  Notes:
- [ ] Start Claude Code in one project, switch to another, and let it ask for permission: the cat says who asks, and clicking takes you there. The mark goes away once you answer.
  Notes:
- [ ] A web page fills its session exactly, and moves out of the way of every menu, window and message.
  Notes:
- [ ] Choose each cat in Settings, close Tony and start it again: your choice is still there.
  Notes:

## Motion and text size

- [ ] Open a menu, a window, a new session and another project: each moves briefly. With **Animations** off in Settings they change at once, and a loading page still shows that it loads.
  Notes:
- [ ] In a terminal and in an agent, Ctrl+Plus, Ctrl+Minus and Ctrl+0 and the two buttons beside expand change the text size of that session only. In a web page the same keys zoom the page.
  Notes:
- [ ] Click the cat, then right-click him and give him a treat, while typing in a terminal: typing goes on there. **Cat sounds** in Settings turns his sounds off.
  Notes:
- [ ] Hide the sessions list and let something fail, such as opening a file that is gone: a small **Error** shows above the cat, and a web page beside it still scrolls. Clicking it shows the message.
  Notes:

## Portable

- [ ] The portable exe launches from `C:\Users\<you>\Downloads\Tony The Cat\` (a folder with spaces).
  Notes:

## Persistence and uninstall

- [ ] Create a **Workspace**, close the app, relaunch: the **Workspace** persists and `%APPDATA%\tony-the-cat\workspaces.toml` exists.
  Notes:
- [ ] Uninstalling from Settings > Apps removes the app.
  Notes:

## How to report results

Comment on draft PR #21 (https://github.com/Ahmed-Abdelnasser-Dev/tony-the-cat/pull/21) with the failing items and their notes, or open a new GitHub issue per failure. Include the Windows version (`winver`) and whether you used the installer or the portable zip.
