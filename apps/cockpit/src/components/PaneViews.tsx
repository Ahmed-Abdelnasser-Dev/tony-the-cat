import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUp, FileCode2, Folder, RefreshCw, Save } from "lucide-react";
import { writeClipboardText } from "../lib/clipboard";
import { isRoot, parentDir, relativePath } from "../lib/paths";
import {
  api,
  type DirEntryItem,
  type DraftLoad,
  type LineEnding,
  type TextFile,
  type TonyUsage,
} from "../types";
import { useTelemetry } from "../lib/telemetryStore";
import { ContextMenu, type MenuItem } from "./ContextMenu";
import { Notice, useNotice } from "./Notice";
import { PcStrip, UsageTree } from "./TonyUsage";

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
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
  const [currentDir, setCurrentDir] = useState(rootDir);
  const [entries, setEntries] = useState<DirEntryItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; item: DirEntryItem | null } | null>(
    null
  );
  const [notice, showNotice] = useNotice();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!focused || focusRequestSeq === 0) return;
    const firstItem = listRef.current?.querySelector<HTMLButtonElement>("button");
    if (firstItem) {
      firstItem.focus();
    } else {
      rootRef.current?.focus();
    }
  }, [focused, focusRequestSeq]);

  useEffect(() => {
    setCurrentDir(rootDir);
  }, [rootDir]);

  // Only the latest listing may update the view: a slow folder can answer after a newer one.
  const loadSeqRef = useRef(0);
  const load = useCallback(async (dir: string) => {
    const seq = ++loadSeqRef.current;
    const isLatest = () => seq === loadSeqRef.current;
    setLoading(true);
    try {
      const list = await api.listDirEntries(dir);
      if (!isLatest()) return;
      setEntries(list);
      setError(null);
    } catch (e) {
      if (isLatest()) setError(String(e));
    } finally {
      if (isLatest()) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(currentDir);
  }, [currentDir, load]);

  const atRoot = isRoot(currentDir);

  const goUp = () => {
    const parent = parentDir(currentDir);
    if (parent !== null) setCurrentDir(parent);
  };

  const openItem = (item: DirEntryItem) =>
    item.is_dir ? setCurrentDir(item.path) : onOpenFile(item.path);

  const openMenu = (ev: React.MouseEvent, item: DirEntryItem | null) => {
    ev.preventDefault();
    ev.stopPropagation();
    setMenu({ x: ev.clientX, y: ev.clientY, item });
  };

  const menuItems = (item: DirEntryItem | null): MenuItem[] => {
    const path = item?.path ?? currentDir;
    const copy = (text: string) => () =>
      void writeClipboardText(text).then(
        () => showNotice("Copied"),
        () => showNotice("Copy failed", true)
      );
    const reveal: MenuItem = {
      label: "Show in file manager",
      separated: true,
      onSelect: () => void api.revealPath(path).catch((e) => showNotice(String(e), true)),
    };
    if (!item) {
      return [
        { label: "Copy folder path", onSelect: copy(path) },
        reveal,
        { label: "Refresh", onSelect: () => void load(currentDir) },
      ];
    }
    return [
      { label: "Open", onSelect: () => openItem(item) },
      { label: "Copy path", separated: true, onSelect: copy(path) },
      { label: "Copy relative path", onSelect: copy(relativePath(rootDir, path)) },
      { label: "Copy name", onSelect: copy(item.name) },
      reveal,
    ];
  };

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      onContextMenu={(e) => openMenu(e, null)}
      className="relative flex h-full flex-col overflow-hidden outline-none"
    >
      <Notice notice={notice} />
      {menu && (
        <ContextMenu
          label={menu.item ? `Actions for ${menu.item.name}` : "Folder actions"}
          at={menu}
          bounds={rootRef.current}
          items={menuItems(menu.item)}
          onClose={() => setMenu(null)}
        />
      )}
      <div
        className="flex items-center gap-1.5 px-2.5 py-1.5 text-[12px]"
        style={{
          borderBottom: "1px solid var(--color-border-subtle)",
          color: "var(--color-text-muted)",
        }}
      >
        <button
          type="button"
          onClick={goUp}
          disabled={atRoot}
          aria-label="Parent folder"
          title={atRoot ? "Already at filesystem root" : "Parent folder"}
          className="flex min-h-[26px] min-w-[26px] items-center justify-center rounded-[5px] transition-colors hover:bg-[var(--color-bg-hover)] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <ArrowUp size={13} aria-hidden="true" />
        </button>
        <span className="min-w-0 flex-1 truncate" title={currentDir}>
          {currentDir}
        </span>
        <button
          type="button"
          onClick={() => void load(currentDir)}
          disabled={loading}
          aria-label="Refresh folder"
          title="Refresh folder"
          className="flex min-h-[26px] min-w-[26px] items-center justify-center rounded-[5px] transition-colors hover:bg-[var(--color-bg-hover)] disabled:opacity-50"
        >
          <RefreshCw
            size={12}
            aria-hidden="true"
            className={loading ? "animate-spin" : ""}
          />
        </button>
      </div>
      {error ? (
        <div
          role="alert"
          className="flex flex-col items-start gap-2 p-3 text-[12px]"
          style={{ color: "var(--color-status-danger)" }}
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void load(currentDir)}
            className="min-h-[26px] rounded-[6px] px-2.5 py-1 text-[11.5px] font-medium"
            style={{
              background: "var(--color-bg-hover)",
              color: "var(--color-text-primary)",
            }}
          >
            Retry
          </button>
        </div>
      ) : loading && entries.length === 0 ? (
        <div
          className="flex flex-1 items-center justify-center p-4 text-[12px]"
          style={{ color: "var(--color-text-muted)" }}
        >
          Loading folder...
        </div>
      ) : entries.length === 0 ? (
        <div
          className="flex flex-1 items-center justify-center p-4 text-[12px]"
          style={{ color: "var(--color-text-muted)" }}
        >
          Empty folder
        </div>
      ) : (
        <div
          ref={listRef}
          className="flex-1 overflow-y-auto p-1.5"
          onKeyDown={(e) => {
            if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
            const buttons = Array.from(
              e.currentTarget.querySelectorAll<HTMLButtonElement>("button")
            );
            if (buttons.length === 0) return;
            const currentIdx = buttons.indexOf(document.activeElement as HTMLButtonElement);
            if (currentIdx < 0) return;
            e.preventDefault();
            const delta = e.key === "ArrowDown" ? 1 : -1;
            buttons[(currentIdx + delta + buttons.length) % buttons.length]?.focus();
          }}
        >
          {entries.map((item) => (
            <button
              key={item.path}
              type="button"
              onClick={() => openItem(item)}
              onContextMenu={(e) => openMenu(e, item)}
              title={item.path}
              className="flex min-h-[28px] w-full items-center gap-2 rounded-[6px] px-2.5 py-1 text-left text-[12.5px] transition-colors hover:bg-[var(--color-bg-hover)] active:scale-[0.99]"
              style={{ color: "var(--color-text-secondary)" }}
            >
              {item.is_dir ? (
                <Folder
                  size={14}
                  aria-hidden="true"
                  className="shrink-0"
                  style={{ color: "var(--color-text-primary)" }}
                />
              ) : (
                <FileCode2
                  size={14}
                  aria-hidden="true"
                  className="shrink-0"
                  style={{ color: "var(--color-text-muted)" }}
                />
              )}
              <span className="min-w-0 flex-1 truncate">{item.name}</span>
              {!item.is_dir && (
                <span
                  className="shrink-0 text-[11px] tabular-nums"
                  style={{ color: "var(--color-text-muted)" }}
                >
                  {formatSize(item.size_bytes)}
                </span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const DRAFT_DEBOUNCE_MS = 500;

/** Drafts the user explicitly discarded; the unmount flush must not resurrect them. */
const discardedDrafts = new Set<string>();
const draftKey = (workspaceId: string, filePath: string) => `${workspaceId}\u0000${filePath}`;

export function markDraftDiscarded(workspaceId: string, filePath: string, discarded: boolean) {
  const key = draftKey(workspaceId, filePath);
  if (discarded) discardedDrafts.add(key);
  else discardedDrafts.delete(key);
}

export function TextEditorView({
  workspaceId,
  filePath,
  focused = false,
  focusRequestSeq = 0,
  onDirtyChange,
}: {
  workspaceId: string;
  filePath: string | null;
  focused?: boolean;
  focusRequestSeq?: number;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [content, setContent] = useState("");
  const [savedContent, setSavedContent] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const emptyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!focused || focusRequestSeq === 0) return;
    if (textareaRef.current) {
      textareaRef.current.focus();
    } else {
      emptyRef.current?.focus();
    }
  }, [focused, focusRequestSeq]);
  // True once the file (and any draft) has been loaded; guards draft writes/clears before that.
  const [loaded, setLoaded] = useState(false);
  // A draft may exist on disk (restored, or editing started) and must be cleared when clean.
  const draftMayExistRef = useRef(false);
  const latestRef = useRef({ content: "", dirty: false });
  // Version of the file this text was edited from; null for a draft from an older version.
  const baseVersionRef = useRef<string | null>(null);
  const [lineEnding, setLineEnding] = useState<LineEnding>("lf");
  const [mixedEndings, setMixedEndings] = useState(false);
  // The file on disk is not the one this text came from, so saving needs a decision.
  const [conflict, setConflict] = useState(false);
  const savingRef = useRef(false);

  const applyFile = useCallback((file: TextFile, draft: DraftLoad | null) => {
    const changed = draft?.file_changed ?? false;
    baseVersionRef.current = changed ? null : file.version;
    setLineEnding(file.line_ending);
    setMixedEndings(file.mixed_endings);
    setSavedContent(file.content);
    setContent(draft?.content ?? file.content);
    setConflict(changed);
    setError(null);
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (!filePath) return;
    let cancelled = false;
    setLoaded(false);
    setConflict(false);
    draftMayExistRef.current = false;
    api
      .readTextFile(filePath)
      .then(async (file) => {
        if (cancelled) return;
        let restored: DraftLoad | null = null;
        try {
          const draft = await api.draftLoad(workspaceId, filePath);
          if (draft && draft.content !== file.content) {
            restored = draft;
          } else if (draft) {
            void api.draftClear(workspaceId, filePath).catch(() => {});
          }
        } catch {
          // Draft problems never block editing.
        }
        if (cancelled) return;
        if (restored) {
          draftMayExistRef.current = true;
          setStatus("Restored unsaved changes");
        } else {
          setStatus(null);
        }
        applyFile(file, restored);
      })
      .catch(async (e) => {
        // The file may be deleted or unreadable, but unsaved text must stay reachable.
        const draft = await api.draftLoad(workspaceId, filePath).catch(() => null);
        if (cancelled) return;
        if (draft) {
          draftMayExistRef.current = true;
          setStatus("Restored unsaved changes");
          applyFile(
            { content: "", version: "", line_ending: "lf", mixed_endings: false },
            { ...draft, file_changed: true }
          );
        }
        setError(String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [filePath, workspaceId, applyFile]);

  const dirty = Boolean(filePath) && content !== savedContent;
  latestRef.current = { content, dirty: dirty && loaded };

  // Debounced draft persistence while dirty; clear once content matches the file again.
  useEffect(() => {
    if (!filePath || !loaded) return;
    if (dirty) {
      draftMayExistRef.current = true;
      const timer = setTimeout(() => {
        void api.draftSave(workspaceId, filePath, content, baseVersionRef.current).catch(() => {});
      }, DRAFT_DEBOUNCE_MS);
      return () => clearTimeout(timer);
    }
    if (draftMayExistRef.current) {
      draftMayExistRef.current = false;
      void api.draftClear(workspaceId, filePath).catch(() => {});
    }
  }, [dirty, content, loaded, filePath, workspaceId]);

  // Flush on unmount (e.g. Workspace switch) so unsaved text survives.
  useEffect(() => {
    if (!filePath) return;
    return () => {
      const key = draftKey(workspaceId, filePath);
      if (discardedDrafts.delete(key)) return;
      const { content: latest, dirty: isDirty } = latestRef.current;
      if (isDirty) {
        void api
          .draftSave(workspaceId, filePath, latest, baseVersionRef.current)
          .catch(() => {});
      }
    };
  }, [filePath, workspaceId]);

  const onDirtyChangeRef = useRef(onDirtyChange);
  onDirtyChangeRef.current = onDirtyChange;
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    onDirtyChangeRef.current?.(dirty);
  }, [dirty]);

  useEffect(() => {
    return () => {
      onDirtyChangeRef.current?.(false);
      if (saveTimerRef.current !== null) {
        clearTimeout(saveTimerRef.current);
      }
    };
  }, []);

  const save = async (overwrite = false) => {
    if (!filePath || !loaded || savingRef.current || (conflict && !overwrite)) return;
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      const outcome = await api.writeTextFile(
        filePath,
        content,
        lineEnding,
        overwrite ? null : baseVersionRef.current
      );
      if (outcome.status === "conflict") {
        setConflict(true);
        return;
      }
      baseVersionRef.current = outcome.version;
      setConflict(false);
      setMixedEndings(false);
      setSavedContent(content);
      setStatus("Changes saved");
      if (saveTimerRef.current !== null) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => setStatus(null), 1800);
    } catch (e) {
      setError(String(e));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  // Replaces the text with the file on disk. The text stays if the file cannot be read.
  const reload = async () => {
    if (!filePath || savingRef.current) return;
    try {
      const file = await api.readTextFile(filePath);
      applyFile(file, null);
      setStatus(null);
      draftMayExistRef.current = false;
      void api.draftClear(workspaceId, filePath).catch(() => {});
    } catch (e) {
      setError(String(e));
    }
  };

  if (!filePath) {
    return (
      <div
        ref={emptyRef}
        tabIndex={-1}
        className="flex h-full items-center justify-center p-6 text-center text-[13px] outline-none"
        style={{ color: "var(--color-text-muted)" }}
      >
        Select a file from File Explorer to edit.
      </div>
    );
  }

  const lines = content.split("\n").length;

  return (
    <div
      className="flex h-full flex-col overflow-hidden"
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
          e.preventDefault();
          void save();
        }
      }}
    >
      <div
        className="flex items-center gap-2 px-3 py-1.5 text-[12px]"
        style={{
          borderBottom: "1px solid var(--color-border-subtle)",
          color: "var(--color-text-muted)",
        }}
      >
        <span className="min-w-0 flex-1 truncate" title={filePath}>
          {filePath}
        </span>
        {dirty && (
          <span
            className="rounded px-1.5 py-0.5 text-[10.5px] font-medium"
            style={{
              background: "var(--color-bg-hover)",
              color: "var(--color-status-warn)",
            }}
          >
            Unsaved
          </span>
        )}
        {status && (
          <span aria-live="polite" style={{ color: "var(--color-status-ok)" }}>
            {status}
          </span>
        )}
        <button
          type="button"
          onClick={() => void save()}
          disabled={!dirty || saving || !loaded || conflict}
          title="Save file (Ctrl+S)"
          className="flex min-h-[26px] items-center gap-1 rounded-[6px] px-2.5 py-1 text-[11.5px] font-medium transition-opacity disabled:opacity-40"
          style={{
            background: "var(--color-bg-primary)",
            color: "var(--color-text-on-primary)",
          }}
        >
          <Save size={12} aria-hidden="true" />
          <span>{saving ? "Saving..." : dirty ? "Save" : "Saved"}</span>
        </button>
      </div>
      {error && (
        <div
          role="alert"
          className="px-3 py-1.5 text-[12px]"
          style={{
            background: "var(--color-bg-canvas)",
            borderBottom: "1px solid var(--color-border-subtle)",
            color: "var(--color-status-danger)",
          }}
        >
          {error}
        </div>
      )}
      {conflict && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 px-3 py-1.5 text-[12px]"
          style={{
            background: "var(--color-bg-canvas)",
            borderBottom: "1px solid var(--color-border-subtle)",
            color: "var(--color-status-warn)",
          }}
        >
          <span className="min-w-0 flex-1">This file changed or was deleted on disk since you opened it.</span>
          {(
            [
              ["Reload", reload],
              ["Overwrite", () => save(true)],
            ] as const
          ).map(([label, run]) => (
            <button
              key={label}
              type="button"
              onClick={() => void run()}
              disabled={saving}
              className="min-h-[24px] rounded-[6px] px-2.5 py-0.5 text-[11.5px] font-medium hover:bg-[var(--color-bg-hover)] disabled:opacity-40"
              style={{
                border: "1px solid var(--color-border-strong)",
                color: "var(--color-text-primary)",
              }}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {mixedEndings && (
        <div
          className="px-3 py-1.5 text-[12px]"
          style={{
            borderBottom: "1px solid var(--color-border-subtle)",
            color: "var(--color-text-muted)",
          }}
        >
          Mixed line endings. Saving will use {lineEnding === "crlf" ? "CRLF" : "LF"} throughout.
        </div>
      )}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div
          ref={gutterRef}
          aria-hidden="true"
          className="font-mono-code select-none overflow-hidden py-3 pl-3 pr-2 text-right text-[12.5px] leading-[1.55] tabular-nums"
          style={{ color: "var(--color-text-muted)" }}
        >
          {Array.from({ length: lines }, (_, i) => (
            <div key={i}>{i + 1}</div>
          ))}
        </div>
        <textarea
          ref={textareaRef}
          aria-label="File editor"
          value={content}
          readOnly={!loaded}
          onChange={(e) => setContent(e.target.value)}
          onScroll={(e) => {
            if (gutterRef.current) {
              gutterRef.current.scrollTop = e.currentTarget.scrollTop;
            }
          }}
          spellCheck={false}
          wrap="off"
          className="font-mono-code flex-1 resize-none overflow-auto whitespace-pre border-none bg-transparent py-3 pr-4 pl-2 text-[12.5px] leading-[1.55] outline-none select-text"
          style={{ color: "var(--color-text-primary)" }}
        />
      </div>
    </div>
  );
}

const SYSTEM_POLL_MS = 3000;

export function SystemView({
  workspaceId,
  focused = false,
  focusRequestSeq = 0,
  onOpenUsage,
}: {
  workspaceId: string;
  focused?: boolean;
  focusRequestSeq?: number;
  onOpenUsage: () => void;
}) {
  const telemetry = useTelemetry(true);
  const [usage, setUsage] = useState<TonyUsage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!focused || focusRequestSeq === 0) return;
    rootRef.current?.focus();
  }, [focused, focusRequestSeq]);

  // Chained timeout (never overlapping requests); `cancelled` drops late responses.
  useEffect(() => {
    const run = { cancelled: false };
    let timer: number | undefined;
    const tick = async (refresh: boolean) => {
      try {
        const next = await api.getTonyUsage(refresh);
        if (!run.cancelled) {
          setUsage(next);
          setError(null);
        }
      } catch (e) {
        if (!run.cancelled) setError(String(e));
      }
      if (!run.cancelled) timer = window.setTimeout(() => void tick(false), SYSTEM_POLL_MS);
    };
    void tick(true);
    return () => {
      run.cancelled = true;
      window.clearTimeout(timer);
    };
  }, [workspaceId]);

  const mine = usage?.workspaces.filter((w) => w.id === workspaceId) ?? [];

  return (
    <div ref={rootRef} tabIndex={-1} className="flex h-full flex-col gap-3 overflow-y-auto p-4 outline-none">
      <PcStrip telemetry={telemetry} />
      {error && (
        <div role="alert" className="text-[12px]" style={{ color: "var(--color-status-danger)" }}>
          {error}
        </div>
      )}
      {!usage ? (
        <div className="text-[12px]" style={{ color: "var(--color-text-muted)" }}>
          Measuring Tony...
        </div>
      ) : mine.length === 0 ? (
        <div className="text-[12px]" style={{ color: "var(--color-text-muted)" }}>
          No usage data for this Workspace.
        </div>
      ) : (
        <UsageTree key={workspaceId} workspaces={mine} defaultExpandedIds={[workspaceId]} />
      )}
      <div>
        <button
          type="button"
          onClick={onOpenUsage}
          className="min-h-[26px] rounded-[6px] px-3 py-0.5 text-[12px] font-medium hover:bg-[var(--color-bg-hover)]"
          style={{
            border: "1px solid var(--color-border-strong)",
            color: "var(--color-text-primary)",
          }}
        >
          Open Tony usage
        </button>
      </div>
    </div>
  );
}

export { WebpageView, type WebpageViewProps } from "./BrowserPane";
