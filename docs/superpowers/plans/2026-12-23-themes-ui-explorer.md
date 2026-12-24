# Themes, UI Polish, and File Explorer Overhaul Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver 8 pet-named Dark/Light color profiles, a compact sidebar Settings dialog with app-skeleton theme previews, a visually upgraded System Monitor with semi-circle gauges, and a full-featured File Explorer with multi-format lazy-loaded viewers and a CodeMirror 6 editor.

**Architecture:** Colors live centrally in `apps/cockpit/src/index.css` (via `html.light` and `html[data-profile="<id>"]`) plus `terminalTheme.ts`, verified by `theme.test.ts`. UI polish refactors `Settings.tsx`, `SystemView`, and `TonyUsageModal` around reusable `SemiCircleGauge` and `ThemePicker` components. File operations, `calamine` spreadsheet parsing, and range-capable `tonyfile://` video streaming live in Rust (`apps/cockpit/src-tauri/`), while the frontend lazy-loads CodeMirror 6 and multi-format viewers on demand so startup and idle RAM stay flat.

**Tech Stack:** TypeScript, React 19, Tailwind CSS v4, Vitest + Testing Library, CodeMirror 6, `pdfjs-dist`, `mammoth`, `fflate`, `marked`, `dompurify`, Rust + Tauri 2 (`trash`, `calamine`).

**Spec:** `docs/superpowers/specs/2026-12-23-themes-ui-explorer-design.md`

## Global Constraints

- Platforms: Linux (WebKitGTK, primary) and Windows (WebView2, secondary). All Rust file ops and `tonyfile://` streaming must work on both.
- Zero hardcoded hex/rgba colors in `apps/cockpit/src/components/` (except `BrandIcons`, `cat/`, and the single profile swatch module `lib/colorProfiles.ts`), enforced by `theme.test.ts`.
- Contrast floors across all 16 profile/mode combinations: `>= 4.5:1` for text (`ink`, `soft`, `faint`), syntax (`--color-syn-*`), and terminal ANSI colors; `>= 3.0:1` for `--color-accent`; `>= 4.5:1` for `--color-on-accent` on `--color-accent`; `>= 7.0:1` (WCAG AAA) for Tuxedo `--color-ink` and `--color-soft`.
- No warning-yellow primary accent on any profile (Cheese Burger uses warm tangerine orange).
- Heavy viewers and CodeMirror language packs must be lazy-loaded (`React.lazy` / dynamic `import()`); binary reads capped at 25 MB; video streams via `tonyfile://` HTTP Range requests without buffering full files in JS.
- Existing keyboard shortcuts, draft recovery, file conflict protection, and native browser webview overlay behavior must remain intact.

## Review Focus

1. **Untrusted SVG / Markdown / DOCX XSS payloads** (`<script>`, `onerror=` attributes) must never execute in the Cockpit webview: SVG previews render inside `<img src={objectUrl}>`, and Markdown/DOCX HTML passes through DOMPurify before rendering (pinned in Task 7).
2. **Copy or move of a directory into itself or its own descendant** must be rejected cleanly in Rust before touching the filesystem, never causing infinite recursion (pinned in Task 4).
3. **Oversized (>25 MB) or corrupt binary / PDF / Office files** must render a clean fallback card with an "Open in default app" button rather than hanging or crashing the pane (pinned in Task 4 and Task 7).
4. **Rapid directory navigation with out-of-order async responses** in `FileExplorerView` must drop stale listings so the user never sees an older folder overwrite the current one (pinned in Task 5).
5. **Live theme/profile switching while CodeMirror 6 and terminals are open** must update editor and terminal colors immediately without remounting or losing unsaved drafts (pinned in Task 1 and Task 6).

---

## File Structure Map

- **Themes (Task 1):**
  - Create: `apps/cockpit/src/lib/colorProfiles.ts`, `apps/cockpit/src/lib/colorProfiles.test.ts`
  - Modify: `apps/cockpit/src/index.css`, `apps/cockpit/src/lib/terminalTheme.ts`, `apps/cockpit/src/lib/theme.test.ts`, `apps/cockpit/src/App.tsx`, `apps/cockpit/src/components/TerminalPane.tsx`
- **Settings UI (Task 2):**
  - Create: `apps/cockpit/src/components/dialogs/ThemePicker.tsx`
  - Modify: `apps/cockpit/src/components/dialogs/Settings.tsx`, `apps/cockpit/src/components/dialogs/dialogs.css`, `apps/cockpit/src/components/dialogs/Settings.test.tsx`
- **System Monitor UI (Task 3):**
  - Create: `apps/cockpit/src/components/ui/SemiCircleGauge.tsx`, `apps/cockpit/src/components/ui/SemiCircleGauge.test.tsx`
  - Modify: `apps/cockpit/src/components/ui/index.ts`, `apps/cockpit/src/components/ui/ui.css`, `apps/cockpit/src/components/PaneViews.tsx`, `apps/cockpit/src/components/TonyUsage.tsx`, `apps/cockpit/src/components/panes.css`, `apps/cockpit/src/components/dialogs/dialogs.css`, `apps/cockpit/src/components/TonyUsage.test.tsx`, `apps/cockpit/src/components/PaneViews.test.tsx`
- **Rust Backend File Ops & Streaming (Task 4):**
  - Create: `apps/cockpit/src-tauri/src/file_ops.rs`, `apps/cockpit/src-tauri/src/media_stream.rs`, `apps/cockpit/src-tauri/tests/file_ops.rs`
  - Modify: `apps/cockpit/src-tauri/Cargo.toml`, `apps/cockpit/src-tauri/src/cockpit.rs`, `apps/cockpit/src-tauri/src/lib.rs`, `apps/cockpit/src/types.ts`
- **File Explorer Overhaul (Task 5):**
  - Create: `apps/cockpit/src/lib/fileIcons.ts`, `apps/cockpit/src/lib/fileClipboard.ts`, `apps/cockpit/src/components/FileExplorerView.tsx`, `apps/cockpit/src/components/FileExplorerView.test.tsx`
  - Modify: `apps/cockpit/src/components/PaneViews.tsx`, `apps/cockpit/src/components/panes.css`
- **CodeMirror 6 Editor (Task 6):**
  - Create: `apps/cockpit/src/components/editor/CodeMirrorEditor.tsx`
  - Modify: `apps/cockpit/package.json`, `apps/cockpit/src/components/PaneViews.tsx`, `apps/cockpit/src/components/panes.css`, `apps/cockpit/src/components/PaneViews.test.tsx`
- **Multi-Format Viewers (Task 7):**
  - Create: `apps/cockpit/src/lib/fileKind.ts`, `apps/cockpit/src/lib/fileKind.test.ts`, `apps/cockpit/src/components/FileViewerPane.tsx`, `apps/cockpit/src/components/FileViewerPane.test.tsx`, `apps/cockpit/src/components/viewers/ImageViewer.tsx`, `apps/cockpit/src/components/viewers/SvgViewer.tsx`, `apps/cockpit/src/components/viewers/VideoViewer.tsx`, `apps/cockpit/src/components/viewers/CsvViewer.tsx`, `apps/cockpit/src/components/viewers/MarkdownViewer.tsx`, `apps/cockpit/src/components/viewers/PdfViewer.tsx`, `apps/cockpit/src/components/viewers/DocxViewer.tsx`, `apps/cockpit/src/components/viewers/ExcelViewer.tsx`, `apps/cockpit/src/components/viewers/PptxViewer.tsx`, `apps/cockpit/src/components/viewers/UnsupportedFileView.tsx`
  - Modify: `apps/cockpit/package.json`, `apps/cockpit/src/components/CockpitCanvas.tsx`, `apps/cockpit/src/components/panes.css`

---

### Task 1: Pet-Named Color Profiles, Syntax Tokens & Terminal Themes

**Files:**
- Create: `apps/cockpit/src/lib/colorProfiles.ts`
- Create: `apps/cockpit/src/lib/colorProfiles.test.ts`
- Modify: `apps/cockpit/src/index.css`
- Modify: `apps/cockpit/src/lib/terminalTheme.ts`
- Modify: `apps/cockpit/src/lib/theme.test.ts`
- Modify: `apps/cockpit/src/App.tsx`
- Modify: `apps/cockpit/src/components/TerminalPane.tsx`

**Interfaces:**
- Consumes: `onLookChange` pattern from `apps/cockpit/src/lib/lookSettings.ts`, existing `Theme = "dark" | "light"` in `App.tsx`.
- Produces:
  - `export type ColorProfile = "tony" | "cinnamon" | "cheeseburger" | "yeti" | "mochi" | "biscuit" | "asteroid" | "tuxedo";`
  - `export interface ProfileMeta { id: ColorProfile; name: string; dark: ProfileSwatches; light: ProfileSwatches; }`
  - `export const COLOR_PROFILES: readonly ProfileMeta[];`
  - `export function useColorProfile(): ColorProfile;`
  - `export function setColorProfile(next: ColorProfile): void;`
  - `export function applyColorProfile(profile: ColorProfile): void;` (sets/removes `document.documentElement.dataset.profile`)
  - `export function terminalTheme(theme: Theme, active?: boolean, profile?: ColorProfile): ITheme;`
  - CSS variables in `index.css` for all 8 profiles x 2 modes, including `--color-syn-keyword`, `--color-syn-string`, `--color-syn-number`, `--color-syn-type`, `--color-syn-comment`, `--color-syn-func`.

- [ ] **Step 1: Write failing tests for color profile store and 16-combination contrast**

In `apps/cockpit/src/lib/colorProfiles.test.ts`:
```ts
import { describe, expect, it, beforeEach } from "vitest";
import { COLOR_PROFILES, applyColorProfile, setColorProfile } from "./colorProfiles";

describe("colorProfiles", () => {
  beforeEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.profile;
  });

  it("exposes all 8 pet-named profiles", () => {
    expect(COLOR_PROFILES.map((p) => p.id)).toEqual([
      "tony", "cinnamon", "cheeseburger", "yeti", "mochi", "biscuit", "asteroid", "tuxedo",
    ]);
    expect(COLOR_PROFILES.find((p) => p.id === "cheeseburger")?.name).toBe("Cheese Burger");
    expect(COLOR_PROFILES.find((p) => p.id === "asteroid")?.name).toBe("Asteroid Destroyer");
  });

  it("persists selection and sets data-profile on html", () => {
    setColorProfile("cheeseburger");
    expect(localStorage.getItem("tony-profile")).toBe("cheeseburger");
    applyColorProfile("cheeseburger");
    expect(document.documentElement.dataset.profile).toBe("cheeseburger");
    applyColorProfile("tony");
    expect(document.documentElement.dataset.profile).toBeUndefined();
  });
});
```

Extend `apps/cockpit/src/lib/theme.test.ts` to loop over all 16 `(profile, mode)` pairs:
- Check `ink`, `soft`, `faint` >= 4.5:1 on all `SURFACES`.
- Check `syn-keyword`, `syn-string`, `syn-number`, `syn-type`, `syn-comment`, `syn-func` >= 4.5:1 on `pane` and `pane-active`.
- Check `tuxedo` `ink` and `soft` >= 7.0:1 on all `SURFACES`.
- Check `accent` >= 3.0:1 on all `SURFACES` and `on-accent` >= 4.5:1 on `accent`.
- Check `terminalTheme(mode, true, profile)` and `terminalTheme(mode, false, profile)` backgrounds match `pane-active` and `pane`, and all non-exempt ANSI colors >= 4.5:1.
- Allow `lib/colorProfiles.ts` in the hardcoded-color check while keeping `components/` strict.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --dir apps/cockpit test -- --run src/lib/colorProfiles.test.ts src/lib/theme.test.ts`
Expected: FAIL (`colorProfiles.ts` missing, new profile CSS blocks missing).

- [ ] **Step 3: Implement `apps/cockpit/src/lib/colorProfiles.ts`**

Define `ColorProfile`, `ProfileSwatches` (`win`, `list`, `pane`, `active`, `sel`, `line`, `ink`, `soft`, `faint`, `accent`), `COLOR_PROFILES` with exact pet names (`Tony`, `Cinnamon`, `Cheese Burger`, `Yeti`, `Mochi`, `Biscuit`, `Asteroid Destroyer`, `Tuxedo`) and Dark/Light swatch values matching `index.css`, plus `useColorProfile()`, `setColorProfile(next)`, and `applyColorProfile(profile)` backed by `localStorage.getItem("tony-profile")` and `useSyncExternalStore`.

- [ ] **Step 4: Add all 8 profile CSS blocks and 6 `--color-syn-*` tokens to `apps/cockpit/src/index.css`**

Add `--color-syn-keyword`, `--color-syn-string`, `--color-syn-number`, `--color-syn-type`, `--color-syn-comment`, `--color-syn-func` to `:root` and `html.light`. Add `html[data-profile="<id>"]` and `html.light[data-profile="<id>"]` blocks for `cinnamon`, `cheeseburger`, `yeti`, `mochi`, `biscuit`, `asteroid`, and `tuxedo` with values that satisfy all WCAG contrast checks (and 7:1+ for Tuxedo). Ensure `tuxedo` also gives `.pane` a subtle `1px solid var(--color-line)` outline via `html[data-profile="tuxedo"] .pane`.

- [ ] **Step 5: Update `apps/cockpit/src/lib/terminalTheme.ts`, `App.tsx`, and `TerminalPane.tsx`**

Update `terminalTheme(theme: Theme, active = true, profile: ColorProfile = "tony"): ITheme` so every profile/mode pair has tuned `background`, `foreground`, `cursor`, `selectionBackground`, `selectionInactiveBackground`, and 16 ANSI colors matching `index.css`.
In `App.tsx`, read `useColorProfile()` and call `applyColorProfile(profile)` in a `useEffect`. Pass `profile` (or read `useColorProfile()` inside `TerminalPane.tsx`) so open xterm instances update `term.options.theme` live when either Dark/Light or profile changes without remounting.

- [ ] **Step 6: Run tests to verify they pass**

Run: `pnpm --dir apps/cockpit test -- --run src/lib/colorProfiles.test.ts src/lib/theme.test.ts src/components/TerminalPane.test.tsx`
Expected: PASS (all 16 theme contrast suites and terminal tests green).

- [ ] **Step 7: Commit**

```bash
git add apps/cockpit/src/lib/colorProfiles.ts apps/cockpit/src/lib/colorProfiles.test.ts apps/cockpit/src/index.css apps/cockpit/src/lib/terminalTheme.ts apps/cockpit/src/lib/theme.test.ts apps/cockpit/src/App.tsx apps/cockpit/src/components/TerminalPane.tsx
git commit -m "feat: add 8 pet-named dark and light color profiles with syntax tokens"
```

---

### Task 2: Settings UI Refresh (4-Section Sidebar + Compact App-Skeleton Theme Picker)

**Files:**
- Create: `apps/cockpit/src/components/dialogs/ThemePicker.tsx`
- Modify: `apps/cockpit/src/components/dialogs/Settings.tsx`
- Modify: `apps/cockpit/src/components/dialogs/dialogs.css`
- Modify: `apps/cockpit/src/components/dialogs/Settings.test.tsx`

**Interfaces:**
- Consumes: `COLOR_PROFILES`, `useColorProfile`, `setColorProfile`, `ColorProfile` from `../../lib/colorProfiles`; `Theme` from `Settings.tsx`.
- Produces:
  - `export function ThemePicker({ mode, value, onChange }: { mode: Theme; value: ColorProfile; onChange: (next: ColorProfile) => void }): JSX.Element`
  - Updated `Settings` dialog keeping its exact `SettingsProps` interface (`open`, `theme`, `onTheme`, `onClose`, `onFallbackFocus`).

- [ ] **Step 1: Write failing tests in `apps/cockpit/src/components/dialogs/Settings.test.tsx`**

Add tests verifying:
- Settings renders 4 navigation tabs (`Appearance`, `Behavior`, `Shortcuts`, `About`), defaulting to `Appearance`.
- `Appearance` shows Dark/Light toggle, all 8 pet-named color profile cards (`Tony`, `Cinnamon`, `Cheese Burger`, `Yeti`, `Mochi`, `Biscuit`, `Asteroid Destroyer`, `Tuxedo`) as a `radiogroup`, and the Mascot Cat selector.
- Clicking `Cheese Burger` calls `setColorProfile("cheeseburger")` and marks it `aria-checked="true"`.
- Switching to `Behavior` shows Animations, Cat sounds, and Copy terminal text toggles; switching to `Shortcuts` shows `ShortcutSettings`; switching to `About` shows version and `workspaces.toml`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --dir apps/cockpit test -- --run src/components/dialogs/Settings.test.tsx`
Expected: FAIL (sidebar tabs and `Cheese Burger` theme card not found).

- [ ] **Step 3: Implement `ThemePicker.tsx` and refactor `Settings.tsx` + `dialogs.css`**

In `ThemePicker.tsx`, render a compact 4-column `role="radiogroup"` (`aria-label="Color profile"`) of mini Cockpit skeleton buttons (tiny top bar, rail dots, list bars, active + quiet pane, accent pill, profile name + accent dot). Use inline `style` reading strictly from `profile[mode]` swatch properties imported from `lib/colorProfiles.ts` (zero hex literals inside `ThemePicker.tsx`).
In `Settings.tsx`, use `Dialog` at `width={620}` with a 2-column `.settings-shell` layout (156px left nav with Lucide icons + compact scrollable content panel) covering `Appearance`, `Behavior`, `Shortcuts`, and `About`. Keep compact card dimensions (skeleton height ~56px) so the modal fits cleanly inside `960x620`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --dir apps/cockpit test -- --run src/components/dialogs/Settings.test.tsx src/lib/theme.test.ts`
Expected: PASS (Settings tests + `theme.test.ts` zero-hardcoded-colors check both green).

- [ ] **Step 5: Commit**

```bash
git add apps/cockpit/src/components/dialogs/ThemePicker.tsx apps/cockpit/src/components/dialogs/Settings.tsx apps/cockpit/src/components/dialogs/dialogs.css apps/cockpit/src/components/dialogs/Settings.test.tsx
git commit -m "feat: organize settings into sidebar tabs with compact skeleton theme picker"
```

---

### Task 3: System Monitor UI Refresh (Semi-Circle Gauges, Compact Pane & Full Monitor)

**Files:**
- Create: `apps/cockpit/src/components/ui/SemiCircleGauge.tsx`
- Create: `apps/cockpit/src/components/ui/SemiCircleGauge.test.tsx`
- Modify: `apps/cockpit/src/components/ui/index.ts`
- Modify: `apps/cockpit/src/components/ui/ui.css`
- Modify: `apps/cockpit/src/components/PaneViews.tsx`
- Modify: `apps/cockpit/src/components/TonyUsage.tsx`
- Modify: `apps/cockpit/src/components/panes.css`
- Modify: `apps/cockpit/src/components/dialogs/dialogs.css`
- Modify: `apps/cockpit/src/components/TonyUsage.test.tsx`
- Modify: `apps/cockpit/src/components/PaneViews.test.tsx`

**Interfaces:**
- Consumes: `TelemetrySnapshot`, `TonyUsage` from `../types`.
- Produces:
  - `export function SemiCircleGauge({ label, value, displayValue, sublabel, icon, unavailable }: { label: string; value: number | null; displayValue: string; sublabel?: string; icon?: ReactNode; unavailable?: boolean }): JSX.Element`
  - Updated `PcStrip` rendering 3 `SemiCircleGauge` cards (Processor, Memory, Graphics with `unavailable` -> `N/A` when GPU is unavailable).
  - Compact `SystemView` rendering only the header + 3 semi-circle gauges + "Full monitor" button.

- [ ] **Step 1: Write failing tests for `SemiCircleGauge`, compact `SystemView`, and structured `TonyUsageModal`**

In `apps/cockpit/src/components/ui/SemiCircleGauge.test.tsx`:
- Renders `role="meter"` with `aria-label`, `aria-valuenow`, `aria-valuemin="0"`, `aria-valuemax="100"`.
- Sets `data-high="true"` when `value >= 90` and `data-unavailable="true"` with `"N/A"` when `unavailable` is true.

In `apps/cockpit/src/components/PaneViews.test.tsx`:
- Update `SystemView` test to assert it renders all 3 gauges (`Processor`, `Memory`, `Graphics`), shows `N/A` when `gpu.status === "unavailable"`, renders the `Full monitor` button, and does **not** render the bulky Docker container or project session lists inside the compact pane.

In `apps/cockpit/src/components/TonyUsage.test.tsx`:
- Verify `TonyUsageModal` renders the 3 semi-circle gauges (`role="meter"`), structured `Projects` and `Docker containers` sections, and preserves sleep/wake, keep-awake, blocker confirmation, and expandable session rows.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --dir apps/cockpit test -- --run src/components/ui/SemiCircleGauge.test.tsx src/components/TonyUsage.test.tsx src/components/PaneViews.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement `SemiCircleGauge.tsx`, compact `SystemView`, and refreshed `TonyUsageModal`**

Create `SemiCircleGauge.tsx` with a 180-degree SVG arc (`viewBox="0 0 100 60"`, `path d="M 12 52 A 38 38 0 0 1 88 52"`), `stroke-dasharray` / `stroke-dashoffset` driven by clamped 0–100 percentage, CSS variables `--color-line` (track), `--color-accent` (normal fill), `--color-bad` (`data-high="true"` when `>= 90`), and smooth stroke transition respecting `data-still` / `prefers-reduced-motion`.
Update `PcStrip` in `TonyUsage.tsx` to render 3 `SemiCircleGauge` cards with Lucide `Cpu`, `MemoryStick`, and `Monitor` (or `Gauge`) icons, showing `N/A` when `gpu.status !== "available"`.
Simplify `SystemView` in `PaneViews.tsx` to a compact header (`Activity` icon + `Full monitor` button) + `<PcStrip telemetry={telemetry} />` only (removing `getTonyUsage` polling and Docker/project lists from the compact pane, which also saves idle polling work!).
Upgrade `TonyUsageModal` with section cards (`.usage-card`), section icons (`FolderKanban`, `Box`, `Cpu`), status pills (`.usage-pill`), proportional mini memory bars, and a `Total` pill.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --dir apps/cockpit test -- --run src/components/ui/SemiCircleGauge.test.tsx src/components/TonyUsage.test.tsx src/components/PaneViews.test.tsx src/lib/theme.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/cockpit/src/components/ui/SemiCircleGauge.tsx apps/cockpit/src/components/ui/SemiCircleGauge.test.tsx apps/cockpit/src/components/ui/index.ts apps/cockpit/src/components/ui/ui.css apps/cockpit/src/components/PaneViews.tsx apps/cockpit/src/components/TonyUsage.tsx apps/cockpit/src/components/panes.css apps/cockpit/src/components/dialogs/dialogs.css apps/cockpit/src/components/TonyUsage.test.tsx apps/cockpit/src/components/PaneViews.test.tsx
git commit -m "feat: add semi-circle gauges, compact system pane, and structured usage modal"
```

---

### Task 4: Rust File Operations, Hidden Entries, `calamine` Spreadsheets & `tonyfile://` Streaming

**Files:**
- Create: `apps/cockpit/src-tauri/src/file_ops.rs`
- Create: `apps/cockpit/src-tauri/src/media_stream.rs`
- Create: `apps/cockpit/src-tauri/tests/file_ops.rs`
- Modify: `apps/cockpit/src-tauri/Cargo.toml`
- Modify: `apps/cockpit/src-tauri/src/cockpit.rs`
- Modify: `apps/cockpit/src-tauri/src/lib.rs`
- Modify: `apps/cockpit/src/types.ts`

**Interfaces:**
- Consumes: `DirEntryItem` and `list_directory` in `cockpit.rs`.
- Produces:
  - Updated `DirEntryItem { name: String, path: String, is_dir: bool, size_bytes: u64, modified_ms: Option<u64>, is_hidden: bool }`
  - `list_directory(dir: &Path, include_hidden: bool) -> anyhow::Result<Vec<DirEntryItem>>`
  - Rust functions in `file_ops.rs` & Tauri commands in `lib.rs`:
    - `create_file(dir: String, name: String) -> Result<String, String>`
    - `create_dir(dir: String, name: String) -> Result<String, String>`
    - `rename_path(path: String, new_name: String) -> Result<String, String>`
    - `trash_paths(paths: Vec<String>) -> Result<(), String>`
    - `copy_paths(sources: Vec<String>, dest_dir: String) -> Result<Vec<String>, String>`
    - `move_paths(sources: Vec<String>, dest_dir: String) -> Result<Vec<String>, String>`
    - `read_binary_file(path: String, max_bytes: Option<u64>) -> Result<BinaryFileResult, String>` (hard cap 25 MB = `26_214_400` bytes; returns `{ data_b64, size_bytes, mime_hint }`)
    - `read_spreadsheet(path: String, max_rows: Option<usize>) -> Result<SpreadsheetData, String>` (`{ sheets: Vec<{ name, rows: Vec<Vec<String>>, total_rows, truncated }> }`)
    - `open_path_default(path: String) -> Result<(), String>`
    - `authorize_media_path(path: String) -> Result<String, String>` (returns `tonyfile://localhost/<token>`)
    - `revoke_media_path(token: String) -> Result<(), String>`
  - Matching `api.*` methods and TypeScript types in `apps/cockpit/src/types.ts`.

- [ ] **Step 1: Add `trash` and `calamine` dependencies to `apps/cockpit/src-tauri/Cargo.toml`**

Add `trash = "5"` and `calamine = "0.26"` under `[dependencies]`.

- [ ] **Step 2: Write failing Rust integration tests in `apps/cockpit/src-tauri/tests/file_ops.rs`**

Cover:
- `list_directory(&dir, false)` hides `.env`, `.git`, `node_modules`, `target`; `list_directory(&dir, true)` returns them with `is_hidden == true` and populates `modified_ms`.
- `create_file` / `create_dir` reject empty names, `..`, `/`, `\`, and existing collisions.
- `rename_path` renames in same directory and rejects collisions or path separators.
- `copy_paths` recursively copies files and folders, auto-renaming collisions as `name copy.ext`, `name copy 2.ext`, and **rejects copying a directory into itself or a descendant** (Review Focus #2).
- `move_paths` moves files/folders with collision renaming and **rejects moving a directory into itself or a descendant** (Review Focus #2).
- `read_binary_file` rejects files larger than 25 MB with a clear `"File exceeds 25 MB limit"` error (Review Focus #3).
- `MediaRegistry` (`media_stream.rs`) authorizes a path to a token, serves HTTP `Range: bytes=0-9` with `206 Partial Content` + `Content-Range`, rejects unauthorized tokens with `403`, and revokes cleanly.

- [ ] **Step 3: Run Rust tests to verify they fail**

Run: `cargo test -p tony-the-cat-desktop --test file_ops`
Expected: FAIL (modules/functions not implemented).

- [ ] **Step 4: Implement `file_ops.rs`, `media_stream.rs`, `cockpit.rs` updates, `lib.rs` commands/protocol, and `types.ts`**

- In `cockpit.rs`, extend `DirEntryItem` with `modified_ms: Option<u64>` and `is_hidden: bool`. Mark dotfiles, `.git`, `node_modules`, `target` (and on Windows `FILE_ATTRIBUTE_HIDDEN`) as `is_hidden = true`; filter them out when `!include_hidden`.
- In `file_ops.rs`, implement name validation, collision name generator (`stem copy.ext`, `stem copy 2.ext`), canonical self/descendant check, recursive copy, move with copy+remove cross-device fallback, `trash::delete_all`, 25 MB capped binary read, and `calamine::open_workbook_auto` spreadsheet reader (default row cap 2,000 rows per sheet).
- In `media_stream.rs`, implement `MediaRegistry` (thread-safe `HashMap<String, PathBuf>` with UUID tokens) and `handle_media_request` supporting full `200 OK` and `206 Partial Content` byte-range reads + MIME detection by extension.
- In `lib.rs`, register `.register_uri_scheme_protocol("tonyfile", ...)` on the Tauri builder, manage `MediaRegistry`, register all new commands in `generate_handler!`, and update `list_dir_entries(path: String, include_hidden: Option<bool>)`.
- In `apps/cockpit/src/types.ts`, update `DirEntryItem` and add `BinaryFileResult`, `SpreadsheetSheet`, `SpreadsheetData`, and all `api.*` wrappers.

- [ ] **Step 5: Run Rust tests to verify they pass**

Run: `cargo test -p tony-the-cat-desktop`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/cockpit/src-tauri/Cargo.toml Cargo.lock apps/cockpit/src-tauri/src/file_ops.rs apps/cockpit/src-tauri/src/media_stream.rs apps/cockpit/src-tauri/src/cockpit.rs apps/cockpit/src-tauri/src/lib.rs apps/cockpit/src-tauri/tests/file_ops.rs apps/cockpit/src/types.ts
git commit -m "feat: add file operations, hidden listing, calamine spreadsheets, and tonyfile streaming"
```

---

### Task 5: File Explorer Overhaul (Breadcrumbs, History, Multi-Select, CRUD, Clipboard, Color-Coded Icons)

**Files:**
- Create: `apps/cockpit/src/lib/fileIcons.ts`
- Create: `apps/cockpit/src/lib/fileClipboard.ts`
- Create: `apps/cockpit/src/components/FileExplorerView.tsx`
- Create: `apps/cockpit/src/components/FileExplorerView.test.tsx`
- Modify: `apps/cockpit/src/components/PaneViews.tsx`
- Modify: `apps/cockpit/src/components/panes.css`

**Interfaces:**
- Consumes: `api.listDirEntries`, `api.createFile`, `api.createDir`, `api.renamePath`, `api.trashPaths`, `api.copyPaths`, `api.movePaths`, `api.openPathDefault`, `api.revealPath` from `../types`; `--color-syn-*` tokens from `index.css`.
- Produces:
  - `export function fileIconSpec(name: string, isDir: boolean): { icon: LucideIcon; colorVar: string }` in `lib/fileIcons.ts`.
  - `export function useFileClipboard(): { mode: "copy" | "cut"; paths: string[] } | null`, `setFileClipboard`, `clearFileClipboard` in `lib/fileClipboard.ts`.
  - `export function FileExplorerView(...)` with the same props as before (`rootDir`, `focused`, `focusRequestSeq`, `onOpenFile`), re-exported from `PaneViews.tsx`.

- [ ] **Step 1: Write failing tests in `apps/cockpit/src/components/FileExplorerView.test.tsx`**

Cover:
- **Single-click selects, double-click opens** (file calls `onOpenFile`, folder navigates into dir).
- **Multi-select:** `Ctrl+Click` selects 2 items; `Shift+Click` selects range; `Ctrl+A` selects all visible items.
- **Hidden files:** calls `listDirEntries(rootDir, false)` by default; clicking `Show hidden` button calls `listDirEntries(rootDir, true)` and dims hidden rows (`data-hidden="true"`).
- **Navigation:** clicking a parent breadcrumb segment jumps to that ancestor; Back and Forward buttons step through history (capped at 50); Home button returns to `rootDir`.
- **Stale response guard (Review Focus #4):** slow first `listDirEntries` resolving after a faster second navigation does not overwrite the newer directory's entries.
- **CRUD & Clipboard:** New File and New Folder inline inputs call `createFile` / `createDir`; `F2` inline rename calls `renamePath`; `Ctrl+C` / `Ctrl+X` + `Ctrl+V` calls `copyPaths` / `movePaths` (cut items marked `data-cut="true"`); `Delete` opens confirmation dialog ("Move 2 items to Trash?") and confirms via `trashPaths`.
- **Color-coded icons:** code, image, PDF, Excel, Word, PowerPoint, video, and folder rows render icons using CSS variable colors (no hardcoded hex).

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --dir apps/cockpit test -- --run src/components/FileExplorerView.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement `fileIcons.ts`, `fileClipboard.ts`, `FileExplorerView.tsx`, and CSS**

- `fileIcons.ts`: map folder and extensions (`.ts/.tsx/.js/.rs/.py/...`, images, video, `.pdf`, `.docx`, `.xlsx/.xls`, `.pptx`, `.csv/.tsv`, `.md`, `.json/.toml/.yaml`, archives) to Lucide icons + CSS variable names (`var(--color-accent)`, `var(--color-syn-keyword)`, `var(--color-syn-string)`, `var(--color-syn-number)`, `var(--color-syn-type)`, `var(--color-syn-func)`, `var(--color-bad)`, `var(--color-soft)`).
- `fileClipboard.ts`: lightweight module-level `useSyncExternalStore` holding `{ mode: "copy" | "cut"; paths: string[] } | null` (paths only, zero file bytes).
- `FileExplorerView.tsx`:
  - Toolbar: Back, Forward, Up, Home, clickable breadcrumb buttons, New File, New Folder, Show Hidden toggle (`Eye` / `EyeOff`), Sort selector (`Name`, `Modified`, `Size`), Refresh.
  - Inline filter input (`Filter files...`).
  - Selection state (`selectedPaths: Set<string>`, `anchorPath: string | null`) supporting single-click, `Ctrl/Meta+Click`, `Shift+Click`, `Shift+Arrow`, `Ctrl+A`, double-click / `Enter` to open, `Backspace` up, `F2` rename, `Delete` trash confirmation dialog, `Ctrl+C`/`X`/`V`.
  - Inline input row for creating files/folders and renaming.
  - Full right-click `ContextMenu` adapting labels for single vs multi-select (`Move 3 items to Trash`).
- Re-export `FileExplorerView` from `PaneViews.tsx` and update existing `PaneViews.test.tsx` file-explorer tests for double-click open.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --dir apps/cockpit test -- --run src/components/FileExplorerView.test.tsx src/components/PaneViews.test.tsx src/lib/theme.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/cockpit/src/lib/fileIcons.ts apps/cockpit/src/lib/fileClipboard.ts apps/cockpit/src/components/FileExplorerView.tsx apps/cockpit/src/components/FileExplorerView.test.tsx apps/cockpit/src/components/PaneViews.tsx apps/cockpit/src/components/PaneViews.test.tsx apps/cockpit/src/components/panes.css
git commit -m "feat: overhaul file explorer with multi-select, breadcrumbs, CRUD, clipboard, and color-coded icons"
```

---

### Task 6: CodeMirror 6 Text & Code Editor Upgrade

**Files:**
- Modify: `apps/cockpit/package.json`
- Create: `apps/cockpit/src/components/editor/CodeMirrorEditor.tsx`
- Modify: `apps/cockpit/src/components/PaneViews.tsx`
- Modify: `apps/cockpit/src/components/panes.css`
- Modify: `apps/cockpit/src/components/PaneViews.test.tsx`

**Interfaces:**
- Consumes: `--color-*` and `--color-syn-*` CSS variables from `index.css`; `TextEditorView` draft/save/conflict logic in `PaneViews.tsx`.
- Produces:
  - `export function CodeMirrorEditor({ value, filePath, readOnly, wordWrap, onChange, onSave, focusSeq }: CodeMirrorEditorProps): JSX.Element` (lazy-loaded via `React.lazy` in `TextEditorView`).

- [ ] **Step 1: Install CodeMirror 6 packages**

Run: `pnpm --dir apps/cockpit add @codemirror/view @codemirror/state @codemirror/commands @codemirror/search @codemirror/language @codemirror/autocomplete @lezer/highlight @codemirror/lang-javascript @codemirror/lang-rust @codemirror/lang-python @codemirror/lang-json @codemirror/lang-html @codemirror/lang-css @codemirror/lang-markdown @codemirror/lang-yaml @codemirror/lang-xml @codemirror/lang-sql`

- [ ] **Step 2: Write failing tests in `apps/cockpit/src/components/PaneViews.test.tsx`**

Verify for `TextEditorView`:
- Editing text updates dirty state, persists debounced drafts, and saves on `Ctrl+S` or Save button.
- Word-wrap toggle button in header toggles wrapping without losing content or cursor.
- External file conflict banner (`Load the new file` / `Keep mine`) and mixed line-ending banner still work identically.
- Changing `data-profile` / `html.light` (Review Focus #5) does **not** unmount the editor or lose unsaved edits.

- [ ] **Step 3: Implement `apps/cockpit/src/components/editor/CodeMirrorEditor.tsx` and wire into `TextEditorView`**

- Build a single `EditorView.theme(...)` + `HighlightStyle.define(...)` referencing **only** `var(--color-ink)`, `var(--color-soft)`, `var(--color-faint)`, `var(--color-selected)`, `var(--color-accent)`, `var(--color-line)`, and `var(--color-syn-*)` so live theme switching works purely via CSS with zero remounting.
- Dynamically `import()` the matching `@codemirror/lang-*` extension in a `Compartment` based on `filePath` extension.
- Include `lineNumbers()`, `highlightActiveLine()`, `highlightActiveLineGutter()`, `foldGutter()`, `bracketMatching()`, `closeBrackets()`, `history()`, `search()`, `keymap.of([indentWithTab, ...defaultKeymap, ...historyKeymap, ...searchKeymap, ...foldKeymap, { key: "Mod-s", run: () => { onSave(); return true; } }])`, and a `Compartment` for `EditorView.lineWrapping` controlled by `wordWrap`.
- Wire `React.lazy(() => import("./editor/CodeMirrorEditor"))` into `TextEditorView` in `PaneViews.tsx` with a compact `Wrap` toggle button in `InHeader`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --dir apps/cockpit test -- --run src/components/PaneViews.test.tsx src/lib/theme.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/cockpit/package.json apps/cockpit/pnpm-lock.yaml apps/cockpit/src/components/editor/CodeMirrorEditor.tsx apps/cockpit/src/components/PaneViews.tsx apps/cockpit/src/components/panes.css apps/cockpit/src/components/PaneViews.test.tsx
git commit -m "feat: upgrade text editor to lazy-loaded CodeMirror 6 with live theme tokens"
```

---

### Task 7: Multi-Format Lazy-Loaded File Viewers (Image, SVG, Video, CSV, Markdown, PDF, DOCX, Excel, PPTX)

**Files:**
- Modify: `apps/cockpit/package.json`
- Create: `apps/cockpit/src/lib/fileKind.ts`
- Create: `apps/cockpit/src/lib/fileKind.test.ts`
- Create: `apps/cockpit/src/components/viewers/ImageViewer.tsx`
- Create: `apps/cockpit/src/components/viewers/SvgViewer.tsx`
- Create: `apps/cockpit/src/components/viewers/VideoViewer.tsx`
- Create: `apps/cockpit/src/components/viewers/CsvViewer.tsx`
- Create: `apps/cockpit/src/components/viewers/MarkdownViewer.tsx`
- Create: `apps/cockpit/src/components/viewers/PdfViewer.tsx`
- Create: `apps/cockpit/src/components/viewers/DocxViewer.tsx`
- Create: `apps/cockpit/src/components/viewers/ExcelViewer.tsx`
- Create: `apps/cockpit/src/components/viewers/PptxViewer.tsx`
- Create: `apps/cockpit/src/components/viewers/UnsupportedFileView.tsx`
- Create: `apps/cockpit/src/components/FileViewerPane.tsx`
- Create: `apps/cockpit/src/components/FileViewerPane.test.tsx`
- Modify: `apps/cockpit/src/components/CockpitCanvas.tsx`
- Modify: `apps/cockpit/src/components/panes.css`

**Interfaces:**
- Consumes: `api.readBinaryFile`, `api.readSpreadsheet`, `api.readTextFile`, `api.authorizeMediaPath`, `api.revokeMediaPath`, `api.openPathDefault` from `../types`; `TextEditorView` from `./PaneViews`.
- Produces:
  - `export type FileViewerKind = "text" | "image" | "svg" | "video" | "csv" | "markdown" | "pdf" | "docx" | "excel" | "pptx" | "binary";`
  - `export function classifyFile(filePath: string | null): FileViewerKind;`
  - `export function FileViewerPane(props: TextEditorViewProps): JSX.Element`

- [ ] **Step 1: Install viewer dependencies**

Run: `pnpm --dir apps/cockpit add pdfjs-dist mammoth fflate marked dompurify && pnpm --dir apps/cockpit add -D @types/dompurify`

- [ ] **Step 2: Write failing tests in `fileKind.test.ts` and `FileViewerPane.test.tsx`**

In `fileKind.test.ts`:
- Assert extension classification for every requested format (`png/jpg/webp/avif` -> `image`, `svg` -> `svg`, `mp4/webm/mov` -> `video`, `csv/tsv` -> `csv`, `md/markdown` -> `markdown`, `pdf` -> `pdf`, `docx` -> `docx`, `xlsx/xls` -> `excel`, `pptx` -> `pptx`, `rs/ts/json/txt` -> `text`, `exe/zip/bin` -> `binary`).

In `FileViewerPane.test.tsx`:
- **XSS safety (Review Focus #1):**
  - `SvgViewer` renders via `<img src="blob:...">` (never `dangerouslySetInnerHTML`) and revokes the object URL on unmount.
  - `MarkdownViewer` and `DocxViewer` strip `<script>` and `onerror` handlers via DOMPurify.
- **Toggle to edit:** `SvgViewer`, `CsvViewer`, and `MarkdownViewer` switch between preview/table and `TextEditorView` on click.
- **Video streaming lifecycle:** `VideoViewer` calls `api.authorizeMediaPath(filePath)` on mount, renders `<video controls src="tonyfile://...">`, and calls `api.revokeMediaPath(token)` on unmount.
- **Oversized / corrupt file fallback (Review Focus #3):** When `readBinaryFile` rejects with `"File exceeds 25 MB limit"`, renders the fallback card with an `Open in default app` button calling `api.openPathDefault(filePath)`.
- **Excel viewer:** Calls `api.readSpreadsheet(filePath)`, renders sheet tabs and table rows, and displays truncation notice when `truncated: true`.
- **PPTX viewer:** Extracts slide text from a minimal mock `.pptx` zip buffer and shows `Open in default app` button.

- [ ] **Step 3: Run tests to verify they fail**

Run: `pnpm --dir apps/cockpit test -- --run src/lib/fileKind.test.ts src/components/FileViewerPane.test.tsx`
Expected: FAIL.

- [ ] **Step 4: Implement `fileKind.ts`, all viewer components, `FileViewerPane.tsx`, and wire into `CockpitCanvas.tsx`**

- Use `React.lazy` in `FileViewerPane.tsx` for every heavy viewer (`PdfViewer`, `DocxViewer`, `ExcelViewer`, `PptxViewer`, `MarkdownViewer`, `CsvViewer`, `ImageViewer`, `SvgViewer`, `VideoViewer`) so none of their dependencies load on startup.
- `PdfViewer`: render only the active page canvas via `pdfjs-dist` (bundled worker via `new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url)`), destroy `PDFDocumentProxy` on unmount/path change.
- `PptxViewer`: unzip via `fflate.unzipSync`, parse `ppt/slides/slide*.xml` in slide-number order extracting `<a:t>` text runs and `ppt/media/*` images (revoking image object URLs on unmount), plus prominent `Open in default app` button.
- `ImageViewer` & `SvgViewer`: create Blob object URLs and always call `URL.revokeObjectURL` in `useEffect` cleanup.
- Replace `<TextEditorView ... />` with `<FileViewerPane ... />` in `apps/cockpit/src/components/CockpitCanvas.tsx`.

- [ ] **Step 5: Run full frontend + Rust test suites and production build**

Run: `pnpm --dir apps/cockpit test -- --run && pnpm --dir apps/cockpit build && cargo test --workspace`
Expected: All Vitest tests pass, `tsc && vite build` succeeds with separate lazy chunks for viewers/CodeMirror, and all Rust workspace tests pass.

- [ ] **Step 6: Commit**

```bash
git add apps/cockpit/package.json apps/cockpit/pnpm-lock.yaml apps/cockpit/src/lib/fileKind.ts apps/cockpit/src/lib/fileKind.test.ts apps/cockpit/src/components/viewers apps/cockpit/src/components/FileViewerPane.tsx apps/cockpit/src/components/FileViewerPane.test.tsx apps/cockpit/src/components/CockpitCanvas.tsx apps/cockpit/src/components/panes.css
git commit -m "feat: add lazy-loaded multi-format file viewers for images, video, SVG, CSV, Markdown, PDF, and Office files"
```
