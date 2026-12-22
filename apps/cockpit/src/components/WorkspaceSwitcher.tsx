import { useEffect, useRef } from "react";
import type { DesktopWorkspace } from "../types";
import { getWorkspaceIconComponent, resolveWorkspaceActivityState } from "../lib/workspaceAppearance";
import { shortName } from "./frame/shortName";
import "./search.css";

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
 * presses Enter, or clicks one.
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
  const listRef = useRef<HTMLDivElement | null>(null);
  const clamped = Math.max(0, Math.min(selectedIndex, workspaces.length - 1));

  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" });
  }, [open, clamped]);

  if (!open || workspaces.length === 0) return null;

  return (
    <div className="ui-veil" onMouseDown={onCancel}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Switch project"
        data-cockpit-overlay="true"
        className="ui-dialog switcher modal-enter"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div ref={listRef} role="listbox" aria-label="Projects" className="switcher-projects">
          {workspaces.map((ws, index) => {
            const state = resolveWorkspaceActivityState(ws.id, activeWorkspaceId, asleepWorkspaceIds);
            const says = ws.id === activeWorkspaceId ? ", open now" : state === "inactive" ? ", asleep" : "";
            const Icon = getWorkspaceIconComponent(ws.icon);
            return (
              <button
                key={ws.id}
                type="button"
                role="option"
                aria-label={ws.name + says}
                aria-selected={index === clamped}
                data-asleep={state === "inactive" || undefined}
                className="switcher-project"
                onMouseMove={() => index !== clamped && onSelectIndex(index)}
                onClick={() => onCommit(ws.id)}
              >
                <span className="rail-tile">
                  <Icon size={20} aria-hidden="true" />
                </span>
                <span className="rail-name">
                  {shortName(ws.name).map((line) => (
                    <span key={line}>{line}</span>
                  ))}
                </span>
              </button>
            );
          })}
        </div>
        <p className="switcher-hint">Keep holding {holdLabel}. Let go to switch.</p>
      </div>
    </div>
  );
}
