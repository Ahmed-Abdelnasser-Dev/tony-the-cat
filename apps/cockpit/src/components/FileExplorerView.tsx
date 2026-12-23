import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownUp,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Eye,
  EyeOff,
  FilePlus,
  FolderPlus,
  Home,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { writeClipboardText } from "../lib/clipboard";
import { setFileClipboard, useFileClipboard } from "../lib/fileClipboard";
import { fileIconSpec } from "../lib/fileIcons";
import { onJobEnd, pasteClipboard, startJob } from "../lib/fileJobs";
import { formatSize } from "../lib/formatSize";
import { tell } from "../lib/news";
import { basename, isRoot, joinPath, parentDir, relativePath } from "../lib/paths";
import { api, type DirEntryItem } from "../types";
import { ContextMenu, type MenuItem } from "./ContextMenu";
import { Button, Dialog, IconButton, Menu, type MenuEntry } from "./ui";

type SortKey = "name" | "modified" | "size";

type InlineAction =
  | { kind: "create-file" }
  | { kind: "create-dir" }
  | { kind: "rename"; item: DirEntryItem };

const HISTORY_LIMIT = 50;

function formatModified(ms: number | null): string {
  if (ms === null) return "";
  const date = new Date(ms);
  const now = new Date();
  if (date.getFullYear() === now.getFullYear()) {
    return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }
  return date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function breadcrumbSegments(rootDir: string, dir: string): { label: string; path: string }[] {
  const inside = relativePath(rootDir, dir);
  if (inside !== dir) {
    const segs: { label: string; path: string }[] = [
      { label: basename(rootDir) || rootDir, path: rootDir },
    ];
    if (inside !== ".") {
      let acc = rootDir;
      for (const part of inside.split(/[\\/]/).filter(Boolean)) {
        acc = joinPath(acc, part);
        segs.push({ label: part, path: acc });
      }
    }
    return segs;
  }

  // Outside rootDir: walk parents up to filesystem root.
  const chain: { label: string; path: string }[] = [];
  let cursor: string | null = dir;
  while (cursor !== null) {
    chain.push({ label: basename(cursor) || cursor, path: cursor });
    const up = parentDir(cursor);
    if (up === null || up === cursor) break;
    cursor = up;
  }
  return chain.reverse();
}

function validateEntryName(name: string, existing: DirEntryItem[], ignorePath?: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "Enter a name.";
  if (trimmed === "." || trimmed === "..") return "Invalid name.";
  if (trimmed.includes("/") || trimmed.includes("\\")) return "Name cannot contain slashes.";
  const collision = existing.find(
    (entry) => entry.name === trimmed && entry.path !== ignorePath
  );
  if (collision) return `"${trimmed}" already exists.`;
  return null;
}

export function FileExplorerView({
  rootDir,
  focused = false,
  focusRequestSeq = 0,
  onOpenFile,
}: {
  rootDir: string;
  focused?: boolean;
  focusRequestSeq?: number;
  onOpenFile: (path: string) => void;
}) {
  const [history, setHistory] = useState<{ stack: string[]; index: number }>(() => ({
    stack: [rootDir],
    index: 0,
  }));
  const [entries, setEntries] = useState<DirEntryItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [includeHidden, setIncludeHidden] = useState(false);
  const [sortBy, setSortBy] = useState<SortKey>("name");
  const [filter, setFilter] = useState("");
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(() => new Set());
  const [anchorPath, setAnchorPath] = useState<string | null>(null);
  const [inlineAction, setInlineAction] = useState<InlineAction | null>(null);
  const [inlineValue, setInlineValue] = useState("");
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [trashPending, setTrashPending] = useState<string[] | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; item: DirEntryItem | null } | null>(
    null
  );
  const [sortMenuOpen, setSortMenuOpen] = useState(false);

  const clipboard = useFileClipboard();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const sortBtnRef = useRef<HTMLButtonElement | null>(null);
  const inlineInputRef = useRef<HTMLInputElement | null>(null);

  const currentDir = history.stack[history.index] ?? rootDir;
  const canGoBack = history.index > 0;
  const canGoForward = history.index < history.stack.length - 1;
  const atRoot = isRoot(currentDir);

  useEffect(() => {
    setHistory({ stack: [rootDir], index: 0 });
    setSelectedPaths(new Set());
    setAnchorPath(null);
    setInlineAction(null);
    setFilter("");
  }, [rootDir]);

  useEffect(() => {
    if (!focused || focusRequestSeq === 0) return;
    const firstItem = listRef.current?.querySelector<HTMLButtonElement>("button.pane-row");
    if (firstItem) {
      firstItem.focus();
    } else {
      rootRef.current?.focus();
    }
  }, [focused, focusRequestSeq]);

  useEffect(() => {
    if (!inlineAction) return;
    const input = inlineInputRef.current;
    if (!input) return;
    input.focus();
    if (inlineAction.kind === "rename") {
      const dot = inlineAction.item.is_dir ? -1 : inlineAction.item.name.lastIndexOf(".");
      input.setSelectionRange(0, dot > 0 ? dot : inlineAction.item.name.length);
    }
  }, [inlineAction]);

  // Only the latest listing may update the view: a slow folder can answer after a newer one.
  const loadSeqRef = useRef(0);
  /** The folder whose answer is on screen. */
  const [shownDir, setShownDir] = useState<string | null>(null);
  const load = useCallback(async (dir: string, hidden: boolean) => {
    const seq = ++loadSeqRef.current;
    const isLatest = () => seq === loadSeqRef.current;
    setLoading(true);
    try {
      const list = await api.listDirEntries(dir, hidden);
      if (!isLatest()) return;
      setEntries(list);
      setError(null);
    } catch (e) {
      if (isLatest()) setError(String(e));
    } finally {
      if (isLatest()) {
        setLoading(false);
        setShownDir(dir);
      }
    }
  }, []);

  useEffect(() => {
    void load(currentDir, includeHidden);
  }, [currentDir, includeHidden, load]);

  // The row or field with the keyboard goes away with a new folder, name or answer. The keyboard
  // then goes to the file it was about, or stays in this list.
  const refocusRef = useRef(false);
  useEffect(() => {
    if (!refocusRef.current || loading || shownDir !== currentDir || inlineAction) return;
    refocusRef.current = false;
    if (document.activeElement && document.activeElement !== document.body) return;
    const row = listRef.current?.querySelector<HTMLElement>("button.pane-row[data-selected]");
    (row ?? rootRef.current)?.focus();
  }, [loading, shownDir, currentDir, inlineAction, entries]);

  // A copy, move or trash that touched this folder has ended.
  useEffect(
    () =>
      onJobEnd(({ destDir, folders, results, removed }) => {
        if (!folders.includes(currentDir)) return;
        if (rootRef.current?.contains(document.activeElement)) refocusRef.current = true;
        const gone = new Set(removed);
        setSelectedPaths((prev) => new Set([...prev].filter((path) => !gone.has(path))));
        setAnchorPath((prev) => (prev && gone.has(prev) ? null : prev));
        if (destDir === currentDir && results.length > 0) {
          setSelectedPaths(new Set(results));
          setAnchorPath(results[0]);
        }
        void load(currentDir, includeHidden);
      }),
    [currentDir, includeHidden, load]
  );

  const navigate = useCallback((dir: string) => {
    refocusRef.current = true;
    setHistory((prev) => {
      const active = prev.stack[prev.index];
      if (active === dir) return prev;
      const truncated = prev.stack.slice(0, prev.index + 1);
      truncated.push(dir);
      const capped =
        truncated.length > HISTORY_LIMIT
          ? truncated.slice(truncated.length - HISTORY_LIMIT)
          : truncated;
      return { stack: capped, index: capped.length - 1 };
    });
    setSelectedPaths(new Set());
    setAnchorPath(null);
    setInlineAction(null);
    setFilter("");
  }, []);

  const goBack = useCallback(() => {
    refocusRef.current = true;
    setHistory((prev) => (prev.index > 0 ? { ...prev, index: prev.index - 1 } : prev));
    setSelectedPaths(new Set());
    setAnchorPath(null);
    setInlineAction(null);
  }, []);

  const goForward = useCallback(() => {
    refocusRef.current = true;
    setHistory((prev) =>
      prev.index < prev.stack.length - 1 ? { ...prev, index: prev.index + 1 } : prev
    );
    setSelectedPaths(new Set());
    setAnchorPath(null);
    setInlineAction(null);
  }, []);

  const goUp = useCallback(() => {
    const parent = parentDir(currentDir);
    if (parent !== null) navigate(parent);
  }, [currentDir, navigate]);

  const goHome = useCallback(() => {
    navigate(rootDir);
  }, [navigate, rootDir]);

  const visibleEntries = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const filtered = q
      ? entries.filter((item) => item.name.toLowerCase().includes(q))
      : entries;
    return [...filtered].sort((a, b) => {
      if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;
      if (sortBy === "modified") {
        const diff = (b.modified_ms ?? 0) - (a.modified_ms ?? 0);
        if (diff !== 0) return diff;
      } else if (sortBy === "size") {
        const diff = b.size_bytes - a.size_bytes;
        if (diff !== 0) return diff;
      }
      return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    });
  }, [entries, filter, sortBy]);

  const selectedItems = useMemo(
    () => visibleEntries.filter((item) => selectedPaths.has(item.path)),
    [visibleEntries, selectedPaths]
  );

  const openItem = useCallback(
    (item: DirEntryItem) => {
      if (item.is_dir) navigate(item.path);
      else onOpenFile(item.path);
    },
    [navigate, onOpenFile]
  );

  const selectRange = useCallback(
    (fromPath: string, toPath: string) => {
      const fromIdx = visibleEntries.findIndex((e) => e.path === fromPath);
      const toIdx = visibleEntries.findIndex((e) => e.path === toPath);
      if (fromIdx < 0 || toIdx < 0) {
        setSelectedPaths(new Set([toPath]));
        return;
      }
      const [start, end] = fromIdx <= toIdx ? [fromIdx, toIdx] : [toIdx, fromIdx];
      setSelectedPaths(new Set(visibleEntries.slice(start, end + 1).map((e) => e.path)));
    },
    [visibleEntries]
  );

  const handleRowClick = (ev: React.MouseEvent, item: DirEntryItem) => {
    if (ev.shiftKey && anchorPath) {
      selectRange(anchorPath, item.path);
      return;
    }
    if (ev.ctrlKey || ev.metaKey) {
      setSelectedPaths((prev) => {
        const next = new Set(prev);
        if (next.has(item.path)) next.delete(item.path);
        else next.add(item.path);
        return next;
      });
      setAnchorPath(item.path);
      return;
    }
    setSelectedPaths(new Set([item.path]));
    setAnchorPath(item.path);
  };

  const startCreate = (kind: "create-file" | "create-dir") => {
    setInlineAction({ kind });
    setInlineValue("");
    setInlineError(null);
  };

  const startRename = (item: DirEntryItem) => {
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
      if (inlineAction.kind === "create-file") {
        const created = await api.createFile(currentDir, name);
        setSelectedPaths(new Set([created]));
        setAnchorPath(created);
      } else if (inlineAction.kind === "create-dir") {
        const created = await api.createDir(currentDir, name);
        setSelectedPaths(new Set([created]));
        setAnchorPath(created);
      } else {
        if (name !== inlineAction.item.name) {
          const renamed = await api.renamePath(inlineAction.item.path, name);
          setSelectedPaths(new Set([renamed]));
          setAnchorPath(renamed);
        }
      }
      refocusRef.current = true;
      cancelInline();
      await load(currentDir, includeHidden);
    } catch (e) {
      setInlineError(String(e));
    }
  };

  const copySelection = useCallback(
    (mode: "copy" | "cut", paths?: string[]) => {
      const targets = paths ?? selectedItems.map((i) => i.path);
      if (targets.length === 0) return;
      setFileClipboard({ mode, paths: targets });
      const count = targets.length === 1 ? "1 item" : `${targets.length} items`;
      tell("good", `Ready to ${mode === "copy" ? "paste" : "move"}: ${count}`);
    },
    [selectedItems]
  );

  const pasteIntoCurrent = useCallback(
    () => void pasteClipboard(currentDir),
    [currentDir]
  );

  const confirmTrash = () => {
    if (!trashPending || trashPending.length === 0) return;
    setTrashPending(null);
    refocusRef.current = true;
    void startJob("trash", trashPending, null);
  };

  const openMenu = (ev: React.MouseEvent, item: DirEntryItem | null) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (item && !selectedPaths.has(item.path)) {
      setSelectedPaths(new Set([item.path]));
      setAnchorPath(item.path);
    }
    setMenu({ x: ev.clientX, y: ev.clientY, item });
  };

  const menuItems = (item: DirEntryItem | null): MenuItem[] => {
    const copyText = (text: string) => () =>
      void writeClipboardText(text).then(
        () => tell("good", "Copied"),
        () => tell("bad", "Copy failed")
      );
    const hasPaste = Boolean(clipboard && clipboard.paths.length > 0);
    if (!item) {
      return [
        { label: "New file", onSelect: () => startCreate("create-file") },
        { label: "New folder", onSelect: () => startCreate("create-dir") },
        { label: "Paste", disabled: !hasPaste, separated: true, onSelect: pasteIntoCurrent },
        { label: "Copy folder path", separated: true, onSelect: copyText(currentDir) },
        {
          label: "Show in file manager",
          onSelect: () => void api.revealPath(currentDir).catch((e) => tell("bad", String(e))),
        },
        { label: "Refresh", separated: true, onSelect: () => void load(currentDir, includeHidden) },
      ];
    }

    const activePaths =
      selectedPaths.has(item.path) && selectedItems.length > 1
        ? selectedItems.map((i) => i.path)
        : [item.path];
    const multi = activePaths.length > 1;
    const trashLabel = multi
      ? `Move ${activePaths.length} items to Trash`
      : "Move to Trash";

    const items: MenuItem[] = [];
    if (!multi) {
      items.push({ label: "Open", onSelect: () => openItem(item) });
      items.push({
        label: "Open in default app",
        onSelect: () => void api.openPathDefault(item.path).catch((e) => tell("bad", String(e))),
      });
    }
    items.push(
      { label: "Copy", shortcut: "Ctrl+C", separated: true, onSelect: () => copySelection("copy", activePaths) },
      { label: "Cut", shortcut: "Ctrl+X", onSelect: () => copySelection("cut", activePaths) },
      { label: "Paste", shortcut: "Ctrl+V", disabled: !hasPaste, onSelect: pasteIntoCurrent }
    );
    if (!multi) {
      items.push({
        label: "Rename",
        shortcut: "F2",
        separated: true,
        onSelect: () => startRename(item),
      });
    }
    items.push({
      label: trashLabel,
      shortcut: "Del",
      separated: multi,
      onSelect: () => setTrashPending(activePaths),
    });
    if (!multi) {
      items.push(
        { label: "Copy path", separated: true, onSelect: copyText(item.path) },
        { label: "Copy relative path", onSelect: copyText(relativePath(rootDir, item.path)) },
        { label: "Copy name", onSelect: copyText(item.name) },
        {
          label: "Show in file manager",
          separated: true,
          onSelect: () => void api.revealPath(item.path).catch((e) => tell("bad", String(e))),
        }
      );
    }
    return items;
  };

  const sortMenuItems: MenuEntry[] = [
    { label: "Sort by name", checked: sortBy === "name", onSelect: () => setSortBy("name") },
    { label: "Sort by modified", checked: sortBy === "modified", onSelect: () => setSortBy("modified") },
    { label: "Sort by size", checked: sortBy === "size", onSelect: () => setSortBy("size") },
  ];

  const handleKeyDown = (e: React.KeyboardEvent) => {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
    // The trash question is inside this view and has its own keys.
    if (target?.closest('[role="alertdialog"]')) return;

    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === "a") {
      e.preventDefault();
      setSelectedPaths(new Set(visibleEntries.map((item) => item.path)));
      if (visibleEntries.length > 0 && !anchorPath) {
        setAnchorPath(visibleEntries[0].path);
      }
      return;
    }
    if (mod && e.key.toLowerCase() === "c") {
      if (selectedItems.length > 0) {
        e.preventDefault();
        copySelection("copy");
      }
      return;
    }
    if (mod && e.key.toLowerCase() === "x") {
      if (selectedItems.length > 0) {
        e.preventDefault();
        copySelection("cut");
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
        setTrashPending(selectedItems.map((i) => i.path));
      }
      return;
    }
    if (e.key === "Backspace") {
      e.preventDefault();
      goUp();
      return;
    }
    // Enter on a toolbar button or folder name presses that.
    const onList = target === rootRef.current || Boolean(target?.closest(".explorer-row"));
    if (e.key === "Enter" && selectedItems.length === 1 && onList) {
      e.preventDefault();
      openItem(selectedItems[0]);
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const buttons = Array.from(
        listRef.current?.querySelectorAll<HTMLButtonElement>("button.pane-row") ?? []
      );
      if (buttons.length === 0) return;
      e.preventDefault();
      const activeIdx = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const delta = e.key === "ArrowDown" ? 1 : -1;
      const nextIdx =
        activeIdx < 0
          ? delta > 0
            ? 0
            : buttons.length - 1
          : (activeIdx + delta + buttons.length) % buttons.length;
      const nextBtn = buttons[nextIdx];
      const nextEntry = visibleEntries[nextIdx];
      nextBtn?.focus();
      if (nextEntry) {
        if (e.shiftKey && anchorPath) {
          selectRange(anchorPath, nextEntry.path);
        } else {
          setSelectedPaths(new Set([nextEntry.path]));
          setAnchorPath(nextEntry.path);
        }
      }
    }
  };

  const segments = breadcrumbSegments(rootDir, currentDir);
  const cutSet = useMemo(
    () => (clipboard?.mode === "cut" ? new Set(clipboard.paths) : null),
    [clipboard]
  );

  const trashMessage =
    trashPending && trashPending.length === 1
      ? `Move "${basename(trashPending[0])}" to Trash?`
      : `Move ${trashPending?.length ?? 0} items to Trash?`;

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      onContextMenu={(e) => openMenu(e, null)}
      className="relative flex h-full flex-col overflow-hidden outline-none"
    >
      {menu && (
        <ContextMenu
          label={menu.item ? `Actions for ${menu.item.name}` : "Folder actions"}
          at={menu}
          bounds={rootRef.current}
          items={menuItems(menu.item)}
          onClose={() => setMenu(null)}
        />
      )}
      {sortMenuOpen && sortBtnRef.current && (
        <Menu
          label="Sort files"
          anchor={sortBtnRef.current}
          side="below"
          bounds={rootRef.current}
          items={sortMenuItems}
          onClose={() => setSortMenuOpen(false)}
        />
      )}

      <div className="pane-bar explorer-bar">
        <div className="explorer-nav-group">
          <IconButton small label="Back" disabled={!canGoBack} onClick={goBack}>
            <ArrowLeft size={15} aria-hidden="true" />
          </IconButton>
          <IconButton small label="Forward" disabled={!canGoForward} onClick={goForward}>
            <ArrowRight size={15} aria-hidden="true" />
          </IconButton>
          <IconButton small label="Parent folder" disabled={atRoot} onClick={goUp}>
            <ArrowUp size={15} aria-hidden="true" />
          </IconButton>
          <IconButton small label="Project root" disabled={currentDir === rootDir} onClick={goHome}>
            <Home size={15} aria-hidden="true" />
          </IconButton>
        </div>

        <nav aria-label="Folder path" className="explorer-breadcrumbs" title={currentDir}>
          {segments.map((seg, i) => {
            const isLast = i === segments.length - 1;
            return (
              <span key={seg.path} className="explorer-crumb-wrap">
                {i > 0 && segments[i - 1].label !== "/" && (
                  <span className="explorer-crumb-sep" aria-hidden="true">
                    /
                  </span>
                )}
                <button
                  type="button"
                  className="explorer-crumb"
                  data-current={isLast || undefined}
                  aria-current={isLast ? "location" : undefined}
                  onClick={() => navigate(seg.path)}
                >
                  {seg.label}
                </button>
              </span>
            );
          })}
        </nav>

        <div className="explorer-actions">
          <IconButton small label="New file" onClick={() => startCreate("create-file")}>
            <FilePlus size={15} aria-hidden="true" />
          </IconButton>
          <IconButton small label="New folder" onClick={() => startCreate("create-dir")}>
            <FolderPlus size={15} aria-hidden="true" />
          </IconButton>
          <IconButton
            small
            label={includeHidden ? "Hide hidden files" : "Show hidden files"}
            pressed={includeHidden}
            onClick={() => setIncludeHidden((v) => !v)}
          >
            {includeHidden ? (
              <Eye size={15} aria-hidden="true" />
            ) : (
              <EyeOff size={15} aria-hidden="true" />
            )}
          </IconButton>
          <IconButton
            ref={sortBtnRef}
            small
            label="Sort files"
            pressed={sortMenuOpen}
            onClick={() => setSortMenuOpen((v) => !v)}
          >
            <ArrowDownUp size={15} aria-hidden="true" />
          </IconButton>
          <IconButton
            small
            label="Refresh folder"
            disabled={loading}
            onClick={() => void load(currentDir, includeHidden)}
          >
            <RefreshCw size={15} aria-hidden="true" className={loading ? "animate-spin" : ""} />
          </IconButton>
        </div>
      </div>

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

      {inlineAction && (inlineAction.kind === "create-file" || inlineAction.kind === "create-dir") && (
        <div className="explorer-inline-row">
          <input
            ref={inlineInputRef}
            type="text"
            aria-label={inlineAction.kind === "create-file" ? "New file name" : "New folder name"}
            placeholder={inlineAction.kind === "create-file" ? "filename.ts" : "folder-name"}
            value={inlineValue}
            onChange={(e) => {
              setInlineValue(e.target.value);
              setInlineError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void commitInline();
              } else if (e.key === "Escape") {
                e.preventDefault();
                refocusRef.current = true;
                cancelInline();
              }
            }}
            onBlur={() => cancelInline()}
            className="explorer-inline-input"
          />
          {inlineError && (
            <span role="alert" className="explorer-inline-err">
              {inlineError}
            </span>
          )}
        </div>
      )}

      {error ? (
        <div role="alert" className="pane-strip" data-bad="true">
          <span className="min-w-0 flex-1">{error}</span>
          <Button small onClick={() => void load(currentDir, includeHidden)}>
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
      ) : (
        <div ref={listRef} className="pane-list" role="listbox" aria-multiselectable="true">
          {visibleEntries.map((item) => {
            const isSelected = selectedPaths.has(item.path);
            const isCut = cutSet?.has(item.path) ?? false;
            const isRenaming =
              inlineAction?.kind === "rename" && inlineAction.item.path === item.path;
            const { icon: Icon, colorVar } = fileIconSpec(item.name, item.is_dir);

            if (isRenaming) {
              return (
                <div key={item.path} className="explorer-inline-row">
                  <Icon size={16} aria-hidden="true" style={{ color: colorVar }} />
                  <input
                    ref={inlineInputRef}
                    type="text"
                    aria-label={`Rename ${item.name}`}
                    value={inlineValue}
                    onChange={(e) => {
                      setInlineValue(e.target.value);
                      setInlineError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void commitInline();
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        refocusRef.current = true;
                        cancelInline();
                      }
                    }}
                    onBlur={() => cancelInline()}
                    className="explorer-inline-input"
                  />
                  {inlineError && (
                    <span role="alert" className="explorer-inline-err">
                      {inlineError}
                    </span>
                  )}
                </div>
              );
            }

            return (
              <button
                key={item.path}
                type="button"
                aria-selected={isSelected}
                data-selected={isSelected || undefined}
                data-hidden={item.is_hidden || undefined}
                data-cut={isCut || undefined}
                onClick={(e) => handleRowClick(e, item)}
                onDoubleClick={() => openItem(item)}
                onContextMenu={(e) => openMenu(e, item)}
                title={item.path}
                className="pane-row explorer-row"
              >
                <Icon size={16} aria-hidden="true" style={{ color: colorVar }} />
                <span className="min-w-0 flex-1 truncate">{item.name}</span>
                {sortBy === "modified" && item.modified_ms !== null && (
                  <span className="pane-faint">{formatModified(item.modified_ms)}</span>
                )}
                {!item.is_dir && <span className="pane-faint">{formatSize(item.size_bytes)}</span>}
              </button>
            );
          })}
        </div>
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
