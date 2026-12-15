import type { MouseEvent } from "react";
import appIconUrl from "../../src-tauri/icons/32x32.png";
import type { DesktopWorkspace } from "../types";

export interface WindowBarProps {
  activeWorkspace: DesktopWorkspace | null;
  maximized: boolean;
  focused: boolean;
  onClose: () => void;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  onStartDragging: () => void;
}

type ControlKind = "close" | "minimize" | "maximize";

interface ControlSpec {
  kind: ControlKind;
  label: string;
  onClick: () => void;
}

function ControlGlyph({ kind, maximized }: { kind: ControlKind; maximized: boolean }) {
  const common = {
    className: "window-dot-glyph",
    viewBox: "0 0 10 10",
    fill: "none",
    "aria-hidden": true,
  } as const;
  const stroke = { stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" } as const;
  if (kind === "close") {
    return (
      <svg {...common}>
        <path d="M2 2L8 8M8 2L2 8" {...stroke} />
      </svg>
    );
  }
  if (kind === "minimize") {
    return (
      <svg {...common}>
        <path d="M2 5H8" {...stroke} />
      </svg>
    );
  }
  if (maximized) {
    return (
      <svg {...common}>
        <path d="M3.5 3.5V2.5H7.5V6.5H6.5M2.5 3.5H6.5V7.5H2.5Z" {...stroke} strokeWidth={1.25} />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <rect x="2" y="2" width="6" height="6" rx="1" {...stroke} strokeWidth={1.35} />
    </svg>
  );
}

export function WindowBar({
  activeWorkspace,
  maximized,
  focused,
  onClose,
  onMinimize,
  onToggleMaximize,
  onStartDragging,
}: WindowBarProps) {
  // Circular (macOS-style) buttons on the left, Windows semantics:
  // close, maximize/restore in the middle, minimize ("hide") last.
  const controls: ControlSpec[] = [
    { kind: "close", label: "Close window", onClick: onClose },
    {
      kind: "maximize",
      label: maximized ? "Restore window" : "Maximize window",
      onClick: onToggleMaximize,
    },
    { kind: "minimize", label: "Minimize window", onClick: onMinimize },
  ];

  const handleBarMouseDown = (e: MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) {
      return;
    }
    if (e.target instanceof Element && e.target.closest("[data-window-control]")) {
      return;
    }
    if (e.detail === 2) {
      e.preventDefault();
      onToggleMaximize();
      return;
    }
    if (e.detail === 1) {
      // Wait for a small pointer move before invoking xdg_toplevel.move / startDragging
      // so double-clicking to maximize on Wayland/KWin isn't hijacked by a drag grab.
      const startX = e.clientX;
      const startY = e.clientY;
      const cleanup = () => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", cleanup);
        window.removeEventListener("blur", cleanup);
      };
      const onMove = (ev: globalThis.MouseEvent) => {
        if ((ev.buttons & 1) === 0) {
          cleanup();
          return;
        }
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) >= 4) {
          cleanup();
          onStartDragging();
        }
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", cleanup);
      window.addEventListener("blur", cleanup);
    }
  };

  const titleText = activeWorkspace
    ? `Tony The Cat \u00b7 ${activeWorkspace.name}`
    : "Tony The Cat";

  const fullTooltip = activeWorkspace
    ? `${activeWorkspace.name} (${activeWorkspace.root_dir})`
    : "Tony The Cat";

  return (
    <div
      role="region"
      aria-label="Window bar"
      data-focused={focused ? "true" : "false"}
      onMouseDown={handleBarMouseDown}
      className="relative z-20 grid h-[30px] shrink-0 select-none grid-cols-[1fr_minmax(0,auto)_1fr] items-center gap-2 px-2.5"
      style={{
        background: "var(--color-bg-titlebar)",
        borderBottom: "1px solid var(--color-border-subtle)",
      }}
    >
      <div
        role="group"
        aria-label="Window controls"
        className="window-controls flex items-center gap-0.5 justify-self-start"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {controls.map(({ kind, label, onClick }) => (
          <button
            key={kind}
            type="button"
            data-window-control={kind}
            aria-label={label}
            data-tooltip={label}
            onClick={onClick}
            className="window-control-btn flex h-[24px] w-[24px] items-center justify-center rounded-full"
          >
            <span className="window-dot" data-kind={kind}>
              <ControlGlyph kind={kind} maximized={maximized} />
            </span>
          </button>
        ))}
      </div>

      <div
        className="flex min-w-0 items-center justify-self-center gap-1.5"
        title={fullTooltip}
      >
        <img
          src={appIconUrl}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="h-[14px] w-[14px] shrink-0 rounded-[3px]"
        />
        <span
          className="truncate text-[11.5px] font-medium"
          style={{
            color: focused ? "var(--color-text-secondary)" : "var(--color-text-muted)",
          }}
        >
          {titleText}
        </span>
      </div>

      <div aria-hidden="true" className="justify-self-end" />
    </div>
  );
}
