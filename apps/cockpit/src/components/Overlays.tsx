import { useEffect, useId, useMemo, useRef, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import pkg from "../../package.json";
import { DEFAULT_BROWSER_HOME_URL } from "../lib/browserUrl";
import { Folder, FolderOpen, Search, Settings, Terminal, X } from "lucide-react";
import { api } from "../types";
import type {
  GraphicsState,
  AgentKind,
  DesktopWorkspace,
  FolderSuggestion,
  IdleBlocker,
  IntegrationItem,
  PaneKind,
} from "../types";
import { AgentBrandIcon } from "./BrandIcons";
import { basename } from "../lib/paths";
import { useDialogFocus } from "../lib/dialogFocus";
import { setCopyOnSelect, useCopyOnSelect } from "../lib/clipboardSettings";
import { ShortcutSettings } from "./ShortcutSettings";

export const useDialogEscapeAndRestore = useDialogFocus;

export interface PaletteAction {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: "workspace" | "terminal" | "settings" | AgentKind;
  run: () => void;
}

export function CommandPalette({
  open,
  actions,
  onClose,
  onFallbackFocus,
}: {
  open: boolean;
  actions: PaletteAction[];
  onClose: () => void;
  onFallbackFocus?: () => void;
}) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const listboxId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useDialogFocus(open, onClose, { containerRef: dialogRef, onFallbackFocus });

  useEffect(() => {
    if (open) {
      setQuery("");
      setIndex(0);
    }
  }, [open]);

  const q = query.trim().toLowerCase();
  const filtered = useMemo(
    () =>
      q
        ? actions.filter(
            (a) =>
              a.label.toLowerCase().includes(q) ||
              a.group.toLowerCase().includes(q) ||
              (a.hint && a.hint.toLowerCase().includes(q))
          )
        : actions,
    [actions, q]
  );

  const clamped = Math.min(index, Math.max(0, filtered.length - 1));
  const activeItem = filtered[clamped] ?? null;

  const grouped = useMemo(() => {
    const groups: { name: string; items: { action: PaletteAction; flatIndex: number }[] }[] = [];
    const byName = new Map<string, { action: PaletteAction; flatIndex: number }[]>();
    filtered.forEach((action, flatIndex) => {
      let arr = byName.get(action.group);
      if (!arr) {
        arr = [];
        byName.set(action.group, arr);
        groups.push({ name: action.group, items: arr });
      }
      arr.push({ action, flatIndex });
    });
    return groups;
  }, [filtered]);

  useEffect(() => {
    if (!open || !activeItem || !listRef.current) return;
    const el = listRef.current.querySelector<HTMLElement>(`#palette-opt-${CSS.escape(activeItem.id)}`);
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ block: "nearest" });
    }
  }, [open, activeItem]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[14vh]"
      style={{ background: "rgba(0,0,0,0.55)" }}
      onMouseDown={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        className="modal-enter w-[540px] max-w-[92vw] overflow-hidden rounded-[12px] shadow-2xl"
        style={{
          background: "var(--color-bg-surface)",
          border: "1px solid var(--color-border-strong)",
        }}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setIndex((i) => Math.min(filtered.length - 1, i + 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setIndex((i) => Math.max(0, i - 1));
          } else if (e.key === "Home") {
            e.preventDefault();
            setIndex(0);
          } else if (e.key === "End") {
            e.preventDefault();
            setIndex(Math.max(0, filtered.length - 1));
          } else if (e.key === "Enter" && activeItem) {
            e.preventDefault();
            activeItem.run();
            onClose();
          }
        }}
      >
        <div
          className="flex items-center gap-2.5 px-4 py-3"
          style={{ borderBottom: "1px solid var(--color-border-subtle)" }}
        >
          <Search size={15} aria-hidden="true" style={{ color: "var(--color-text-muted)" }} />
          <input
            ref={inputRef}
            autoFocus
            type="text"
            role="combobox"
            aria-label="Search commands"
            aria-expanded="true"
            aria-controls={listboxId}
            aria-activedescendant={activeItem ? `palette-opt-${activeItem.id}` : undefined}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setIndex(0);
            }}
            placeholder="Search workspaces, agents, or commands..."
            className="flex-1 bg-transparent text-[13.5px] outline-none select-text"
            style={{ color: "var(--color-text-primary)" }}
          />
          <span
            className="rounded px-1.5 py-0.5 text-[11px]"
            style={{
              background: "var(--color-bg-hover)",
              color: "var(--color-text-muted)",
            }}
          >
            Esc
          </span>
        </div>

        <div
          ref={listRef}
          id={listboxId}
          role="listbox"
          aria-label="Available commands"
          className="max-h-[340px] overflow-y-auto p-2"
        >
          {filtered.length === 0 ? (
            <div
              className="flex flex-col items-center gap-2 px-3 py-6 text-center text-[12.5px]"
              style={{ color: "var(--color-text-muted)" }}
            >
              <span>No matching commands.</span>
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    setIndex(0);
                    inputRef.current?.focus();
                  }}
                  className="min-h-[26px] rounded-[6px] px-2.5 py-1 text-[11.5px] font-medium hover:bg-[var(--color-bg-hover)]"
                  style={{
                    background: "var(--color-bg-canvas)",
                    color: "var(--color-text-primary)",
                  }}
                >
                  Clear search
                </button>
              )}
            </div>
          ) : (
            grouped.map((group) => (
              <div key={group.name} className="mb-1.5 last:mb-0">
                <div
                  className="px-3 py-1 text-[11px] font-medium"
                  style={{ color: "var(--color-text-muted)" }}
                >
                  {group.name}
                </div>
                {group.items.map(({ action, flatIndex }) => {
                  const active = flatIndex === clamped;
                  return (
                    <button
                      key={action.id}
                      id={`palette-opt-${action.id}`}
                      type="button"
                      role="option"
                      aria-selected={active}
                      onMouseEnter={() => setIndex(flatIndex)}
                      onClick={() => {
                        action.run();
                        onClose();
                      }}
                      className="flex min-h-[34px] w-full items-center gap-2.5 rounded-[7px] px-3 py-1.5 text-left transition-colors"
                      style={{
                        background: active ? "var(--color-bg-hover)" : "transparent",
                      }}
                    >
                      {action.icon === "workspace" ? (
                        <Folder
                          size={14}
                          aria-hidden="true"
                          style={{ color: "var(--color-text-secondary)" }}
                        />
                      ) : action.icon === "terminal" ? (
                        <Terminal
                          size={14}
                          aria-hidden="true"
                          style={{ color: "var(--color-text-secondary)" }}
                        />
                      ) : action.icon === "settings" ? (
                        <Settings
                          size={14}
                          aria-hidden="true"
                          style={{ color: "var(--color-text-secondary)" }}
                        />
                      ) : (
                        <AgentBrandIcon agent={action.icon} size={14} />
                      )}
                      <span className="min-w-0 flex-1 truncate text-[13px]">{action.label}</span>
                      {action.hint && (
                        <span
                          className="max-w-[200px] truncate text-[11.5px]"
                          style={{ color: "var(--color-text-muted)" }}
                        >
                          {action.hint}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

export function NewWorkspaceModal({
  open,
  suggestions,
  onClose,
  onFallbackFocus,
  onBrowseFolder,
  onCreate,
}: {
  open: boolean;
  suggestions: FolderSuggestion[];
  onClose: () => void;
  onFallbackFocus?: () => void;
  onBrowseFolder?: () => Promise<string | null>;
  onCreate: (rootDir: string, name: string | null) => Promise<void>;
}) {
  const [path, setPath] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const wasOpenRef = useRef(false);
  const formRef = useRef<HTMLFormElement | null>(null);
  const pathInputRef = useRef<HTMLInputElement | null>(null);
  const headingId = useId();
  const pathInputId = useId();
  const nameInputId = useId();
  const errorId = useId();

  useDialogFocus(open, onClose, { containerRef: formRef, onFallbackFocus });

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setPath(suggestions[0]?.path ?? "");
      setName("");
      setError(null);
      setBrowsing(false);
      setSubmitting(false);
    }
    wasOpenRef.current = open;
  }, [open, suggestions]);

  if (!open) return null;

  const browseFolder = async () => {
    if (!onBrowseFolder || browsing || submitting) return;
    setBrowsing(true);
    setError(null);
    try {
      const picked = await onBrowseFolder();
      if (picked) {
        setPath(picked);
        const folderName = basename(picked);
        if (!name && folderName) setName(folderName);
      }
    } catch (err) {
      setError(String(err));
    } finally {
      setBrowsing(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (!path.trim()) {
      setError("Enter a folder path.");
      pathInputRef.current?.focus();
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onCreate(path.trim(), name.trim() || null);
      onClose();
    } catch (err) {
      setError(String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center"
      style={{ background: "rgba(0,0,0,0.55)" }}
      onMouseDown={onClose}
    >
      <form
        ref={formRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        onSubmit={submit}
        onMouseDown={(e) => e.stopPropagation()}
        className="modal-enter w-[460px] max-w-[92vw] rounded-[12px] p-5 shadow-2xl"
        style={{
          background: "var(--color-bg-surface)",
          border: "1px solid var(--color-border-strong)",
        }}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 id={headingId} className="text-[15px] font-semibold">
            New Workspace
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="flex min-h-[26px] min-w-[26px] items-center justify-center rounded hover:bg-[var(--color-bg-hover)]"
            style={{ color: "var(--color-text-muted)" }}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        <label
          htmlFor={pathInputId}
          className="mb-1 block text-[12px]"
          style={{ color: "var(--color-text-secondary)" }}
        >
          Folder Path
        </label>
        <div className="mb-3 flex items-center gap-2">
          <input
            ref={pathInputRef}
            id={pathInputId}
            autoFocus
            value={path}
            aria-invalid={error ? "true" : undefined}
            aria-describedby={error ? errorId : undefined}
            onChange={(e) => {
              setPath(e.target.value);
              if (error && e.target.value.trim()) setError(null);
            }}
            placeholder="~/Programming/my-project"
            className="min-w-0 flex-1 rounded-[7px] px-3 py-2 text-[13px] outline-none select-text"
            style={{
              background: "var(--color-bg-canvas)",
              border: `1px solid ${
                error ? "var(--color-status-danger)" : "var(--color-border-strong)"
              }`,
              color: "var(--color-text-primary)",
            }}
          />
          {onBrowseFolder && (
            <button
              type="button"
              disabled={browsing || submitting}
              onClick={() => void browseFolder()}
              aria-label="Browse for folder"
              title="Choose folder..."
              className="flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-[7px] px-3 py-2 text-[12.5px] font-medium transition-colors hover:bg-[var(--color-bg-hover)] disabled:opacity-50"
              style={{
                background: "var(--color-bg-canvas)",
                border: "1px solid var(--color-border-strong)",
                color: "var(--color-text-primary)",
              }}
            >
              <FolderOpen size={14} aria-hidden="true" />
              <span>{browsing ? "Opening..." : "Browse..."}</span>
            </button>
          )}
        </div>

        {suggestions.length > 0 && (
          <div className="mb-3">
            <div className="mb-1.5 text-[11.5px]" style={{ color: "var(--color-text-muted)" }}>
              Detected Folders
            </div>
            <div className="flex max-h-[120px] flex-wrap gap-1.5 overflow-y-auto">
              {suggestions.slice(0, 12).map((s) => (
                <button
                  key={s.path}
                  type="button"
                  onClick={() => {
                    setPath(s.path);
                    setError(null);
                    if (!name) setName(s.name);
                  }}
                  className="min-h-[26px] rounded-[6px] px-2.5 py-1 text-[11.5px] transition-colors hover:bg-[var(--color-bg-hover)]"
                  style={{
                    background:
                      path === s.path ? "var(--color-bg-hover)" : "var(--color-bg-canvas)",
                    border: "1px solid var(--color-border-subtle)",
                    color: "var(--color-text-secondary)",
                  }}
                >
                  {s.name}
                </button>
              ))}
            </div>
          </div>
        )}

        <label
          htmlFor={nameInputId}
          className="mb-1 block text-[12px]"
          style={{ color: "var(--color-text-secondary)" }}
        >
          Display Name (optional)
        </label>
        <input
          id={nameInputId}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Defaults to folder name"
          className="mb-4 w-full rounded-[7px] px-3 py-2 text-[13px] outline-none select-text"
          style={{
            background: "var(--color-bg-canvas)",
            border: "1px solid var(--color-border-subtle)",
            color: "var(--color-text-primary)",
          }}
        />

        {error && (
          <div
            id={errorId}
            role="alert"
            className="mb-3 text-[12px]"
            style={{ color: "var(--color-status-danger)" }}
          >
            {error}
          </div>
        )}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[30px] rounded-[7px] px-3 py-1.5 text-[12.5px] font-medium hover:brightness-110"
            style={{
              background: "var(--color-bg-hover)",
              color: "var(--color-text-primary)",
            }}
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="min-h-[30px] rounded-[7px] px-3.5 py-1.5 text-[12.5px] font-medium transition-opacity disabled:opacity-50"
            style={{
              background: "var(--color-bg-primary)",
              color: "var(--color-text-on-primary)",
            }}
          >
            {submitting ? "Creating..." : "Create Workspace"}
          </button>
        </div>
      </form>
    </div>
  );
}

export function CloseGuardModal({
  targetTitle,
  reason = "process",
  onCancel,
  onConfirm,
  onFallbackFocus,
}: {
  targetTitle: string | null;
  reason?: "process" | "unsaved";
  onCancel: () => void;
  onConfirm: () => void;
  onFallbackFocus?: () => void;
}) {
  const headingId = useId();
  const descId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useDialogFocus(Boolean(targetTitle), onCancel, {
    containerRef: dialogRef,
    onFallbackFocus,
  });

  if (!targetTitle) return null;

  const isUnsaved = reason === "unsaved";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center"
      style={{ background: "rgba(0,0,0,0.55)" }}
      onMouseDown={onCancel}
    >
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={headingId}
        aria-describedby={descId}
        onMouseDown={(e) => e.stopPropagation()}
        className="modal-enter w-[400px] max-w-[92vw] rounded-[12px] p-5 shadow-2xl"
        style={{
          background: "var(--color-bg-surface)",
          border: "1px solid var(--color-border-strong)",
        }}
      >
        <h3 id={headingId} className="mb-2 text-[15px] font-semibold">
          {isUnsaved ? "Discard unsaved changes?" : "Close active process?"}
        </h3>
        <p id={descId} className="mb-4 text-[13px]" style={{ color: "var(--color-text-secondary)" }}>
          {isUnsaved
            ? `"${targetTitle}" has unsaved edits. Closing it will discard your changes.`
            : `"${targetTitle}" still has a running process. Closing it will terminate the session.`}
        </p>
        <div data-dialog-actions="true" className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="flex min-h-[30px] items-center gap-1.5 rounded-[7px] px-3 py-1.5 text-[12.5px] font-medium"
            style={{
              background: "var(--color-bg-hover)",
              color: "var(--color-text-primary)",
            }}
          >
            <span>{isUnsaved ? "Keep Editing" : "Cancel"}</span>
            <kbd
              aria-hidden="true"
              className="rounded px-1 py-0.5 text-[10px] font-normal opacity-70"
              style={{ border: "1px solid var(--color-border-strong)" }}
            >
              Esc
            </kbd>
          </button>
          <button
            type="button"
            autoFocus
            data-dialog-danger="true"
            onClick={onConfirm}
            className="flex min-h-[30px] items-center gap-1.5 rounded-[7px] px-3.5 py-1.5 text-[12.5px] font-medium text-white"
            style={{ background: "var(--color-status-danger)" }}
          >
            <span>{isUnsaved ? "Discard & Close" : "Close Pane"}</span>
            <kbd
              aria-hidden="true"
              className="rounded border border-white/35 px-1 py-0.5 text-[10px] font-normal opacity-90"
            >
              Enter
            </kbd>
          </button>
        </div>
      </div>
    </div>
  );
}

export function RemoveWorkspaceModal({
  workspaceName,
  paneCount,
  activeProcessCount,
  onCancel,
  onConfirm,
  onFallbackFocus,
}: {
  workspaceName: string | null;
  paneCount: number;
  activeProcessCount: number;
  onCancel: () => void;
  onConfirm: () => void;
  onFallbackFocus?: () => void;
}) {
  const headingId = useId();
  const descId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useDialogFocus(Boolean(workspaceName), onCancel, {
    containerRef: dialogRef,
    onFallbackFocus,
  });

  if (!workspaceName) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center"
      style={{ background: "rgba(0,0,0,0.55)" }}
      onMouseDown={onCancel}
    >
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={headingId}
        aria-describedby={descId}
        onMouseDown={(e) => e.stopPropagation()}
        className="modal-enter w-[410px] max-w-[92vw] rounded-[12px] p-5 shadow-2xl"
        style={{
          background: "var(--color-bg-surface)",
          border: "1px solid var(--color-border-strong)",
        }}
      >
        <h3 id={headingId} className="mb-2 text-[15px] font-semibold">
          Remove "{workspaceName}"?
        </h3>
        <p id={descId} className="mb-4 text-[13px]" style={{ color: "var(--color-text-secondary)" }}>
          {activeProcessCount > 0
            ? `This workspace has ${activeProcessCount} active ${
                activeProcessCount === 1 ? "process" : "processes"
              } across ${paneCount} ${paneCount === 1 ? "pane" : "panes"}. Removing it terminates those sessions and removes it from your Cockpit.`
            : `This removes the workspace and closes its ${paneCount} ${
                paneCount === 1 ? "pane" : "panes"
              }. Files on disk are not deleted.`}
        </p>
        <div data-dialog-actions="true" className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="flex min-h-[30px] items-center gap-1.5 rounded-[7px] px-3 py-1.5 text-[12.5px] font-medium"
            style={{
              background: "var(--color-bg-hover)",
              color: "var(--color-text-primary)",
            }}
          >
            <span>Keep Workspace</span>
            <kbd
              aria-hidden="true"
              className="rounded px-1 py-0.5 text-[10px] font-normal opacity-70"
              style={{ border: "1px solid var(--color-border-strong)" }}
            >
              Esc
            </kbd>
          </button>
          <button
            type="button"
            autoFocus
            data-dialog-danger="true"
            onClick={onConfirm}
            className="flex min-h-[30px] items-center gap-1.5 rounded-[7px] px-3.5 py-1.5 text-[12.5px] font-medium text-white"
            style={{ background: "var(--color-status-danger)" }}
          >
            <span>Remove Workspace</span>
            <kbd
              aria-hidden="true"
              className="rounded border border-white/35 px-1 py-0.5 text-[10px] font-normal opacity-90"
            >
              Enter
            </kbd>
          </button>
        </div>
      </div>
    </div>
  );
}

export function AppsModal({
  open,
  workspace,
  integrations,
  onClose,
  onFallbackFocus,
  onLaunchTool,
  onOpenSurface,
}: {
  open: boolean;
  workspace: DesktopWorkspace | null;
  integrations: IntegrationItem[];
  onClose: () => void;
  onFallbackFocus?: () => void;
  onLaunchTool: (toolId: string) => void;
  onOpenSurface: (kind: PaneKind) => void;
}) {
  const headingId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const firstAvailableId = integrations.find((tool) => tool.available)?.id ?? null;
  useDialogFocus(open, onClose, { containerRef: dialogRef, onFallbackFocus });

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center"
      style={{ background: "rgba(0,0,0,0.55)" }}
      onMouseDown={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        onMouseDown={(e) => e.stopPropagation()}
        className="modal-enter w-[420px] max-w-[92vw] rounded-[12px] p-5 shadow-2xl"
        style={{
          background: "var(--color-bg-surface)",
          border: "1px solid var(--color-border-strong)",
        }}
      >
        <div className="mb-3 flex items-center justify-between">
          <h3 id={headingId} className="text-[15px] font-semibold">
            Apps & Tools
          </h3>
          <button
            type="button"
            autoFocus={firstAvailableId === null}
            onClick={onClose}
            aria-label="Close dialog"
            className="flex min-h-[26px] min-w-[26px] items-center justify-center rounded hover:bg-[var(--color-bg-hover)]"
            style={{ color: "var(--color-text-muted)" }}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>
        <p className="mb-3 text-[12px]" style={{ color: "var(--color-text-muted)" }}>
          Workspace: {workspace?.name ?? "No Workspace"}
        </p>
        <div className="flex flex-col gap-1.5">
          {integrations.map((tool) => (
            <button
              key={tool.id}
              type="button"
              autoFocus={tool.id === firstAvailableId}
              disabled={!tool.available}
              onClick={() => {
                onLaunchTool(tool.id);
                onClose();
              }}
              className="flex min-h-[36px] items-center justify-between rounded-[7px] px-3 py-2 text-left text-[13px] transition-colors disabled:cursor-not-allowed disabled:opacity-40 hover:bg-[var(--color-bg-hover)]"
              style={{ border: "1px solid var(--color-border-subtle)" }}
            >
              <span>{tool.name}</span>
              <span className="text-[11.5px]" style={{ color: "var(--color-text-muted)" }}>
                {tool.available ? "Launch" : "Not installed"}
              </span>
            </button>
          ))}
          <button
            type="button"
            disabled={!workspace}
            title={workspace ? "Open Webpage Pane" : "Create a workspace first"}
            onClick={() => {
              onOpenSurface({ type: "webpage", url: DEFAULT_BROWSER_HOME_URL });
              onClose();
            }}
            className="mt-1 flex min-h-[36px] items-center justify-between rounded-[7px] px-3 py-2 text-left text-[13px] transition-colors disabled:cursor-not-allowed disabled:opacity-40 hover:bg-[var(--color-bg-hover)]"
            style={{ border: "1px solid var(--color-border-subtle)" }}
          >
            <span>Webpage Pane</span>
            <span className="text-[11.5px]" style={{ color: "var(--color-text-muted)" }}>
              {workspace ? "Open" : "Requires workspace"}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}

/** Shown only on machines where Tony decides whether to use the graphics card. */
function GraphicsSetting() {
  const [state, setState] = useState<GraphicsState | null>(null);
  const noteId = useId();

  useEffect(() => {
    let active = true;
    void api
      .getGraphics()
      .then((s) => {
        if (active) setState(s);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  if (!state?.available) return null;
  const change = (on: boolean) => {
    const before = state;
    setState({ ...state, on, failed: false });
    void api.setGraphics(on).catch(() => setState(before));
  };

  return (
    <label className="flex items-center justify-between py-2">
      <span className="text-[13px]">
        Use the graphics card
        <span
          id={noteId}
          className="block text-[12px]"
          style={{ color: "var(--color-text-muted)" }}
        >
          {state.failed
            ? "Turned off because Tony did not start properly last time."
            : "Changes apply the next time Tony starts."}
        </span>
      </span>
      <input
        type="checkbox"
        aria-describedby={noteId}
        checked={state.on}
        onChange={(e) => change(e.target.checked)}
      />
    </label>
  );
}

export function SettingsModal({
  open,
  theme,
  onToggleTheme,
  onClose,
  onFallbackFocus,
}: {
  open: boolean;
  theme: "dark" | "light";
  onToggleTheme: () => void;
  onClose: () => void;
  onFallbackFocus?: () => void;
}) {
  const headingId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const copyOnSelect = useCopyOnSelect();
  const [appVersion, setAppVersion] = useState<string>(pkg.version);
  useDialogFocus(open, onClose, { containerRef: dialogRef, onFallbackFocus });

  useEffect(() => {
    if (!open) return;
    let active = true;
    void getVersion()
      .then((v) => {
        if (active && v) setAppVersion(v);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center"
      style={{ background: "rgba(0,0,0,0.55)" }}
      onMouseDown={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        onMouseDown={(e) => e.stopPropagation()}
        className="modal-enter max-h-[80vh] w-[560px] max-w-[92vw] overflow-y-auto rounded-[12px] p-5 shadow-2xl"
        style={{
          background: "var(--color-bg-surface)",
          border: "1px solid var(--color-border-strong)",
        }}
      >
        <div className="mb-4 flex items-center justify-between">
          <h3 id={headingId} className="text-[15px] font-semibold">
            Settings
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="flex min-h-[26px] min-w-[26px] items-center justify-center rounded hover:bg-[var(--color-bg-hover)]"
            style={{ color: "var(--color-text-muted)" }}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>
        <div className="flex items-center justify-between py-2">
          <span className="text-[13px]">Appearance</span>
          <button
            type="button"
            autoFocus
            onClick={onToggleTheme}
            className="min-h-[28px] rounded-[7px] px-3 py-1 text-[12px] font-medium transition-colors hover:brightness-110"
            style={{
              background: "var(--color-bg-hover)",
              color: "var(--color-text-primary)",
            }}
          >
            {theme === "dark" ? "Dark" : "Light"}
          </button>
        </div>
        <label className="flex items-center justify-between py-2">
          <span className="text-[13px]">Copy text when it is selected in a terminal</span>
          <input
            type="checkbox"
            checked={copyOnSelect}
            onChange={(e) => setCopyOnSelect(e.target.checked)}
          />
        </label>
        <GraphicsSetting />
        <ShortcutSettings />
        <div
          className="flex items-center justify-between py-2"
          style={{ borderTop: "1px solid var(--color-border-subtle)" }}
        >
          <span className="text-[13px]">Version</span>
          <span
            className="rounded-[6px] px-2 py-0.5 font-mono text-[12px] font-medium tabular-nums"
            style={{
              background: "var(--color-bg-canvas)",
              border: "1px solid var(--color-border-subtle)",
              color: "var(--color-text-secondary)",
            }}
          >
            v{appVersion}
          </span>
        </div>
        <div className="mt-2 text-[12px]" style={{ color: "var(--color-text-muted)" }}>
          Workspaces are saved to workspaces.toml in the tony-the-cat config folder (~/.config on Linux, %APPDATA% on Windows).
        </div>
      </div>
    </div>
  );
}

const BLOCKER_REASON_COPY: Record<IdleBlocker["reason"], string> = {
  agent_working: "Agent is actively working",
  process_running: "Running a command or process",
  agent_not_resumable: "Agent session cannot resume after sleep",
  audio_playing: "Playing audio",
  keep_awake: "Pinned to keep awake",
};

export function DeactivateWorkspaceModal({
  workspaceName,
  blockers,
  onCancel,
  onForceSleep,
  onFallbackFocus,
}: {
  workspaceName: string | null;
  blockers: IdleBlocker[];
  onCancel: () => void;
  onForceSleep: () => void;
  onFallbackFocus?: () => void;
}) {
  const headingId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useDialogFocus(workspaceName !== null, onCancel, {
    containerRef: dialogRef,
    onFallbackFocus,
  });

  if (!workspaceName) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center"
      style={{ background: "rgba(0,0,0,0.55)" }}
      onMouseDown={onCancel}
    >
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={headingId}
        data-cockpit-overlay="true"
        onMouseDown={(e) => e.stopPropagation()}
        className="modal-enter w-[430px] max-w-[92vw] rounded-[12px] p-5 shadow-2xl"
        style={{
          background: "var(--color-bg-surface)",
          border: "1px solid var(--color-border-strong)",
        }}
      >
        <h3 id={headingId} className="text-[15px] font-semibold">
          Make {workspaceName} inactive?
        </h3>
        <p className="mt-1.5 text-[12.5px] leading-relaxed" style={{ color: "var(--color-text-secondary)" }}>
          This workspace has active work that will be interrupted if you put it to sleep now:
        </p>
        <ul
          className="mt-3 flex flex-col gap-1.5 rounded-[8px] p-2.5 text-[12px]"
          style={{
            background: "var(--color-bg-canvas)",
            border: "1px solid var(--color-border-subtle)",
          }}
        >
          {blockers.map((b, i) => (
            <li key={`${b.pane_id}-${i}`} className="flex items-start gap-2">
              <span
                className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full"
                style={{ background: "var(--color-status-warn)" }}
              />
              <span style={{ color: "var(--color-text-primary)" }}>
                <strong className="font-medium">{b.title}:</strong>{" "}
                <span style={{ color: "var(--color-text-secondary)" }}>
                  {BLOCKER_REASON_COPY[b.reason] ?? b.reason}
                </span>
              </span>
            </li>
          ))}
        </ul>
        <div data-dialog-actions="true" className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            autoFocus
            onClick={onCancel}
            className="min-h-[32px] rounded-[7px] px-3 py-1.5 text-[12.5px] transition-colors hover:bg-[var(--color-bg-hover)]"
            style={{ color: "var(--color-text-secondary)" }}
          >
            Cancel
          </button>
          <button
            type="button"
            data-dialog-danger="true"
            onClick={onForceSleep}
            className="min-h-[32px] rounded-[7px] px-3.5 py-1.5 text-[12.5px] font-medium transition-opacity hover:opacity-90"
            style={{
              background: "var(--color-status-danger)",
              color: "#ffffff",
            }}
          >
            Sleep anyway
          </button>
        </div>
      </div>
    </div>
  );
}
