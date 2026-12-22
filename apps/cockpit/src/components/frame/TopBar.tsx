import { useState, type MouseEvent } from "react";
import { Gauge, LayoutPanelLeft, PanelLeft, Search, SlidersHorizontal } from "lucide-react";
import { shortcutLabel } from "../../lib/shortcuts";
import { useShortcutConfig } from "../../lib/shortcutStore";
import type { IntegrationItem } from "../../types";
import { AppsButton } from "../dialogs/Apps";
import { LayoutMenu, layoutName, type LayoutPickerProps } from "../LayoutPicker";
import { IconButton } from "../ui";

export interface TopBarProps {
  maximized: boolean;
  focused: boolean;
  onClose: () => void;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  onStartDragging: () => void;
  listOpen: boolean;
  onToggleList: () => void;
  onOpenSearch: () => void;
  /** `null` without an open project. */
  layout: LayoutPickerProps | null;
  projectName: string | null;
  apps: IntegrationItem[];
  onLaunchApp: (appId: string) => void;
  onOpenUsage: () => void;
  onOpenSettings: () => void;
}

/** Moving a window starts only after this many pixels, so a double-click can maximize it. */
const DRAG_START_PX = 4;

const GLYPHS = {
  close: "M2 2L8 8M8 2L2 8",
  minimize: "M2 5H8",
  maximize: "M2.5 2.5H7.5V7.5H2.5Z",
  restore: "M3.5 3.5V2.5H7.5V6.5H6.5M2.5 3.5H6.5V7.5H2.5Z",
};

export function TopBar({
  maximized,
  focused,
  onClose,
  onMinimize,
  onToggleMaximize,
  onStartDragging,
  listOpen,
  onToggleList,
  onOpenSearch,
  layout,
  projectName,
  apps,
  onLaunchApp,
  onOpenUsage,
  onOpenSettings,
}: TopBarProps) {
  const shortcuts = useShortcutConfig();
  const [layoutAnchor, setLayoutAnchor] = useState<HTMLElement | null>(null);
  const searchKey = shortcutLabel(shortcuts, "palette");
  const listLabel = listOpen ? "Hide the list" : "Show the list";

  const controls = [
    { kind: "close", label: "Close window", glyph: GLYPHS.close, onClick: onClose },
    {
      kind: "maximize",
      label: maximized ? "Restore window" : "Maximize window",
      glyph: maximized ? GLYPHS.restore : GLYPHS.maximize,
      onClick: onToggleMaximize,
    },
    { kind: "minimize", label: "Minimize window", glyph: GLYPHS.minimize, onClick: onMinimize },
  ];

  const onMouseDown = (e: MouseEvent) => {
    if (e.button !== 0 || (e.target instanceof Element && e.target.closest("button"))) return;
    if (e.detail === 2) {
      e.preventDefault();
      onToggleMaximize();
      return;
    }
    if (e.detail !== 1) return;
    const { clientX, clientY } = e;
    const stop = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", stop);
      window.removeEventListener("blur", stop);
    };
    const onMove = (ev: globalThis.MouseEvent) => {
      if ((ev.buttons & 1) === 0) return stop();
      if (Math.hypot(ev.clientX - clientX, ev.clientY - clientY) < DRAG_START_PX) return;
      stop();
      onStartDragging();
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", stop);
    window.addEventListener("blur", stop);
  };

  return (
    <header
      role="banner"
      aria-label="Window bar"
      data-focused={focused}
      className="top-bar"
      onMouseDown={onMouseDown}
    >
      <div role="group" aria-label="Window" className="top-bar-window">
        {controls.map(({ kind, label, glyph, onClick }) => (
          <button
            key={kind}
            type="button"
            aria-label={label}
            data-tip={label}
            onClick={onClick}
            className="window-control-btn"
          >
            <span className="window-dot" data-kind={kind}>
              <svg className="window-dot-glyph" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                <path d={glyph} stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </span>
          </button>
        ))}
      </div>

      <div className="top-bar-side">
        <IconButton
          label={listLabel}
          shortcut={shortcutLabel(shortcuts, "sidebar")}
          aria-expanded={listOpen}
          onClick={onToggleList}
        >
          <PanelLeft size={18} aria-hidden="true" />
        </IconButton>
      </div>

      <button
        type="button"
        aria-label="Search"
        aria-keyshortcuts={searchKey?.replace("Ctrl", "Control")}
        onClick={onOpenSearch}
        className="top-bar-search"
      >
        <Search size={16} aria-hidden="true" className="shrink-0" />
        <span className="min-w-0 flex-1 truncate text-left">Search projects, sessions and commands</span>
        {searchKey && <kbd className="ui-kbd">{searchKey}</kbd>}
      </button>

      <div className="top-bar-side justify-end">
        <IconButton
          label={layout ? `Layout: ${layoutName(layout)}` : "Layout"}
          disabled={!layout}
          aria-haspopup="menu"
          aria-expanded={layoutAnchor !== null}
          onClick={(e) => {
            const button = e.currentTarget;
            setLayoutAnchor((open) => (open ? null : button));
          }}
        >
          <LayoutPanelLeft size={18} aria-hidden="true" />
        </IconButton>
        <AppsButton projectName={projectName} apps={apps} onLaunch={onLaunchApp} />
        <IconButton label="Usage" shortcut={shortcutLabel(shortcuts, "usage")} onClick={onOpenUsage}>
          <Gauge size={18} aria-hidden="true" />
        </IconButton>
        <IconButton label="Settings" onClick={onOpenSettings}>
          <SlidersHorizontal size={18} aria-hidden="true" />
        </IconButton>
      </div>
      {layout && layoutAnchor && (
        <LayoutMenu {...layout} anchor={layoutAnchor} onClose={() => setLayoutAnchor(null)} />
      )}
    </header>
  );
}
