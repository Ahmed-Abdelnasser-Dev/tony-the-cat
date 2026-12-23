# Themes, UI Polish, and File Explorer Overhaul: Design

Date: 2026-12-23
Status: approved 2026-12-23

## Why

After the layout and motion redesigns, three parts of Tony The Cat still lag behind the rest of the Cockpit:

1. **Color personalization:** Only neutral Dark and Light exist today. The user wants distinct mood profiles (warm, cold, vanilla, creamy, grayish, high contrast, plus an orange-cat theme) with playful pet-inspired names, each working in both Dark and Light with its own accent.
2. **Settings and System Monitor UI:** Settings is a single disorganized scrolling modal that will feel even more cramped once color profiles are added. The System Monitor pane is a plain vertical text list that takes too much space, and the full Usage dialog lacks visual hierarchy and icons.
3. **File Explorer and Editor:** Today's File Explorer is a flat read-only directory list with no file creation, copy/paste, rename, delete, or breadcrumb navigation, and the editor is a plain `<textarea>` that cannot preview non-text files.

## Goals

1. **8 pet-named color profiles**, each supporting both **Dark** and **Light** modes with its own non-yellow accent and matching terminal ANSI palette.
2. **Organized, compact Settings dialog** with a 4-section sidebar and compact interactive app-skeleton theme cards.
3. **Visually upgraded System Monitor** with semi-circle gauges and icons: a compact 3-gauge pane version and a structured full Usage dialog.
4. **Capable File Explorer & Editor:** smooth navigation, file/folder creation, rename, trash, copy/cut/paste, lazy-loaded viewers for images, video, SVG, CSV, Markdown, PDF, Word, Excel, and PowerPoint, and a CodeMirror 6 text/code editor.
5. **Fast startup and low idle RAM:** viewers and language grammars lazy-load on demand and release memory when closed or slept.

## Non-Goals

- Full IDE features (LSP, inline diagnostics, git blame, debugging).
- In-app editing of binary, PDF, Word, Excel, or PowerPoint files (those are view-only, with "Open in default app").
- Custom user-authored hex color theme editor.
- Changing workspace/pane layout behavior or agent status signaling.

## Anti-Goals (Failure Conditions)

- Startup time or idle memory regresses noticeably because heavy viewers (`pdfjs-dist`, `xlsx`, `mammoth`, CodeMirror) were bundled eagerly.
- Any theme breaks `theme.test.ts` contrast floors (4.5:1 text, 3:1 accent, 4.5:1 terminal ANSI) or introduces a warning-yellow primary.
- Settings feels oversized or forces scrolling on a 960x620 window.
- Unsaved text drafts or file conflict protection regress when switching to CodeMirror 6.
- Untrusted SVG, Markdown, or DOCX content can execute scripts inside the Tauri webview.

## Constraints

- **Platforms:** Linux (WebKitGTK, primary) and Windows (WebView2, secondary). All new Tauri file operations and media streaming must work on both.
- **Browser webviews sit above HTML:** No overlay or dialog may depend on drawing over a native browser pane without using the existing modal/menu hiding mechanism.
- **Color discipline:** Components must read colors from CSS custom properties (`--color-*`), never hardcoded hex/rgba (except `BrandIcons`, cat SVGs, and the theme picker preview data module).
- **Existing tests:** Contrast tests, shortcut behavior, draft recovery, and conflict detection must remain passing.

---

## 1. Pet-Named Color Profiles

### Structure

Appearance has two orthogonal controls, both persisted in `localStorage`:

- **Mode:** `dark` | `light` (stored in `tony-theme`, applied via `html.light`).
- **Color profile:** one of 8 profiles (stored in `tony-profile`, applied via `html[data-profile="<id>"]`; `tony` is the default on `:root` / `html.light`).

### The 8 Profiles

Each profile defines all `--color-*` surface, border, text, accent (`--color-accent`, `--color-on-accent`), and error tokens for both Dark and Light, plus a matching xterm terminal theme in `terminalTheme.ts`. No profile uses a warning-yellow primary.

| ID | Name | Direction | Dark Accent | Light Accent |
|---|---|---|---|---|
| `tony` | **Tony** | Current neutral charcoal / paper | Emerald `#3dd190` | Forest `#0e6c43` |
| `cinnamon` | **Cinnamon** | Warm espresso / sandstone | Copper `#ef875b` | Burnt copper `#b5461b` |
| `cheeseburger` | **Cheese Burger** | Orange cat toasted warm / cream | Tangerine `#f58231` | Deep orange `#c24900` |
| `yeti` | **Yeti** | Cold fjord slate / frost | Ice blue `#5db4ff` | Glacier blue `#125fb2` |
| `mochi` | **Mochi** | Clean vanilla bean / ivory | Teal `#49cfd0` | Deep teal `#0c6e70` |
| `biscuit` | **Biscuit** | Creamy cocoa / oatmilk | Berry rose `#e888aa` | Mulberry `#a62d5c` |
| `asteroid` | **Asteroid Destroyer** | Soft studio gray / cool fog | Cobalt `#8aa4ff` | Deep cobalt `#334ec2` |
| `tuxedo` | **Tuxedo** | High contrast pure black / white + crisp borders | Electric cyan `#38e8ff` | Strong blue `#0052cc` |

### Contrast & Verification

- `theme.test.ts` tests all 16 combinations (8 profiles x 2 modes) for:
  - `>= 4.5:1` contrast for `--color-ink`, `--color-soft`, `--color-faint` on every surface (`window`, `list`, `pane`, `pane-active`, `selected`, `pop`, `input`).
  - `>= 3.0:1` contrast for `--color-accent` on every surface, and `>= 4.5:1` for `--color-on-accent` on `--color-accent`.
  - `>= 4.5:1` contrast for terminal ANSI colors on both `pane` and `pane-active`.
  - **Syntax & file-icon tokens (my call):** Add 6 shared semantic hue tokens per profile/mode in `index.css` (`--color-syn-keyword`, `--color-syn-string`, `--color-syn-number`, `--color-syn-type`, `--color-syn-comment`, `--color-syn-func`) used by both CodeMirror 6 syntax highlighting and File Explorer color-coded file icons, each verified to `>= 4.5:1` on `pane` and `pane-active` in `theme.test.ts`.
  - **Tuxedo** (my call): targets `>= 7.0:1` (WCAG AAA) for `--color-ink` and `--color-soft` on all surfaces, with stronger visible borders (`--color-line`).

---

## 2. Settings UI Refresh

- **Layout:** Left sidebar navigation + content area inside a compact modal (target ~620px wide, max height fitting comfortably inside 960x620 without awkward overflow).
- **4 sections:**
  1. **Appearance:**
     - Dark / Light segmented toggle in the section header.
     - **Color profile picker:** Compact 4-column grid of mini **app-skeleton** cards (tiny top bar, rail, sessions list, active pane, quiet pane, accent pill, profile name + accent dot). Cards switch live between Dark and Light previews when the mode toggle changes, and clicking a card applies the profile immediately across the app.
     - **Mascot cat:** Existing 3-cat picker (Tony, Asteroid Destroyer, Black and white).
  2. **Behavior:** Animations, Cat sounds, Copy terminal text on select, Hardware acceleration (shown when available), each with a brief one-line description.
  3. **Shortcuts:** Existing `ShortcutSettings` view (rebind, clear, reset all).
  4. **About:** App version and `workspaces.toml` path note.

---

## 3. System Monitor UI Refresh

### Shared Semi-Circle Gauge Component

- Reusable `SemiCircleGauge` SVG component (`components/ui/SemiCircleGauge.tsx`): 180-degree rounded-cap track and progress arc, bold tabular percentage centered inside the arc, Lucide icon + label underneath, optional secondary detail line (e.g., `19.8 / 32 GB`).
- Uses `--color-accent` for normal fill and `--color-bad` when utilization exceeds a high threshold (my call: `>= 90%`).
- Respects reduced motion (`prefers-reduced-motion` and `html[data-still]`).

### Compact Pane Version (`SystemView`)

- Designed to stay small and unobtrusive in a split layout:
  - Compact top bar with Activity icon, title, and **Full monitor** button (opens `TonyUsageModal`).
  - **Only the 3 semi-circle gauges:** Processor (CPU %), Memory (RAM % + `used / total GB`), and Graphics (GPU %).
  - **My call:** When a machine has no readable GPU sensor, the third gauge still renders in the 3-up row as `N/A` (0% arc, muted label) so the layout stays balanced rather than lopsided.
  - Inline project session list and Docker container list are removed from the compact pane; those live in the Full Monitor dialog.

### Full System Monitor / Usage Dialog (`TonyUsageModal`)

- Top header with icon and live `Total Tony: <bytes>` pill.
- 3-up `SemiCircleGauge` strip across the top (Processor, Memory, Graphics).
- Organized bordered cards with section icons:
  - **Projects:** Header shows `Saved by sleep` badge when > 0. Each project row has name, Open/Awake/Asleep pill, proportional mini memory bar, formatted bytes, Keep Awake switch, and Put to sleep / Wake button. Clicking expands sessions and processes (with existing blocker confirmation preserved).
  - **Docker Containers:** Header shows running count. Each container row has status pill (`Running` / `Stopped`) and Start/Stop button.
  - **Tony Itself & Total:** Expandable app-core process list and total memory footer.

---

## 4. File Explorer, Multi-Format Viewers, and CodeMirror 6 Editor

### A. File Explorer Navigation & Operations (`FileExplorerView`)

- **Navigation bar:**
  - Back and Forward directory history buttons.
  - Up (parent folder) button and Home (project root) button.
  - **Clickable breadcrumbs:** clicking any ancestor segment jumps directly to that directory.
  - Quick actions: New File, New Folder, **Show hidden** toggle button, Sort menu (Name, Modified, Size; directories always grouped first), Refresh.
- **Hidden files:** Dotfiles (`.env`, `.gitignore`, etc.), heavy build/VCS folders (`.git`, `node_modules`, `target`), and `FILE_ATTRIBUTE_HIDDEN` items on Windows are **hidden by default**. Clicking the **Show hidden** button reveals them (displayed slightly dimmed so they're easy to distinguish).
- **Quick filter:** Compact filter input to narrow the current folder's entries by substring (instant, client-side).
- **Selection & clicking model:**
  - **Single-click** selects a row; **double-click** (or `Enter`) opens a file or enters a folder.
  - **Multi-select:** `Ctrl+Click` (or `Cmd+Click`) toggles individual items, `Shift+Click` / `Shift+Arrow` selects a contiguous range, and `Ctrl+A` selects all visible items in the folder.
- **Color-coded file list & icons:** Distinct Lucide icons **color-coded by file category** using `--color-syn-*`, `--color-accent`, `--color-bad`, and `--color-soft` tokens (folders, code, images, video, PDF, Word, Excel, PowerPoint, CSV, Markdown, config/JSON, archive, hidden/dimmed). Displays size and optional modified date.
- **Keyboard navigation:** Arrow Up/Down to move selection (`Shift+Arrow` to extend), `Enter` to open, `Backspace` to go to parent folder, `F2` to rename (single selected item), `Delete` to move selected item(s) to trash (with confirmation), `Ctrl+C` / `Ctrl+X` / `Ctrl+V` for file copy/cut/paste, `Ctrl+A` to select all.
- **File & folder actions (toolbar + right-click context menu):**
  - **New File / New Folder:** inline name input in the list (Enter creates, Esc cancels; validates against empty names, path separators, and existing names).
  - **Rename:** inline edit on the selected row (disabled when multiple items are selected).
  - **Delete:** moves all selected items to OS trash (via Rust `trash` crate) after a confirmation dialog (e.g. "Move 3 items to Trash?"). Never permanently deletes silently.
  - **Copy / Cut / Paste:** in-app file clipboard shared across File Explorer panes supporting single or multiple paths. Cut items appear dimmed until pasted or cleared. Pasting into a folder where a target name exists auto-generates `name copy.ext`, `name copy 2.ext`, etc. Rejects pasting a directory into itself or its own descendant.
  - **Open in default app** and existing **Copy path / relative path / name** and **Show in file manager**.
  - **Already-open panes (my call):** If an open file is renamed, moved, or trashed from File Explorer, open Editor panes stay untouched and rely on the existing "file changed or deleted on disk" conflict banner (preserving unsaved drafts safely), while read-only viewer panes show a clean "File moved or removed" notice.

### B. Backend Additions (Rust / Tauri)

- Extend `DirEntryItem` with `modified_ms: Option<u64>` and `is_hidden: bool`. Update `list_directory` to accept `include_hidden: bool` (when `false`, skips dotfiles, `.git`, `node_modules`, `target`, and Windows `FILE_ATTRIBUTE_HIDDEN`; when `true`, returns them marked `is_hidden: true`).
- New Tauri commands:
  - `create_file(dir, name)` -> returns created path
  - `create_dir(dir, name)` -> returns created path
  - `rename_path(path, new_name)` -> returns new path
  - `trash_paths(paths)` -> moves one or more paths to OS trash
  - `copy_paths(sources, dest_dir)` -> recursive copy with collision renaming
  - `move_paths(sources, dest_dir)` -> move/rename with cross-device copy+remove fallback and collision renaming
  - `read_binary_file(path, max_bytes)` -> returns bytes capped at 25 MB
  - `read_spreadsheet(path, max_rows_per_sheet)` -> parses `.xlsx` / `.xls` / `.xlsm` / `.ods` in Rust using the `calamine` crate (my call: zero JS bundle cost, avoids npm `xlsx` CVEs, supports legacy `.xls` cleanly, caps rows per sheet)
  - `open_path_default(path)` -> opens via `tauri-plugin-opener`
- **Video / media streaming (my call):** Register a custom Tauri URI scheme protocol (`tonyfile://`) with HTTP `Range` support in `apps/cockpit/src-tauri/` (authorized only for paths the user explicitly opened in a pane, using a validated path registry) so `<video>` streams directly from disk with seeking and never loads a video file into JS memory.

### C. Multi-Format Viewers (Lazy-Loaded)

Opening a file routes by extension to a lazy-loaded viewer component (`React.lazy` + `Suspense`), so viewer libraries are only loaded when that file type is opened:

| Type | Extensions | Viewer Behavior |
|---|---|---|
| **Text / Code** | All text/code files (default) | CodeMirror 6 editor |
| **Image** | `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.bmp`, `.ico`, `.avif` | Zoom (fit / 100% / +/-), checkerboard toggle, dimensions & file size |
| **SVG** | `.svg` | Rendered safely via `<img src={objectUrl}>` (no script execution) + **Preview / Edit Code** toggle (CodeMirror 6) |
| **Video** | `.mp4`, `.webm`, `.mov`, `.ogv`, `.mkv` | Native `<video controls>` streamed via `tonyfile://` + "Open in default app" button |
| **CSV / TSV** | `.csv`, `.tsv` | Clean table view with sortable columns (capped preview rows for very large files with notice) + **Table / Edit Raw** toggle (CodeMirror 6) |
| **Markdown** | `.md`, `.markdown` | **Preview / Edit** toggle (sanitized HTML preview + CodeMirror 6) |
| **PDF** | `.pdf` | Lazy-loaded `pdfjs-dist` canvas renderer: page prev/next, page indicator, zoom |
| **Word** | `.docx` | Lazy-loaded `mammoth` -> sanitized HTML document view |
| **Excel** | `.xlsx`, `.xls` | Rust `calamine` IPC parser + lazy-loaded multi-sheet table viewer with sheet tabs (row cap notice on huge sheets) |
| **PowerPoint** | `.pptx` | Lazy-loaded zip/XML slide viewer (slide-by-slide text + embedded images) + prominent **Open in default app** button |
| **Unsupported / >25 MB** | Any other binary or oversized file | Clean info card (file name, size, type) with **Open in default app** button |

### D. CodeMirror 6 Editor Upgrade (`TextEditorView`)

- Replaces the `<textarea>` + manual gutter with **CodeMirror 6** (`@codemirror/view`, `@codemirror/state`, `@codemirror/commands`, `@codemirror/search`, `@codemirror/language`, `@codemirror/autocomplete`, plus lazy-loaded language modes for JS/TS, Rust, Python, JSON, HTML, CSS, Markdown, YAML, XML, SQL).
- Features: syntax highlighting, Find & Replace (`Ctrl+F` / `Ctrl+H`), Tab / Shift+Tab indentation, auto-indent, bracket matching & auto-close, code folding, multi-cursor, word-wrap toggle in pane header, active line highlight, line numbers.
- Themed purely from `--color-*` CSS variables so switching between any of the 8 profiles or Dark/Light updates the editor live with zero remounting.
- Preserves all existing safety features: debounced draft saving, unmount flush, conflict banner (`Load the new file` / `Keep mine`), mixed line-ending notice, and `Ctrl+S` save.

---

## Memory Statement (`docs/memory-guideline.md`, ADR 0006)

1. **What it holds (idle & busy footprint):**
   - Themes & Settings UI: static CSS rules (~15 KB) and one `localStorage` string; < 1 MB idle/busy.
   - System Monitor UI: pure SVG gauges over existing telemetry snapshots; 0 extra polling or buffers.
   - File Explorer & Viewers:
     - Idle (no viewer opened): 0 bytes of viewer bundles loaded (lazy chunks).
     - Busy (text/code in CodeMirror 6): ~2–8 MB per open editor pane.
     - Busy (PDF / DOCX / XLSX / PPTX): binary read capped at 25 MB; PDF renders only the active page canvas (not all pages at once); object URLs for images/SVGs revoked on unmount/path change.
     - Busy (Video): streamed from disk via range requests; decoded frame buffer owned by WebKitGTK/WebView2 and released when `<video>` unmounts.
2. **Resource kind and loss class:** No new Resource kind. Editor panes remain `Editor` (unsaved drafts preserved on disk); read-only file viewers (`Image`, `Video`, `PDF`, `DOCX`, `XLSX`, `PPTX`) are `Disposable` (re-read from disk on wake).
3. **Sleep / wake:** On Workspace sleep, open viewer DOM, object URLs, PDF document handles, and CodeMirror instances unmount and free memory; file paths and editor drafts persist as today. On wake, the pane re-opens the file from disk (< 200 ms for text/images, < 500 ms for PDF/Office).
4. **Short vs long session (5 min vs 13 h):**
   - Directory navigation history per File Explorer pane capped at 50 entries.
   - In-app file clipboard holds only path strings (no file bytes).
   - `tonyfile://` authorized-path registry entries are removed when their Pane closes or sleeps.
   - All `URL.createObjectURL` handles revoked in cleanup effects.
5. **Measurement:** Attributed to the WebView / Cockpit process in Tony Usage; verified via `pnpm test` and `scripts/perf` before and after.
6. **Tests:** Policy test confirming read-only viewer panes sleep without blocking; sleep/wake round-trip test verifying unsaved CodeMirror drafts survive sleep and wake with zero data loss, and that object URLs / viewer resources are cleaned up on unmount.

---

## Left to the Builder

- Exact CSS spacing, icon choices from `lucide-react`, and micro-copy inside Settings, System Monitor, and File Explorer.
- Choice of HTML sanitizer (`dompurify` or strict allowlist sanitizer) for Markdown and DOCX output.
- Choice of lightweight ZIP reader (e.g. `fflate` or `jszip`) for `.pptx` slide extraction.
- Exact implementation details of the `tonyfile://` range-streaming handler in `apps/cockpit/src-tauri/`.

## My Calls (Please Check)

- **Tuxedo** (high contrast) targets WCAG AAA (`>= 7:1`) text contrast with visible borders.
- **Syntax & file-icon palette:** 6 shared `--color-syn-*` tokens per profile/mode in `index.css` (contrast-tested in `theme.test.ts`) drive both CodeMirror 6 highlighting and color-coded file icons.
- **Excel parsing in Rust (`calamine`):** Parses `.xlsx` and legacy `.xls` in Rust instead of npm `xlsx` (zero JS bundle bloat and avoids SheetJS npm CVEs).
- **Open panes on rename/move/trash:** Open Editor panes keep relying on the existing conflict banner (protecting unsaved drafts safely); read-only viewers show a "File moved or removed" notice.
- **GPU missing:** The compact System Monitor pane keeps its 3-gauge row and shows `N/A` for Graphics when no GPU sensor is readable.
- **Gauge warning color:** Semi-circle gauges switch from accent to `--color-bad` at `>= 90%`.
- **Delete safety:** Deleting files/folders moves them to the OS trash with a confirmation dialog (never silent permanent delete).
- **Markdown preview:** Included a Preview/Edit toggle for `.md` files alongside SVG and CSV.
- **CodeMirror 6** for the editor upgrade, and a custom range-streaming **`tonyfile://`** protocol for video playback so videos never load into RAM.
- **Changed after testing (2026-12-23):** `tonyfile://` is replaced everywhere in this spec by HTTP on 127.0.0.1 with a random token per opened file (`media_stream.rs`). WebKitGTK hands media to GStreamer, which cannot read custom schemes, so no video played on Linux.
