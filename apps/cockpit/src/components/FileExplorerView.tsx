import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { setShowHidden, useExplorerSettings } from "../lib/explorerSettings";
import { setFileClipboard, useFileClipboard } from "../lib/fileClipboard";
import { onJobEnd, pasteClipboard, startJob } from "../lib/fileJobs";
import { useWatchedPath } from "../lib/fileWatch";
import { tell } from "../lib/news";
import { basename, parentDir } from "../lib/paths";
import { useThumbnailOwner } from "../lib/thumbnails";
import { api, type DirEntryItem } from "../types";
import { ContextMenu } from "./ContextMenu";
import { DetailsView } from "./explorer/DetailsView";
import { hiddenByName, sameEntries, sortEntries, validateEntryName } from "./explorer/entries";
import { ExplorerToolbar } from "./explorer/ExplorerToolbar";
import { GridView } from "./explorer/GridView";
import { ListView } from "./explorer/ListView";
import { menuItems, type ExplorerActions } from "./explorer/menuItems";
import { NameField } from "./explorer/NameField";
import type { ItemsViewHandle, ItemsViewProps } from "./explorer/types";
import { useFolderHistory } from "./explorer/useFolderHistory";
import { useSelection } from "./explorer/useSelection";
import { Button, Dialog, IconButton } from "./ui";

type InlineAction =
  | { kind: "create-file" }
  | { kind: "create-dir" }
  | { kind: "rename"; item: DirEntryItem };

/** A longer pause starts a new name to go to. */
const TYPING_PAUSE_MS = 700;

/** The nearest folder above a removed one, or null while `dir` is still where it was. */
async function nearestFolder(dir: string): Promise<string | null> {
  for (let up = parentDir(dir); up !== null; up = parentDir(up)) {
    const list = await api.listDirEntries(up, true).catch(() => null);
    if (list) return list.some((item) => item.path === dir) ? null : up;
  }
  return null;
}

export function FileExplorerView({
  paneId,
  rootDir,
  focused = false,
  focusRequestSeq = 0,
  onOpenFile,
}: {
  /** The Pane whose folder is remembered. */
  paneId?: string;
  rootDir: string;
  focused?: boolean;
  focusRequestSeq?: number;
  onOpenFile: (path: string) => void;
}) {
  const { view, sort, descending, hidden } = useExplorerSettings();
  const folder = useFolderHistory(paneId, rootDir);
  const { currentDir, settle } = folder;
  const [entries, setEntries] = useState<DirEntryItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [inlineAction, setInlineAction] = useState<InlineAction | null>(null);
  const [inlineValue, setInlineValue] = useState("");
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [trashPending, setTrashPending] = useState<string[] | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; item: DirEntryItem | null } | null>(null);

  const clipboard = useFileClipboard();
  const thumbnails = useThumbnailOwner();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<ItemsViewHandle | null>(null);
  const typedRef = useRef({ text: "", at: 0 });

  const visibleEntries = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const filtered = q ? entries.filter((item) => item.name.toLowerCase().includes(q)) : entries;
    return sortEntries(filtered, sort, descending);
  }, [entries, filter, sort, descending]);

  const { selected, selectedItems, anchor, cursorIndex, setCursor, only, clear, toggle, extendTo, all, drop } =
    useSelection(visibleEntries);

  useEffect(() => {
    clear();
    setInlineAction(null);
    setFilter("");
  }, [rootDir, clear]);

  /** A press in this view is under way. It puts the keyboard where it lands. */
  const pressedRef = useRef(false);
  const press = () => {
    pressedRef.current = true;
    typedRef.current.text = "";
    const ends = ["pointerup", "pointercancel"] as const;
    const end = () => {
      pressedRef.current = false;
      for (const type of ends) window.removeEventListener(type, end, true);
    };
    for (const type of ends) window.addEventListener(type, end, true);
  };

  useEffect(() => {
    if (!focused || focusRequestSeq === 0 || pressedRef.current) return;
    if (visibleEntries.length > 0 && viewRef.current) viewRef.current.focus(cursorIndex);
    else rootRef.current?.focus();
  }, [focused, focusRequestSeq]);

  // Only the latest listing may update the view: a slow folder can answer after a newer one.
  const loadSeqRef = useRef(0);
  /** The folder whose answer is on screen. */
  const [shownDir, setShownDir] = useState<string | null>(null);
  /** The last folder that listed well: if it stops doing so, it may have been removed. */
  const listedRef = useRef<string | null>(null);
  /** The row with the keyboard over a listing that was not asked for. */
  const heldRowRef = useRef<string | null>(null);
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const onRemovedRef = useRef<(dir: string, now: string) => void>(() => {});
  const load = useCallback(
    /** `quiet`: the folder changed on disk, so it is listed again without a word. */
    async (dir: string, includeHidden: boolean, quiet = false) => {
      const seq = ++loadSeqRef.current;
      const isLatest = () => seq === loadSeqRef.current;
      if (!quiet) setLoading(true);
      try {
        const list = await api.listDirEntries(dir, includeHidden);
        if (!isLatest()) return;
        const row = document.activeElement?.closest<HTMLElement>(".explorer-row");
        const changes = !sameEntries(entriesRef.current, list);
        if (quiet && changes && row && rootRef.current?.contains(row)) {
          // A row that moves or goes drops the keyboard. The list holds it when the file is gone.
          if (list.some((item) => item.path === row.title)) heldRowRef.current = row.title;
          else rootRef.current.focus();
        }
        listedRef.current = dir;
        setEntries((shown) => (sameEntries(shown, list) ? shown : list));
        setError(null);
        settle(true);
      } catch (e) {
        if (!isLatest() || settle(false)) return;
        if (listedRef.current === dir) {
          const near = await nearestFolder(dir);
          if (!isLatest()) return;
          if (near !== null) return onRemovedRef.current(dir, near);
        }
        setError(String(e));
      } finally {
        if (isLatest()) {
          setLoading(false);
          setShownDir(dir);
        }
      }
    },
    [settle]
  );

  useEffect(() => {
    typedRef.current.text = "";
  }, [currentDir]);

  // The other view starts at the top: bring the cursor back into it.
  const viewShownRef = useRef(view);
  useEffect(() => {
    if (viewShownRef.current === view) return;
    viewShownRef.current = view;
    viewRef.current?.reveal(cursorIndex);
  }, [view]);

  useEffect(() => {
    void load(currentDir, hidden);
  }, [currentDir, hidden, load]);

  // A name being typed would lose the keyboard if the rows moved, so listing again waits for it.
  const staleRef = useRef(false);
  const typing = inlineAction !== null;
  useWatchedPath(
    currentDir,
    () => {
      if (!typing) return load(currentDir, hidden, true);
      staleRef.current = true;
    },
    { catchUp: true },
  );
  useEffect(() => {
    if (typing || !staleRef.current) return;
    staleRef.current = false;
    void load(currentDir, hidden, true);
  }, [typing]);

  useLayoutEffect(() => {
    const held = heldRowRef.current;
    heldRowRef.current = null;
    if (!held || (document.activeElement && document.activeElement !== document.body)) return;
    const rows = rootRef.current?.querySelectorAll<HTMLElement>(".explorer-row") ?? [];
    [...rows].find((row) => row.title === held)?.focus({ preventScroll: true });
  }, [entries]);

  // The row or field with the keyboard goes away with a new folder, name or answer. The keyboard
  // then goes to the file it was about, or stays in this list.
  const refocusRef = useRef(false);
  useEffect(() => {
    if (!refocusRef.current || loading || shownDir !== currentDir || inlineAction) return;
    refocusRef.current = false;
    const active = document.activeElement;
    if (active && active !== document.body && active !== rootRef.current) return;
    const atCursor = selected.has(visibleEntries[cursorIndex]?.path);
    const index = atCursor ? cursorIndex : visibleEntries.findIndex((item) => selected.has(item.path));
    if (index >= 0) viewRef.current?.focus(index);
    else rootRef.current?.focus();
  }, [loading, shownDir, currentDir, inlineAction, entries]);

  // A copy, move or trash that touched this folder has ended.
  useEffect(
    () =>
      onJobEnd(({ destDir, folders, results, removed }) => {
        if (!folders.includes(currentDir)) return;
        // With the keyboard on the list itself, not on a row, it stays there and nothing scrolls.
        const held = document.activeElement;
        if (held !== rootRef.current && rootRef.current?.contains(held)) refocusRef.current = true;
        const pasted = destDir === currentDir && results.length > 0;
        // The row with the keyboard may not be drawn once the choice moves off it. The list
        // holds the keyboard until the new listing is here.
        const row = document.activeElement?.closest<HTMLElement>(".explorer-row");
        if (row && rootRef.current?.contains(row) && (pasted || removed.includes(row.title))) {
          rootRef.current.focus();
        }
        drop(new Set(removed));
        if (pasted) only(...results);
        if (typing) staleRef.current = true;
        else void load(currentDir, hidden);
      }),
    [currentDir, hidden, typing, load, drop, only]
  );

  /** What another folder leaves behind. */
  const leaveFolder = () => {
    refocusRef.current = true;
    clear();
    setInlineAction(null);
    setFilter("");
  };
  onRemovedRef.current = (dir, now) => {
    leaveFolder();
    folder.replace(now);
    tell("note", `${basename(dir)} was removed. Showing ${basename(now) || now}`);
  };
  const navigate = (dir: string) => {
    leaveFolder();
    folder.navigate(dir);
  };
  const step = (by: 1 | -1) => {
    leaveFolder();
    folder.go(by);
  };
  const goUp = () => {
    const parent = parentDir(currentDir);
    if (parent !== null) navigate(parent);
  };

  const openItem = (item: DirEntryItem) => {
    if (item.is_dir) navigate(item.path);
    else onOpenFile(item.path);
  };

  const handleRowClick = (ev: React.MouseEvent, item: DirEntryItem) => {
    if (ev.shiftKey && anchor) extendTo(item.path);
    else if (ev.ctrlKey || ev.metaKey) toggle(item.path);
    else only(item.path);
  };

  const startCreate = (kind: "create-file" | "create-dir") => {
    setInlineAction({ kind });
    setInlineValue("");
    setInlineError(null);
  };

  const startRename = (item: DirEntryItem) => {
    viewRef.current?.reveal(visibleEntries.findIndex((e) => e.path === item.path));
    setInlineAction({ kind: "rename", item });
    setInlineValue(item.name);
    setInlineError(null);
  };

  const cancelInline = () => {
    setInlineAction(null);
    setInlineValue("");
    setInlineError(null);
  };

  const commitInline = async () => {
    if (!inlineAction) return;
    const name = inlineValue.trim();
    const ignorePath = inlineAction.kind === "rename" ? inlineAction.item.path : undefined;
    const err = validateEntryName(name, entries, ignorePath);
    if (err) {
      setInlineError(err);
      return;
    }
    try {
      let includeHidden = hidden;
      if (inlineAction.kind === "rename") {
        if (name !== inlineAction.item.name) only(await api.renamePath(inlineAction.item.path, name));
      } else {
        const create = inlineAction.kind === "create-file" ? api.createFile : api.createDir;
        only(await create(currentDir, name));
        if (!hidden && hiddenByName(name)) {
          includeHidden = true;
          setShowHidden(true);
          tell("note", "Hidden files are shown now");
        }
      }
      refocusRef.current = true;
      cancelInline();
      await load(currentDir, includeHidden);
    } catch (e) {
      setInlineError(String(e));
    }
  };

  const copyPaths = (mode: "copy" | "cut", paths: string[]) => {
    if (paths.length === 0) return;
    setFileClipboard({ mode, paths });
    const count = paths.length === 1 ? "1 item" : `${paths.length} items`;
    tell("good", `Ready to ${mode === "copy" ? "paste" : "move"}: ${count}`);
  };

  const chosenPaths = () => selectedItems.map((i) => i.path);
  const pasteIntoCurrent = () => void pasteClipboard(currentDir);

  const confirmTrash = () => {
    if (!trashPending || trashPending.length === 0) return;
    setTrashPending(null);
    refocusRef.current = true;
    void startJob("trash", trashPending, null);
  };

  const openMenu = (ev: React.MouseEvent, item: DirEntryItem | null) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (item && !selected.has(item.path)) only(item.path);
    setMenu({ x: ev.clientX, y: ev.clientY, item });
  };

  const actions: ExplorerActions = {
    open: openItem,
    copy: copyPaths,
    paste: pasteIntoCurrent,
    rename: startRename,
    trash: setTrashPending,
    create: startCreate,
    refresh: () => void load(currentDir, hidden),
  };

  const goTo = (index: number, extend: boolean) => {
    const item = visibleEntries[index];
    if (!item) return;
    if (extend && anchor) extendTo(item.path);
    else only(item.path);
    viewRef.current?.focus(index);
  };

  /** Where a key that moves takes the keyboard, from the row it is on (-1 for none). */
  const moveTarget = (key: string, at: number): number | null => {
    const count = visibleEntries.length;
    const from = at < 0 ? cursorIndex : at;
    const page = viewRef.current?.pageSize() ?? 1;
    const grid = view === "grid";
    const across = viewRef.current?.columns() ?? 1;
    const rowOf = (index: number) => Math.floor(index / across);
    switch (key) {
      case "ArrowDown":
        if (at < 0) return 0;
        // A list goes round; a grid stops, and takes a shorter last row at its end.
        if (!grid) return (at + 1) % count;
        return rowOf(at) < rowOf(count - 1) ? Math.min(count - 1, at + across) : at;
      case "ArrowUp":
        if (at < 0) return count - 1;
        if (!grid) return (at - 1 + count) % count;
        return at >= across ? at - across : at;
      case "ArrowRight":
        return grid ? (at < 0 ? 0 : Math.min(count - 1, at + 1)) : null;
      case "ArrowLeft":
        return grid ? (at < 0 ? count - 1 : Math.max(0, at - 1)) : null;
      case "Home":
        return 0;
      case "End":
        return count - 1;
      case "PageDown":
        return Math.min(count - 1, from + page);
      case "PageUp":
        return Math.max(0, from - page);
      default:
        return null;
    }
  };

  /** Goes to the name that is being typed. */
  const typeAhead = (char: string, at: number) => {
    const typed = typedRef.current;
    const now = Date.now();
    if (now - typed.at > TYPING_PAUSE_MS) typed.text = "";
    typed.at = now;
    // Space on its own chooses, as it does in any list.
    if (char === " " && !typed.text) {
      const item = visibleEntries[at];
      if (item) only(item.path);
      return;
    }
    typed.text += char.toLowerCase();
    // A first letter goes on from here; more letters may still mean this row.
    const start = typed.text.length === 1 ? at + 1 : Math.max(at, 0);
    const count = visibleEntries.length;
    for (let i = 0; i < count; i += 1) {
      const index = (start + i) % count;
      if (visibleEntries[index].name.toLowerCase().startsWith(typed.text)) {
        goTo(index, false);
        return;
      }
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
    // The trash question is inside this view and has its own keys.
    if (target?.closest('[role="alertdialog"]')) return;

    const row = target?.closest<HTMLElement>(".explorer-row") ?? null;
    const at = row ? Number(row.dataset.index) : -1;
    // Enter and letters on a toolbar button or folder name are for that.
    const onList = target === rootRef.current || row !== null;

    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === "a") {
      e.preventDefault();
      all();
      return;
    }
    if (mod && (e.key.toLowerCase() === "c" || e.key.toLowerCase() === "x")) {
      if (selectedItems.length > 0) {
        e.preventDefault();
        copyPaths(e.key.toLowerCase() === "c" ? "copy" : "cut", chosenPaths());
      }
      return;
    }
    if (mod && e.key.toLowerCase() === "v") {
      if (clipboard && clipboard.paths.length > 0) {
        e.preventDefault();
        pasteIntoCurrent();
      }
      return;
    }
    if (mod && e.key === " " && row) {
      e.preventDefault();
      const item = visibleEntries[at];
      if (item) toggle(item.path);
      return;
    }
    if (e.key === "F2") {
      if (selectedItems.length === 1) {
        e.preventDefault();
        startRename(selectedItems[0]);
      }
      return;
    }
    if (e.key === "Delete") {
      if (selectedItems.length > 0) {
        e.preventDefault();
        setTrashPending(chosenPaths());
      }
      return;
    }
    if (e.key === "Backspace") {
      e.preventDefault();
      goUp();
      return;
    }
    if (e.key === "Enter" && selectedItems.length === 1 && onList) {
      e.preventDefault();
      openItem(selectedItems[0]);
      return;
    }
    if (visibleEntries.length === 0) return;
    const next = moveTarget(e.key, at);
    if (next !== null && onList) {
      e.preventDefault();
      typedRef.current.text = "";
      goTo(next, e.shiftKey);
      return;
    }
    if (e.key.length === 1 && !mod && !e.altKey && onList) {
      e.preventDefault();
      typeAhead(e.key, at);
    }
  };

  const cutSet = useMemo(() => (clipboard?.mode === "cut" ? new Set(clipboard.paths) : null), [clipboard]);

  const renamingPath = inlineAction?.kind === "rename" ? inlineAction.item.path : null;
  const renamingIndex = renamingPath ? visibleEntries.findIndex((e) => e.path === renamingPath) : -1;

  const nameField = (label: string, placeholder?: string, selectTo?: number) => (
    <NameField
      label={label}
      placeholder={placeholder}
      selectTo={selectTo}
      value={inlineValue}
      error={inlineError}
      onChange={(value) => {
        setInlineValue(value);
        setInlineError(null);
      }}
      onCommit={() => void commitInline()}
      onEscape={() => {
        refocusRef.current = true;
        cancelInline();
      }}
      onBlur={cancelInline}
    />
  );

  let editing: ItemsViewProps["editing"] = null;
  if (inlineAction?.kind === "rename") {
    const { name, path, is_dir } = inlineAction.item;
    const dot = is_dir ? -1 : name.lastIndexOf(".");
    editing = { path, field: nameField(`Rename ${name}`, undefined, dot > 0 ? dot : name.length) };
  }

  const viewProps: ItemsViewProps = {
    items: visibleEntries,
    pinned: [cursorIndex, renamingIndex],
    editing,
    itemProps: (item, index) => {
      const isSelected = selected.has(item.path);
      return {
        "aria-selected": isSelected,
        "aria-setsize": visibleEntries.length,
        "aria-posinset": index + 1,
        tabIndex: index === cursorIndex ? 0 : -1,
        title: item.path,
        className: "pane-row explorer-row",
        onClick: (e) => handleRowClick(e, item),
        onDoubleClick: () => openItem(item),
        onContextMenu: (e) => openMenu(e, item),
        onFocus: () => setCursor(item.path),
        ...{
          "data-index": index,
          "data-selected": isSelected || undefined,
          "data-hidden": item.is_hidden || undefined,
          "data-cut": cutSet?.has(item.path) || undefined,
        },
      };
    },
  };

  const trashMessage =
    trashPending && trashPending.length === 1
      ? `Move "${basename(trashPending[0])}" to Trash?`
      : `Move ${trashPending?.length ?? 0} items to Trash?`;

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      onPointerDownCapture={press}
      onContextMenu={(e) => openMenu(e, null)}
      className="relative flex h-full flex-col overflow-hidden outline-none"
    >
      {menu && (
        <ContextMenu
          label={menu.item ? `Actions for ${menu.item.name}` : "Folder actions"}
          at={menu}
          bounds={rootRef.current}
          items={menuItems({
            item: menu.item,
            chosen: chosenPaths(),
            rootDir,
            dir: currentDir,
            hasPaste: Boolean(clipboard && clipboard.paths.length > 0),
            actions,
          })}
          onClose={() => setMenu(null)}
        />
      )}

      <ExplorerToolbar
        rootDir={rootDir}
        currentDir={currentDir}
        canGoBack={folder.canGoBack}
        canGoForward={folder.canGoForward}
        loading={loading}
        bounds={rootRef}
        onBack={() => step(-1)}
        onForward={() => step(1)}
        onUp={goUp}
        onNavigate={navigate}
        onNewFile={() => startCreate("create-file")}
        onNewFolder={() => startCreate("create-dir")}
        onRefresh={actions.refresh}
      />

      <div className="explorer-filter-bar">
        <Search size={13} aria-hidden="true" className="explorer-filter-icon" />
        <input
          type="text"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter files..."
          aria-label="Filter files"
          className="explorer-filter-input"
        />
        {filter && (
          <IconButton small label="Clear filter" onClick={() => setFilter("")}>
            <X size={13} aria-hidden="true" />
          </IconButton>
        )}
      </div>

      {inlineAction && inlineAction.kind !== "rename" && (
        <div key={inlineAction.kind} className="explorer-inline-row">
          {inlineAction.kind === "create-file"
            ? nameField("New file name", "filename.ts")
            : nameField("New folder name", "folder-name")}
        </div>
      )}

      {error ? (
        <div role="alert" className="pane-strip" data-bad="true">
          <span className="min-w-0 flex-1">{error}</span>
          <Button small onClick={actions.refresh}>
            Try again
          </Button>
        </div>
      ) : visibleEntries.length === 0 ? (
        <p className="pane-empty">
          {loading
            ? "Opening the folder..."
            : filter
              ? "No files match this filter."
              : "This folder is empty."}
        </p>
      ) : view === "grid" ? (
        <GridView key={shownDir} ref={viewRef} {...viewProps} thumbnails={thumbnails} />
      ) : view === "details" ? (
        // Keyed by folder, so a new one starts at the top and a new listing keeps the scroll.
        <DetailsView key={shownDir} ref={viewRef} {...viewProps} sort={sort} descending={descending} />
      ) : (
        <ListView key={shownDir} ref={viewRef} {...viewProps} sort={sort} />
      )}

      <Dialog
        open={Boolean(trashPending && trashPending.length > 0)}
        title="Move to Trash"
        alert
        width={380}
        onClose={() => setTrashPending(null)}
        footer={
          <>
            <Button onClick={() => setTrashPending(null)}>Cancel</Button>
            <Button kind="danger" onClick={confirmTrash}>
              Move to Trash
            </Button>
          </>
        }
      >
        <p>{trashMessage}</p>
      </Dialog>
    </div>
  );
}
