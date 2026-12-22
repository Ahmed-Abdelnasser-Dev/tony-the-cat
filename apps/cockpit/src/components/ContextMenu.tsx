import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

export interface MenuItem {
  label: string;
  icon?: ReactNode;
  shortcut?: string;
  disabled?: boolean;
  checked?: boolean;
  /** Draws a line above this item. */
  separated?: boolean;
  onSelect: () => void;
}

const MARGIN = 6;

function place(at: number, size: number, low: number, high: number, limit: number): number {
  // A Pane too small for the menu cannot hold it, so the window is the limit.
  const [min, max] = high - low >= size + 2 * MARGIN ? [low, high] : [0, limit];
  return Math.max(min + MARGIN, Math.min(at, max - size - MARGIN));
}

/**
 * A right-click menu. It never takes the keyboard focus, so the text field or terminal behind it
 * keeps its selection; its keys are caught on the window instead.
 */
export function ContextMenu({
  label,
  at,
  bounds,
  items,
  hint,
  onClose,
}: {
  label: string;
  at: { x: number; y: number };
  /** Keeps the menu inside this Pane when it fits, so a web page beside it stays visible. */
  bounds?: Element | null;
  items: MenuItem[];
  hint?: string;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState(at);
  const [active, setActive] = useState(-1);
  const latest = useRef({ items, active, onClose });
  latest.current = { items, active, onClose };

  useLayoutEffect(() => {
    const menu = ref.current?.getBoundingClientRect();
    if (!menu) return;
    const area = bounds?.getBoundingClientRect() ?? new DOMRect(0, 0, 0, 0);
    setPos({
      x: place(at.x, menu.width, area.left, area.right, window.innerWidth),
      y: place(at.y, menu.height, area.top, area.bottom, window.innerHeight),
    });
  }, [at.x, at.y, bounds]);

  useEffect(() => {
    const close = () => latest.current.onClose();
    const onMouseDown = (ev: MouseEvent) => {
      if (!ref.current?.contains(ev.target as Node)) close();
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      const { items, active } = latest.current;
      if (["Control", "Shift", "Alt", "Meta"].includes(ev.key)) return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
      const enabled = items.flatMap((item, i) => (item.disabled ? [] : [i]));
      const step = (delta: number) => {
        const from = enabled.indexOf(active);
        const next = from < 0 ? (delta > 0 ? 0 : enabled.length - 1) : from + delta;
        setActive(enabled[(next + enabled.length) % enabled.length] ?? -1);
      };
      if (ev.key === "ArrowDown") step(1);
      else if (ev.key === "ArrowUp") step(-1);
      else {
        close();
        if ((ev.key === "Enter" || ev.key === " ") && items[active]) items[active].onSelect();
      }
    };
    window.addEventListener("mousedown", onMouseDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    window.addEventListener("wheel", close, { capture: true, passive: true });
    return () => {
      window.removeEventListener("mousedown", onMouseDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
      window.removeEventListener("wheel", close, true);
    };
  }, []);

  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      data-context-menu="true"
      onMouseDown={(ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      }}
      onContextMenu={(ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      }}
      className="menu-enter fixed z-50 w-[216px] rounded-[8px] py-1 shadow-xl"
      style={{
        left: pos.x,
        top: pos.y,
        background: "var(--color-bg-shell)",
        border: "1px solid var(--color-border-strong)",
        color: "var(--color-text-primary)",
      }}
    >
      {items.map((item, i) => (
        <Fragment key={item.label}>
          {item.separated && i > 0 && (
            <div
              role="separator"
              className="my-1 h-px w-full"
              style={{ background: "var(--color-border-subtle)" }}
            />
          )}
          <button
            type="button"
            role={item.checked === undefined ? "menuitem" : "menuitemcheckbox"}
            aria-checked={item.checked}
            disabled={item.disabled}
            tabIndex={-1}
            data-active={i === active || undefined}
            onMouseEnter={() => setActive(i)}
            onMouseLeave={() => setActive(-1)}
            onClick={() => {
              onClose();
              item.onSelect();
            }}
            className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-[12px] disabled:cursor-not-allowed disabled:opacity-40"
            style={{
              background:
                i === active && !item.disabled ? "var(--color-bg-hover)" : undefined,
            }}
          >
            <span className="flex min-w-0 items-center gap-2">
              <span aria-hidden="true" className="flex w-3 shrink-0 justify-center">
                {item.checked ? "✓" : item.icon}
              </span>
              <span className="truncate">{item.label}</span>
            </span>
            {item.shortcut && (
              <span
                className="shrink-0 text-[10.5px]"
                style={{ color: "var(--color-text-muted)" }}
              >
                {item.shortcut}
              </span>
            )}
          </button>
        </Fragment>
      ))}
      {hint && (
        <div
          className="mt-1 border-t px-3 py-1.5 text-[10.5px]"
          style={{
            borderColor: "var(--color-border-subtle)",
            color: "var(--color-text-muted)",
          }}
        >
          {hint}
        </div>
      )}
    </div>,
    document.body
  );
}
