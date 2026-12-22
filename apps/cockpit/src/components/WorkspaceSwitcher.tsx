import type { DesktopWorkspace } from "../types";
import {
  resolveWorkspaceActivityState,
  WorkspaceIconBadge,
  WorkspaceStatusDot,
} from "../lib/workspaceAppearance";

export interface WorkspaceSwitcherProps {
  open: boolean;
  workspaces: DesktopWorkspace[];
  activeWorkspaceId: string | null;
  selectedIndex: number;
  /** The modifiers whose release opens the selection, such as "Ctrl". */
  holdLabel: string;
  asleepWorkspaceIds: ReadonlySet<string>;
  onSelectIndex: (index: number) => void;
  onCommit: (workspaceId: string) => void;
  onCancel: () => void;
}

/**
 * Deferred MRU workspace switcher (Ctrl+Tab / Ctrl+Shift+Tab).
 *
 * Displays workspaces in Most Recently Used order without activating or waking
 * intermediate sleeping workspaces. Commits only when the user releases the held modifier,
 * presses Enter, or clicks a row.
 */
export function WorkspaceSwitcher({
  open,
  workspaces,
  activeWorkspaceId,
  selectedIndex,
  holdLabel,
  asleepWorkspaceIds,
  onSelectIndex,
  onCommit,
  onCancel,
}: WorkspaceSwitcherProps) {
  if (!open || workspaces.length === 0) return null;

  const clamped = Math.max(0, Math.min(selectedIndex, workspaces.length - 1));

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[16vh]"
      style={{ background: "rgba(0,0,0,0.45)" }}
      onMouseDown={onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Switch workspace"
        data-cockpit-overlay="true"
        onMouseDown={(e) => e.stopPropagation()}
        className="modal-enter w-[460px] max-w-[92vw] overflow-hidden rounded-[12px] shadow-2xl"
        style={{
          background: "var(--color-bg-surface)",
          border: "1px solid var(--color-border-strong)",
        }}
      >
        <div
          className="flex items-center justify-between px-3.5 py-2.5 text-[11.5px]"
          style={{
            borderBottom: "1px solid var(--color-border-subtle)",
            color: "var(--color-text-muted)",
          }}
        >
          <span
            className="font-semibold tracking-tight"
            style={{ color: "var(--color-text-primary)" }}
          >
            Switch Workspace
          </span>
          <span>Tab cycle · Release {holdLabel} to open · Esc cancel</span>
        </div>

        <div
          role="listbox"
          aria-label="Workspaces"
          className="max-h-[340px] overflow-y-auto p-1.5"
        >
          {workspaces.map((ws, idx) => {
            const isSelected = idx === clamped;
            const isActive = ws.id === activeWorkspaceId;
            const isAsleep = asleepWorkspaceIds.has(ws.id) && !isActive;
            const wsState = resolveWorkspaceActivityState(
              ws.id,
              activeWorkspaceId,
              asleepWorkspaceIds
            );

            return (
              <button
                key={ws.id}
                type="button"
                role="option"
                aria-selected={isSelected}
                onMouseEnter={() => onSelectIndex(idx)}
                onClick={() => onCommit(ws.id)}
                className="flex min-h-[42px] w-full items-center gap-2.5 rounded-[8px] px-3 py-2 text-left transition-colors"
                style={{
                  background: isSelected ? "var(--color-bg-active)" : "transparent",
                  outline: isSelected ? "2px solid var(--color-accent)" : "none",
                  outlineOffset: "-2px",
                }}
              >
                <WorkspaceStatusDot state={wsState} />
                <WorkspaceIconBadge
                  icon={ws.icon}
                  color={ws.color}
                  state={wsState}
                  size="sm"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span
                      className="truncate text-[13px] font-medium"
                      style={{ color: "var(--color-text-primary)" }}
                    >
                      {ws.name}
                    </span>
                    {isActive && (
                      <span
                        className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                        style={{
                          background: "var(--color-bg-hover)",
                          color: "var(--color-text-secondary)",
                        }}
                      >
                        Current
                      </span>
                    )}
                    {isAsleep && (
                      <span
                        className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                        style={{
                          background: "var(--color-bg-hover)",
                          color: "var(--color-text-muted)",
                        }}
                      >
                        Asleep
                      </span>
                    )}
                  </div>
                  <div
                    className="truncate text-[11px]"
                    style={{ color: "var(--color-text-muted)" }}
                  >
                    {ws.root_dir}
                  </div>
                </div>
                <span
                  className="shrink-0 text-[11px] tabular-nums"
                  style={{ color: "var(--color-text-muted)" }}
                >
                  {ws.panes.length} {ws.panes.length === 1 ? "pane" : "panes"}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
