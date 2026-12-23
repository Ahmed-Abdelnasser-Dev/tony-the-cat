# File Explorer and viewers follow-up: plan

Spec: `docs/superpowers/specs/2026-12-23-themes-ui-explorer-design.md`, plus the user's requests of 2026-12-23
(progress for copy/paste, audio files, a switch between explorer views) and the gaps found by testing the real app.

Lanes A, B and C run at the same time, each in its own git worktree and branch; tasks inside a lane run in order.
Lane D starts after A, B and C are merged into `feat/themes-ui-explorer`.

## Global Constraints

- App code is in `apps/cockpit` (React in `src`, Rust in `src-tauri`). Follow `CLAUDE.md`, `docs/memory-guideline.md` and `GLOSSARY.md`.
- Test first: watch each test fail for the right reason, then write the code. All suites pass at the end, with no warnings.
- Colors only from `--color-*` variables. Reuse `components/ui`. Every icon button has a label. Respect reduced motion (`html[data-still]`, `prefers-reduced-motion`).
- UI text is short, plain English, in the style already there.
- HTML from documents only through `viewers/SafeDocument.tsx`; links never navigate the app window.
- Viewer libraries stay lazy-loaded. Every cache, watcher, listener, thread and map is capped or removed with its Pane.
- Deleting always goes to the trash after a question. Unsaved text is never lost or overwritten. No partial copy is left behind.
- Code works on Linux and Windows (`#[cfg]` where they differ).
- Commit on the current branch only. Never push, merge, rebase or touch another worktree.
- `@tanstack/react-virtual` is already installed: use it wherever only visible rows should be drawn.

## Task A1: Progress for copy, move and trash

Files: `src-tauri/src/file_jobs.rs` (new), `src-tauri/src/file_ops.rs`, `src-tauri/src/lib.rs`, `src/lib/fileJobs.ts` (new store), `src/components/FileJobs.tsx` (new), `src/App.tsx`, `src/components/FileExplorerView.tsx`, `src/types.ts`.

- Replace the commands `copy_paths`, `move_paths`, `trash_paths` with `start_file_job(kind: "copy"|"move"|"trash", sources, destDir: null for trash) -> job id` and `cancel_file_job(id)`. The work runs on its own thread.
- Event `file-job` to `main`: `{ id, kind, state: "running"|"done"|"failed"|"cancelled", current: string|null, items_done, items_total, bytes_done, bytes_total, results: string[], error: string|null }`. At most 10 per second while running, and always one final event. `results` are the created or moved paths, on the final event.
- Total size is counted first (cancellable). Files are copied in chunks (1 MiB) so progress and Cancel work inside one large file; keep permissions and modified time. A move on the same disk stays a rename.
- Cancel or failure: the item in progress is taken back completely; finished items stay and are in `results`. For a move across disks the original is removed only after its copy is complete. `error` says which item failed.
- Keep the rules tested in `tests/file_ops.rs` (names on collision, links stay links, no folder into itself, same-folder move changes nothing, sockets and pipes refused).
- `fileJobs.ts` holds the jobs outside any Pane, so progress survives changing folder, Pane or project. Finished jobs are dropped from it.
- UI: a small card, bottom right of the window but never over the cat corner or a native browser page (see `lib/pageLayer.ts` for how pages are kept clear). It shows after 400 ms: "Copying 3 of 12", current file name, bar, bytes done / total, and Cancel. Several jobs stack. It is announced politely to screen readers, not on every update.
- When a job ends: `tell("good", "Copied 12 items")` / `"Moved ..."` / `"Moved ... to Trash"`; failure: `tell("bad", ...)` naming the item and how many finished; cancelled: `tell("note", ...)`.
- Ctrl+C says `Ready to paste: 3 items`, Ctrl+X says `Ready to move: 3 items`.
- A cut clipboard is cleared when its paste starts, so a second paste cannot start it again; if the job fails or is cancelled, the paths that did not move go back into the clipboard unless it holds something newer.
- Every explorer showing the destination or a source folder refreshes when a job ends in any way. After a paste into the shown folder, the new items are selected.
- Quitting while a job runs may leave its item half copied: copy to a hidden temporary name beside the target (`.<name>.tony-<id>.tmp`) and rename when complete, for files and folders.

## Task A2: Explorer state, drawing only visible rows, Details view, keyboard

Files: `src/components/FileExplorerView.tsx`, new files in `src/components/explorer/`, `src/lib/explorerSettings.ts` (new), `src/lib/fileKind.ts`, `src/components/panes.css`.

- `FileExplorerView.tsx` is over 850 lines. Move toolbar, breadcrumbs and rows into `src/components/explorer/`. Behaviour and existing tests stay.
- Views `"list" | "details"` now (`"grid"` comes in A3), with a view button in the toolbar that opens a menu with the current view checked.
- Details: columns Name, Size, Modified, Type. Clicking a header sorts by it, clicking again reverses. The direction also applies to the sort menu in the other views. Folders always come first. Narrow panes hide Type, then Modified.
- Only visible rows are drawn, in every view. Goal: a folder of 5,000 files opens in under 500 ms and a click takes under 30 ms, measured in the real app. Tooltips, rename, context menu, focus after rename / entering a folder, and Shift ranges keep working for rows that are not drawn.
- Accessibility: `role="listbox"` with `role="option"` rows (Details: `grid` with rows and column headers with `aria-sort`), correct `aria-selected`, `aria-setsize`, `aria-posinset`, one Tab stop. Update existing tests that look rows up by `button`.
- Keyboard: Home, End, PageUp, PageDown (with Shift: extend), and typing the first letters goes to the match (700 ms pause resets). Do not break Ctrl+A/C/X/V, F2, Delete, Backspace, Enter.
- Remember view, sort, direction and show-hidden for all explorers (localStorage), and the current folder per Pane (in memory plus localStorage, max 50 Panes, oldest dropped). `FileExplorerView` gets the Pane id. If the remembered folder is gone, open the project root.
- Creating a file or folder that is hidden while hidden files are off: turn Show hidden on, select the new item, and `tell("note", "Hidden files are shown now")`.

## Task A3: Grid view with thumbnails

Files: `src/components/explorer/`, `src/components/panes.css`, `src-tauri/src/thumbnails.rs` (new), `src-tauri/src/lib.rs`, `src/types.ts`.

- View `"grid"`: tiles with a large icon and the name on at most two lines, columns follow the pane width, only visible tiles drawn. Selection, rename, context menu, cut and hidden looks, and focus work as in the list.
- Arrow keys move in two dimensions; Shift extends; Home, End, PageUp, PageDown and typing work.
- Thumbnails for png, jpg, jpeg, gif, webp, bmp: command `thumbnail(path, modifiedMs) -> bytes` made in Rust (`image` crate, only needed formats), longest side 192 px. Refuse files over 40 MB or 80 megapixels before decoding. At most 4 at once. SVG and others keep their icon.
- Asked for only while the tile is visible; requests for tiles scrolled away are dropped before they start. Rust keeps no cache. The page keeps at most 200 object URLs, least recently used removed and revoked, all revoked when the Pane unmounts. A failed thumbnail shows the icon.

## Task B1: Audio, raw binary reads, image zoom, keyboard focus in viewers

Files: `src/components/viewers/`, `src/components/FileViewerPane.tsx`, `src/lib/fileKind.ts`, `src-tauri/src/file_ops.rs`, `src-tauri/src/lib.rs`, `src/types.ts`, memory manager files.

- Kind `"audio"`: mp3, wav, ogg, oga, opus, flac, m4a, aac. `AudioViewer.tsx`: file name, play/pause, seek, elapsed / total time, volume and mute, "Open in default app". Own controls from `components/ui` style, keyboard usable. Streams like `VideoViewer` (`authorizeMediaPath`, `revokeMediaPath`). MIME types for all of them in `mime_for_path`.
- An audio or video Pane that is playing must not be put to sleep automatically: report it through the existing signals of the memory manager (`audio` makes it Never-auto, extend `loss_class` for `Editor`), with policy tests. Hiding the project stops playback today because the Pane unmounts: keep that, and remember the position while the app runs (max 50 files).
- `read_binary_file` returns raw bytes (`tauri::ipc::Response`) instead of base64. The page derives the MIME type from the extension. Remove `lib/base64.ts` decoding where unused. The 25 MB cap and its message stay.
- Image: the first zoom step starts at the size shown now, not 100%. Ctrl+wheel zooms around the pointer; dragging pans when the image is larger than the pane. Fit and 100% buttons show which is active.
- Focusing a viewer Pane with the keyboard (`focused`, `focusRequestSeq`) puts the focus on its scroll area, so arrows, PageUp/PageDown and Home/End scroll. PDF and PowerPoint: Left/Right change page. A visible focus ring, only for keyboard focus.

## Task B2: Markdown, PDF, PowerPoint

Files: `src/components/viewers/{MarkdownViewer,SafeDocument,PdfViewer,PptxViewer}.tsx`, `src/components/panes.css`.

- Markdown: style tables, lists, task lists, quotes, rules, h4-h6 and images (max width 100%). Headings get GitHub-style ids (duplicates numbered) and `#section` links scroll to them. Front matter (`---` block at the start) is not shown as text.
- Local images in Markdown (relative or absolute path, not a URL) load through `readBinaryFile` into object URLs, at most 50 per document, each only when near the visible area, revoked on change and unmount. Images from the web are not loaded by themselves: show a "Load web images" button in the bar when there are any.
- PDF: sharp on HiDPI screens (`devicePixelRatio`, canvas area capped at 16 megapixels); all pages in one scrolling column, only pages near the visible area drawn and others released; page number field to go to a page; "Fit width" and zoom; selectable text (pdf.js text layer); Ctrl+F search with next / previous and count; password-protected files ask for the password. Include CMaps and standard fonts from `pdfjs-dist` as local assets.
- PowerPoint: unpack only slide XML, relations and the media of the slide shown (fflate `filter`), object URLs revoked when the slide changes. Skip media over 25 MB unpacked.

## Task B3: Tables and spreadsheets

Files: `src/components/viewers/{CsvViewer,ExcelViewer}.tsx`, `src/components/viewers/DataTable.tsx` (new), `src-tauri/src/file_ops.rs`, `src-tauri/src/lib.rs`, `src/types.ts`.

- `DataTable`: shared by CSV and Excel, draws only visible rows, sticky header, row numbers, sortable columns (both), long cells cut off with the full text as tooltip. Goal: the 3,000 x 60 CSV opens in under 500 ms in the real app.
- At most 200 columns, with a notice when there are more. Rows longer than the header are shown, not cut. CSV: ignore a byte order mark; for `.csv` find out whether the separator is comma, semicolon or tab. Raise the CSV cap from 2,000 to 50,000 rows with the existing kind of notice.
- Spreadsheets: refuse files over 25 MB with the same message as binary files. `read_spreadsheet(path, sheet: name|null, maxRows)` returns all sheet names and the rows of one sheet; the page loads a sheet when its tab is chosen. A chart sheet or a sheet that cannot be read shows a message for that sheet only.

## Task C1: Editor and gauges

Files: `src/components/editor/CodeMirrorEditor.tsx`, `src/components/PaneViews.tsx`, `src/components/ui/SemiCircleGauge.tsx`, `src/components/panes.css`, `src/components/ui/ui.css`.

- Ctrl+H opens find and replace with the replace field focused. Check that it does not clash with Tony's shortcuts.
- Several cursors: `allowMultipleSelections`, rectangular selection, Alt+click adds a cursor, Ctrl+D selects the next match.
- Highlighting, loaded only when needed: toml, sh/bash/zsh/fish, Dockerfile, Makefile if available, go, c/cpp/h/hpp, java, lua, ini/conf/env. Use `@codemirror/lang-*` or `@codemirror/legacy-modes`. File names without extension (Dockerfile, Makefile, .bashrc, .env) are recognised.
- Large files: typing must not copy the whole text on every key. The editor tells the pane that it changed; the text is read when a draft is saved (debounced), on save, on preview and on unmount. "Unsaved" stays right, including after undoing back to the saved text (compare documents with `Text.eq`, not strings). Drafts, unmount flush, conflict banner, reload, mixed line endings and preview of unsaved text keep working. Goal: under 16 ms per key in the 3.4 MB file, measured in the real app.
- System pane: the three gauges stay in one row down to a 260 px wide pane (smaller gauges, text cut off).
- An unavailable gauge has no `aria-valuenow` and has `aria-valuetext="Not available"`.

## Task D1: Live refresh

Files: `src-tauri/src/file_watch.rs` (new), `src-tauri/src/lib.rs`, `src/lib/fileWatch.ts` (new), explorer, `PaneViews.tsx`, viewers.

- `notify` crate. Commands `watch_path(path)` / `unwatch_path(path)`, counted per path, not recursive; a file is watched through its folder so that saving by rename is seen. Event `paths-changed { paths }`, collected for 200 ms, at most one per 500 ms per folder during storms. At most 64 watched folders; past that, and when a watch fails, refresh when the window gets the focus.
- `fileWatch.ts`: `useWatchedPath(path, onChange)`; the only place that talks to those commands. Everything is unwatched on unmount and when the window reloads.
- Explorer: the shown folder refreshes by itself. Selection, scroll, focus, filter and a rename or new name being typed stay. No spinner for these refreshes. If the shown folder is removed, go to the nearest folder that exists and say so.
- Editor: without unsaved changes the new text is loaded in place, keeping cursor and scroll; with unsaved changes the existing conflict banner appears. Tony's own save never triggers either. A deleted file shows the banner and keeps the text.
- Read-only viewers reload in place, keeping page, zoom, sheet and scroll. When the file is gone they show "File moved or removed" and come back if it returns.

## Task D2: Memory tests and documents

Files: `src-tauri/src/memory/`, frontend tests, `docs/memory-guideline.md`, the spec's Memory Statement.

- Policy tests: read-only viewer Panes are Free and sleep; playing media does not; a dirty editor does not.
- Round trip: an unsaved draft survives sleep and wake with nothing lost, through the preview and through the editor; every viewer releases object URLs, PDF documents, media tokens, watches and thumbnails on unmount.
- Update the memory guideline and the Memory Statement with what tasks A1 to D1 hold, their caps and constants, taken from the code.
