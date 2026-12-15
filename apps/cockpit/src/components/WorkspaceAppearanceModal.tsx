import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Check, RotateCcw, Search, X } from "lucide-react";
import type { DesktopWorkspace } from "../types";
import { useDialogFocus } from "../lib/dialogFocus";
import {
  WORKSPACE_COLORS,
  WORKSPACE_ICON_CATEGORIES,
  WORKSPACE_ICONS,
  WorkspaceIconBadge,
  type WorkspaceActivityState,
  type WorkspaceIconCategory,
} from "../lib/workspaceAppearance";

export interface WorkspaceAppearanceModalProps {
  workspace: DesktopWorkspace | null;
  state: WorkspaceActivityState;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMove: (delta: -1 | 1) => void;
  onSave: (workspaceId: string, icon: string | null, color: string | null) => Promise<void> | void;
  onClose: () => void;
  onFallbackFocus?: () => void;
}

export function WorkspaceAppearanceModal({
  workspace,
  state,
  canMoveUp,
  canMoveDown,
  onMove,
  onSave,
  onClose,
  onFallbackFocus,
}: WorkspaceAppearanceModalProps) {
  const open = workspace !== null;
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const [selectedIcon, setSelectedIcon] = useState<string | null>(workspace?.icon ?? null);
  const [selectedColor, setSelectedColor] = useState<string | null>(workspace?.color ?? null);
  const [category, setCategory] = useState<"all" | WorkspaceIconCategory>("all");
  const [query, setQuery] = useState("");

  useDialogFocus(open, onClose, { containerRef: dialogRef, onFallbackFocus });

  useEffect(() => {
    if (workspace) {
      setSelectedIcon(workspace.icon ?? null);
      setSelectedColor(workspace.color ?? null);
      setCategory("all");
      setQuery("");
    }
  }, [workspace?.id, workspace?.icon, workspace?.color]);

  const filteredIcons = useMemo(() => {
    const q = query.trim().toLowerCase();
    return WORKSPACE_ICONS.filter((entry) => {
      if (category !== "all" && entry.category !== category) return false;
      if (!q) return true;
      return (
        entry.label.toLowerCase().includes(q) ||
        entry.id.toLowerCase().includes(q) ||
        entry.keywords.toLowerCase().includes(q) ||
        entry.category.toLowerCase().includes(q)
      );
    });
  }, [category, query]);

  if (!workspace) return null;

  const applySelection = (nextIcon: string | null, nextColor: string | null) => {
    setSelectedIcon(nextIcon);
    setSelectedColor(nextColor);
    void onSave(workspace.id, nextIcon, nextColor);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: "rgba(0,0,0,0.55)" }}
      onMouseDown={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={`Customize ${workspace.name}`}
        data-cockpit-overlay="true"
        onMouseDown={(e) => e.stopPropagation()}
        className="modal-enter flex max-h-[84vh] w-[540px] max-w-[94vw] flex-col overflow-hidden rounded-[12px] shadow-2xl"
        style={{
          background: "var(--color-bg-surface)",
          border: "1px solid var(--color-border-strong)",
        }}
      >
        {/* Header + Live Preview */}
        <div
          className="flex items-center justify-between gap-3 px-4 py-3"
          style={{ borderBottom: "1px solid var(--color-border-subtle)" }}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <WorkspaceIconBadge
              icon={selectedIcon}
              color={selectedColor}
              state={state}
              size="md"
            />
            <div className="min-w-0">
              <div
                className="truncate text-[13.5px] font-semibold"
                style={{ color: "var(--color-text-primary)" }}
              >
                Customize {workspace.name}
              </div>
              <div className="text-[11px]" style={{ color: "var(--color-text-muted)" }}>
                Choose an icon, color, or both
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              disabled={!canMoveUp}
              onClick={() => onMove(-1)}
              aria-label={`Move ${workspace.name} up`}
              title="Move workspace up"
              className="flex min-h-[26px] min-w-[26px] items-center justify-center rounded-[6px] transition-colors hover:bg-[var(--color-bg-hover)] disabled:opacity-35"
              style={{ color: "var(--color-text-secondary)" }}
            >
              <ArrowUp size={13} aria-hidden="true" />
            </button>
            <button
              type="button"
              disabled={!canMoveDown}
              onClick={() => onMove(1)}
              aria-label={`Move ${workspace.name} down`}
              title="Move workspace down"
              className="flex min-h-[26px] min-w-[26px] items-center justify-center rounded-[6px] transition-colors hover:bg-[var(--color-bg-hover)] disabled:opacity-35"
              style={{ color: "var(--color-text-secondary)" }}
            >
              <ArrowDown size={13} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close customize workspace"
              className="flex min-h-[26px] min-w-[26px] items-center justify-center rounded-[6px] transition-colors hover:bg-[var(--color-bg-hover)]"
              style={{ color: "var(--color-text-muted)" }}
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Color Swatches */}
        <div
          className="px-4 py-3"
          style={{ borderBottom: "1px solid var(--color-border-subtle)" }}
        >
          <div className="mb-2 flex items-center justify-between">
            <span
              className="text-[11px] font-semibold uppercase tracking-wider"
              style={{ color: "var(--color-text-muted)" }}
            >
              Color
            </span>
            <div className="flex items-center gap-2 text-[10.5px]" style={{ color: "var(--color-text-muted)" }}>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2 w-2 rounded-full" style={{ background: "var(--color-ws-active)" }} />
                Active
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2 w-2 rounded-full" style={{ background: "var(--color-ws-idle)" }} />
                Idle
              </span>
              <span className="inline-flex items-center gap-1">
                <span
                  className="inline-block h-2 w-2 rounded-full"
                  style={{ border: "1.5px solid var(--color-ws-inactive-ring)" }}
                />
                Inactive
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Workspace color">
            <button
              type="button"
              aria-label="Default color"
              aria-pressed={selectedColor === null}
              title="Default (theme)"
              onClick={() => applySelection(selectedIcon, null)}
              className="flex h-[26px] items-center gap-1 rounded-full px-2.5 text-[11px] font-medium transition-colors"
              style={{
                background: selectedColor === null ? "var(--color-bg-active)" : "var(--color-bg-canvas)",
                border:
                  selectedColor === null
                    ? "1.5px solid var(--color-accent)"
                    : "1px solid var(--color-border-subtle)",
                color: "var(--color-text-primary)",
              }}
            >
              Default
            </button>
            {WORKSPACE_COLORS.map((swatch) => {
              const isSelected = selectedColor === swatch.id;
              return (
                <button
                  key={swatch.id}
                  type="button"
                  aria-label={swatch.label}
                  aria-pressed={isSelected}
                  title={swatch.label}
                  onClick={() => applySelection(selectedIcon, swatch.id)}
                  className="flex h-[24px] w-[24px] items-center justify-center rounded-full transition-transform hover:scale-110 active:scale-95"
                  style={{
                    background: swatch.darkFg,
                    boxShadow: isSelected
                      ? "0 0 0 2px var(--color-bg-surface), 0 0 0 4px var(--color-accent)"
                      : "none",
                  }}
                >
                  {isSelected && <Check size={12} color="#09090b" strokeWidth={2.75} aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        </div>

        {/* Icon Search + Category Tabs */}
        <div className="flex flex-col gap-2.5 px-4 pt-3 pb-2">
          <div className="relative">
            <Search
              size={13}
              aria-hidden="true"
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2"
              style={{ color: "var(--color-text-muted)" }}
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Search icons"
              placeholder="Search 100+ icons (cat, coffee, rocket, database...)"
              className="h-[32px] w-full rounded-[7px] pl-8 pr-3 text-[12.5px] outline-none select-text"
              style={{
                background: "var(--color-bg-canvas)",
                border: "1px solid var(--color-border-subtle)",
                color: "var(--color-text-primary)",
              }}
            />
          </div>

          <div
            className="flex flex-wrap items-center gap-1"
            role="tablist"
            aria-label="Icon categories"
          >
            {WORKSPACE_ICON_CATEGORIES.map((cat) => {
              const active = category === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setCategory(cat.id)}
                  className="rounded-[6px] px-2 py-1 text-[11px] font-medium transition-colors"
                  style={{
                    background: active ? "var(--color-bg-active)" : "transparent",
                    color: active ? "var(--color-text-primary)" : "var(--color-text-muted)",
                    border: active
                      ? "1px solid var(--color-border-strong)"
                      : "1px solid transparent",
                  }}
                >
                  {cat.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Icon Grid */}
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-3">
          {filteredIcons.length === 0 ? (
            <div
              className="py-8 text-center text-[12px]"
              style={{ color: "var(--color-text-muted)" }}
            >
              No icons match "{query.trim()}"
            </div>
          ) : (
            <div
              className="grid grid-cols-8 gap-1.5 sm:grid-cols-10"
              role="group"
              aria-label="Workspace icons"
            >
              {filteredIcons.map((entry) => {
                const isSelected = (selectedIcon ?? "folder") === entry.id;
                const IconComp = entry.Icon;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    aria-label={entry.label}
                    aria-pressed={isSelected}
                    title={entry.label}
                    onClick={() => applySelection(entry.id, selectedColor)}
                    className="flex h-[38px] w-full items-center justify-center rounded-[7px] transition-colors hover:bg-[var(--color-bg-hover)] active:scale-95"
                    style={{
                      background: isSelected ? "var(--color-bg-active)" : "transparent",
                      border: isSelected
                        ? "1.5px solid var(--color-accent)"
                        : "1px solid transparent",
                      color: isSelected
                        ? "var(--color-text-primary)"
                        : "var(--color-text-secondary)",
                    }}
                  >
                    <IconComp size={16} aria-hidden="true" strokeWidth={1.85} />
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          className="flex items-center justify-between px-4 py-2.5"
          style={{ borderTop: "1px solid var(--color-border-subtle)" }}
        >
          <button
            type="button"
            onClick={() => applySelection(null, null)}
            className="flex min-h-[28px] items-center gap-1.5 rounded-[6px] px-2.5 text-[12px] transition-colors hover:bg-[var(--color-bg-hover)]"
            style={{ color: "var(--color-text-secondary)" }}
          >
            <RotateCcw size={12} aria-hidden="true" />
            <span>Reset to default</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[28px] rounded-[6px] px-3.5 text-[12px] font-medium transition-opacity hover:opacity-90"
            style={{
              background: "var(--color-bg-primary)",
              color: "var(--color-text-on-primary)",
            }}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
