# Tony The Cat

A desktop **Cockpit** for developers who run several projects and AI agents at once: terminals, agents, web pages and files of every project in one window. Built with Tauri, React, TypeScript, xterm.js, and Rust, for Linux and Windows.

![A project with two agents and a terminal; Tony looks up because one agent asks for approval](docs/images/cockpit.png)

## Features

- **Projects at the side**: every **Workspace** has a tile in the rail, with an icon and color of your choice and a mark when one of its agents needs you, finished or failed. Drag to reorder, `F2` to rename, right-click for the rest. Projects are kept in `~/.config/tony-the-cat/workspaces.toml`.
- **Sessions beside them**: a list with one line on what each **Pane** of the open project is doing. Hide it with `Ctrl+Shift+B`.
- **A cat who tells you**: when an agent asks something, Tony looks up from his corner and says who it is; click to go there. Claude Code and Codex report this themselves. Choose your cat in Settings.
- **Search (`Ctrl+K`)**: projects, sessions of every project, and commands in one place.
- **Sessions**:
  - **Terminals and agents** (`Claude`, `Gemini`, `Codex`, `Ollama`, `OpenCode`), with a question before closing one that still runs, and a restart when one ends.
  - **Web pages** with tabs. A new tab lists what is running on this computer.
  - **Files**: list, details and grid views with thumbnails, and copy, move and trash with progress and Cancel.
  - **Text editor**: syntax colors, find and replace, and several cursors. Unsaved text survives a restart, and a file changed on disk never overwrites it.
  - **Previews** of pictures, video, audio, PDF, Markdown, CSV, spreadsheets, Word and PowerPoint, which follow changes on disk.
  - **System and containers**: processor, memory, graphics card, and Docker containers to start and stop.
- **Layouts** to choose or drag, eight color themes in dark and light, and **Usage**, which shows what each project costs in memory and lets you put it to sleep.

On screen a **Workspace** is called a project and a **Pane** a session.

## Keyboard Shortcuts

| Action | Works everywhere | Also works outside terminals and agents |
|---|---|---|
| Search | Ctrl+Shift+P | Ctrl+K |
| Show or hide the list | Ctrl+Shift+B | Ctrl+B |
| Next / previous **Workspace** | Ctrl+Tab / Ctrl+Shift+Tab | |
| Jump to **Workspace** 1-9 | Ctrl+Alt+1-9 | |
| Focus **Pane** by direction | Ctrl+Alt+arrows | |
| Next / previous **Pane** | Ctrl+Alt+] / Ctrl+Alt+[ | |
| Usage | Ctrl+Alt+R | |
| Show only this session | Ctrl+Alt+F | |

Change, turn off or reset these in **Settings > Shortcuts**. `Ctrl+S` (save in the Text Editor **Pane**) and `F2` (rename a **Workspace** in the rail) are fixed.

## Files and Editor Keys

These are fixed, and work in the **Pane** that has the keyboard.

| Where | Action | Keys |
|---|---|---|
| Files | Move / extend the choice | Arrows, Home, End, Page Up, Page Down / with Shift |
| Files | Choose all / choose or drop one | Ctrl+A / Ctrl+Space |
| Files | Go to a name | Type it |
| Files | Open / parent folder | Enter / Backspace |
| Files | Copy, cut, paste | Ctrl+C, Ctrl+X, Ctrl+V |
| Files | Rename / move to Trash | F2 / Delete |
| Editor | Save | Ctrl+S |
| Editor | Find / replace / next occurrence | Ctrl+F / Ctrl+H / Ctrl+D |
| Editor | Add a cursor / select a rectangle | Alt+click / Shift+Alt+drag |
| PDF | Find | Ctrl+F |
| PowerPoint, PDF | Previous / next page or slide | Left / Right |

## Copy and Paste

- **Copy:** select text with the mouse; it is copied when you release the button. Turn this off in **Settings**.
- **Paste:** `Ctrl+V` in agent **Panes** (and in every terminal on Windows), `Ctrl+Shift+V` everywhere. Copied files and screenshots arrive as a path, which agents that support pictures attach.
- **Drop** files on a terminal or agent to insert their paths.
- In terminal **Panes**, programs that use the mouse (vim, tmux) keep the drag: hold `Shift` to select, or right-click and choose **Drag selects text**.

In a terminal or agent **Pane**, keys in the last column go to the agent. Click anything outside the **Panes** (top bar, projects, list) to give the keyboard to the **Cockpit**; press Esc or click a **Pane** to go back.

## Install on Linux

Download from [Releases](https://github.com/Ahmed-Abdelnasser-Dev/tony-the-cat/releases/latest). Both need a 64-bit Intel or AMD computer and a system from 2024 or later (glibc 2.39: Ubuntu 24.04, Debian 13, Fedora 40, Arch).

- **Ubuntu and Debian:** `sudo apt install ./TonyTheCat_<version>_amd64.deb`
- **Others:** unpack `TonyTheCat_<version>_linux_x86_64.tar.gz` and run `./install.sh`. It installs for you only, in `~/.local`, and names what is missing: WebKitGTK 4.1 (Arch: `webkit2gtk-4.1`, Fedora: `webkit2gtk4.1`) and GTK 3. Run it again to update, or with `--remove` to take it out.

Some video and audio files also need the GStreamer "good" and "libav" plugins.

## Build & Run

Prerequisites: Node.js + `pnpm`, Rust toolchain, and Tauri system dependencies (`webkit2gtk-4.1`, `gtk3`).

```bash
cd apps/cockpit && pnpm install && pnpm build
cd ../..
cargo build --release -p tony-the-cat-desktop --features custom-protocol
./target/release/tony-the-cat-desktop
```

Install or update the program and its desktop entry (`Tony The Cat`). An open Tony keeps running the old version until you restart it:

```bash
install -Dm755 target/release/tony-the-cat-desktop ~/.local/bin/tony-the-cat-desktop
ln -sf ~/.local/bin/tony-the-cat-desktop ~/.local/bin/tony-the-cat
install -Dm644 assets/tony-the-cat.png ~/.local/share/icons/tony-the-cat.png
sed "s#^Exec=.*#Exec=$HOME/.local/bin/tony-the-cat#" assets/tony-the-cat.desktop > ~/.local/share/applications/tony-the-cat.desktop
```

### Blank window or crashes at the start (Linux, Wayland with NVIDIA)

Tony draws with the graphics card, and stops using it by himself after a start that fails. If the window stays blank anyway, close Tony and turn the card off by hand:

```bash
echo '{"choice": "off"}' > ~/.config/tony-the-cat/graphics.json
```

"Use the graphics card" in Settings turns it back on.

## Windows

Windows 10 22H2 or later and Windows 11 (x64) are supported. Two unsigned downloads are produced for each build:

- `TonyTheCat_<version>_x64-setup.exe`: per-user installer (NSIS). No administrator prompt; it adds a Start menu entry and can be removed from Settings > Apps. It installs the WebView2 runtime through Microsoft's bootstrapper if it is missing.
- `TonyTheCat_<version>_x64_portable.zip`: contains `tony-the-cat.exe`. Unzip anywhere and run it. Portable does not install WebView2, so it relies on the runtime that ships with Windows 11 and current Windows 10 updates; install the Evergreen WebView2 runtime from Microsoft if the window stays blank.

The binaries are not code signed, so Windows SmartScreen warns on first run. Click **More info**, then **Run anyway**.

New terminal **Panes** open PowerShell 7 if installed, else Windows PowerShell, else `cmd`. **Workspaces** are stored in `%APPDATA%\tony-the-cat\workspaces.toml`.

### Building the downloads

Builds run in GitHub Actions (`.github/workflows/release.yml`, which runs `scripts/package-windows.ps1` on Windows and `scripts/package-linux.sh` on Ubuntu 24.04):

- Manually: Actions > release > Run workflow, or `gh workflow run release.yml`. The run holds the files as `tony-the-cat-windows` and `tony-the-cat-linux`.
- Release: push a tag such as `git tag v0.1.0 && git push origin v0.1.0`. The workflow also creates a draft GitHub Release with all files attached; review and publish it by hand.

Step-by-step install, update, and uninstall instructions: `docs/windows-installer.md`. To test a build by hand, follow `docs/windows-test-checklist.md`.

## Verification

```bash
cd apps/cockpit && pnpm test -- --run && pnpm build
cargo test --workspace
cargo clippy --workspace --all-targets
```

## Project layout

| Folder | What it holds |
|---|---|
| `apps/cockpit/src` | The interface (React) |
| `apps/cockpit/src-tauri` | The app: windows, files, browser tabs, memory |
| `crates/tony-core` | Shared types, and running helper programs |
| `crates/tony-daemon` | Computer and container readings, saved projects |
| `crates/tony-pty` | Terminals |
| `scripts/look`, `scripts/perf` | Pictures and measurements of the real app in a hidden display |
| `docs` | Decisions (`adr`), designs (`superpowers/specs`), the memory guideline, Windows guides and ideas |

Words used in the code and the documents are explained in `GLOSSARY.md`.
