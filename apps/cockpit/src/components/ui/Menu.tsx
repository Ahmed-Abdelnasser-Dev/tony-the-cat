import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useLeaveCopy } from "./useLeaveCopy";

export interface MenuItem {
  label: string;
  icon?: ReactNode;
  shortcut?: string | null;
  /** Shown in quiet text after the label. */
  note?: string;
  disabled?: boolean;
  checked?: boolean;
  danger?: boolean;
  /** Drawn as a square in a grid of four columns. Tiles come first in a menu. */
  tile?: boolean;
  /** The choice in use. */
  current?: boolean;
  onSelect: () => void;
}

export type MenuEntry = MenuItem | { heading: string } | "line";

export interface MenuProps {
  label: string;
  items: MenuEntry[];
  /** The button it belongs to, or a point for a right-click menu. */
  anchor: HTMLElement | { x: number; y: number };
  /** "above" clears the button and what sticks out above it; without room there it goes below or beside. */
  side?: "below" | "below-end" | "right" | "above";
  /** Keeps the menu inside this area when it fits, so a web page beside it stays visible. */
  bounds?: Element | null;
  /** Leaves the focus where it is, so a field or terminal behind it keeps its selection. */
  keepFocus?: boolean;
  /** Stays open when the window loses focus (e.g. while renaming in another app). */
  keepOnBlur?: boolean;
  /** Shown above the items. */
  children?: ReactNode;
  hint?: string;
  onClose: () => void;
}

const MARGIN = 6;
const TILE_COLUMNS = 4;
const FOCUSABLE = 'button:not(:disabled), input, [tabindex="0"]';

function place(at: number, size: number, low: number, high: number, limit: number): number {
  // An area too small for the menu cannot hold it, so the window is the limit.
  const [min, max] = high - low >= size + 2 * MARGIN ? [low, high] : [0, limit];
  return Math.max(min + MARGIN, Math.min(at, max - size - MARGIN));
}

const isItem = (entry: MenuEntry): entry is MenuItem => entry !== "line" && "label" in entry;

export function Menu({
  label,
  items,
  anchor,
  side = "below",
  bounds,
  keepFocus = false,
  keepOnBlur = false,
  children,
  hint,
  onClose,
}: MenuProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ x: number; y: number; origin?: string }>({ x: 0, y: 0 });
  useLeaveCopy(ref);
  const [active, setActive] = useState(-1);
  const opener = useRef<HTMLElement | null>(null);
  const latest = useRef({ items, active, onClose });
  latest.current = { items, active, onClose };

  const isElement = anchor instanceof HTMLElement;
  const atX = isElement ? null : anchor.x;
  const atY = isElement ? null : anchor.y;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const position = () => {
      // The menu is still growing, so its drawn box is smaller than its place.
      const box = el.getBoundingClientRect();
      const width = el.offsetWidth || box.width;
      const height = el.offsetHeight || box.height;
      const area = bounds?.getBoundingClientRect() ?? new DOMRect(0, 0, 0, 0);
      let x = atX ?? 0;
      let y = atY ?? 0;
      // Where it grows from: the pointer, or the middle of its button.
      let from = { x, y };
      if (anchor instanceof HTMLElement) {
        const a = anchor.getBoundingClientRect();
        x = side === "right" ? a.right + MARGIN : side === "below-end" ? a.right - width : a.left;
        y = side === "right" ? a.top : a.bottom + MARGIN;
        from = { x: a.left + a.width / 2, y: a.top + a.height / 2 };
        if (side === "above") {
          const top = Math.min(a.top, ...Array.from(anchor.children, (c) => c.getBoundingClientRect().top));
          if (top - MARGIN - height >= MARGIN) {
            y = top - MARGIN - height;
            from.y = top;
          } else if (y + height + MARGIN > window.innerHeight) {
            x = a.right + MARGIN;
            y = a.top;
          }
        }
      }
      x = place(x, width, area.left, area.right, window.innerWidth);
      y = place(y, height, area.top, area.bottom, window.innerHeight);
      const inside = (at: number, size: number) => Math.max(0, Math.min(at, size));
      setPos({ x, y, origin: `${inside(from.x - x, width)}px ${inside(from.y - y, height)}px` });
    };
    position();
    if (side !== "above" || !(anchor instanceof HTMLElement) || typeof MutationObserver === "undefined") return;
    // Stay clear of elements that appear above the anchor while the menu is open (e.g. cat words).
    const observer = new MutationObserver(position);
    observer.observe(anchor, { childList: true });
    return () => observer.disconnect();
    // A menu whose items change keeps its place; only another anchor moves it.
  }, [anchor, atX, atY, side, bounds]);

  const shut = () => {
    const back = opener.current;
    latest.current.onClose();
    if (!keepFocus && back?.isConnected) back.focus({ preventScroll: true });
  };
  const shutRef = useRef(shut);
  shutRef.current = shut;

  useEffect(() => {
    if (!keepFocus) {
      opener.current = anchor instanceof HTMLElement ? anchor : (document.activeElement as HTMLElement);
      const menu = ref.current;
      if (menu && !menu.contains(document.activeElement)) {
        (menu.querySelector<HTMLElement>("[data-autofocus]") ??
          menu.querySelector<HTMLElement>(FOCUSABLE) ??
          menu
        ).focus({ preventScroll: true });
      }
    }
    const close = () => latest.current.onClose();
    const onMouseDown = (ev: MouseEvent) => {
      const target = ev.target as Node;
      if (ref.current?.contains(target)) return;
      // Its own button closes it by itself.
      if (anchor instanceof HTMLElement && anchor.contains(target)) return;
      close();
    };
    const onWheel = (ev: WheelEvent) => {
      if (!ref.current?.contains(ev.target as Node)) close();
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (["Control", "Shift", "Alt", "Meta"].includes(ev.key)) return;
      const inField = ev.target instanceof HTMLInputElement && ref.current?.contains(ev.target);
      const { items, active } = latest.current;
      const entries = items.filter(isItem);
      const enabled = entries.flatMap((item, i) => (item.disabled ? [] : [i]));
      const go = (to: number) => {
        const next = enabled[(to + enabled.length) % enabled.length] ?? -1;
        setActive(next);
        if (!keepFocus) {
          ref.current?.querySelector<HTMLElement>(`[data-index="${next}"]`)?.focus();
        }
      };
      const from = enabled.indexOf(
        keepFocus ? active : Number(document.activeElement?.getAttribute("data-index") ?? -1)
      );
      /** Up and down move by a row while on a tile. */
      const step = (direction: 1 | -1) => {
        const at = enabled[from] ?? -1;
        if (!entries[at]?.tile) return go(from < 0 && direction < 0 ? -1 : from + direction);
        for (let i = at + TILE_COLUMNS * direction; entries[i]?.tile; i += TILE_COLUMNS * direction) {
          if (!entries[i].disabled) return go(enabled.indexOf(i));
        }
        go(direction > 0 ? enabled.findIndex((i) => !entries[i].tile) : -1);
      };
      const stop = () => {
        ev.preventDefault();
        ev.stopImmediatePropagation();
      };
      if (ev.key === "Escape" || ev.key === "Tab") {
        stop();
        shutRef.current();
      } else if (entries.length > 0 && ev.key === "ArrowDown") {
        stop();
        step(1);
      } else if (entries.length > 0 && ev.key === "ArrowUp") {
        stop();
        step(-1);
      } else if (
        entries[enabled[from] ?? -1]?.tile &&
        (ev.key === "ArrowLeft" || ev.key === "ArrowRight")
      ) {
        stop();
        go(from + (ev.key === "ArrowRight" ? 1 : -1));
      } else if (entries.length > 0 && !inField && ev.key === "Home") {
        stop();
        go(0);
      } else if (entries.length > 0 && !inField && ev.key === "End") {
        stop();
        go(-1);
      } else if (keepFocus) {
        stop();
        close();
        if (ev.key === "Enter" || ev.key === " ") entries[active]?.onSelect();
      } else if (!inField && ev.key !== "Enter" && ev.key !== " ") {
        // Letters and shortcuts must not reach the Pane behind.
        stop();
      }
    };
    window.addEventListener("mousedown", onMouseDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    if (!keepOnBlur) window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    window.addEventListener("wheel", onWheel, { capture: true, passive: true });
    return () => {
      window.removeEventListener("mousedown", onMouseDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      if (!keepOnBlur) window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
      window.removeEventListener("wheel", onWheel, true);
    };
    // The menu belongs to one anchor for its whole life.
  }, []);

  let index = -1;
  const draw = (entry: MenuEntry, key: number) => {
    if (entry === "line") return <div key={key} role="separator" className="ui-menu-line" />;
    if (!isItem(entry)) {
      return (
        <div key={key} role="presentation" className="ui-menu-heading">
          {entry.heading}
        </div>
      );
    }
    index += 1;
    const i = index;
    const icon = entry.checked ? "✓" : entry.icon;
    return (
      <button
        key={key}
        type="button"
        role={entry.checked === undefined ? "menuitem" : "menuitemcheckbox"}
        aria-checked={entry.checked}
        aria-current={entry.current || undefined}
        aria-label={entry.tile ? entry.label : undefined}
        title={entry.tile ? entry.note : undefined}
        disabled={entry.disabled}
        tabIndex={-1}
        data-index={i}
        data-active={i === active || undefined}
        data-danger={entry.danger || undefined}
        onFocus={() => setActive(i)}
        onMouseEnter={() => setActive(i)}
        onMouseLeave={() => setActive(-1)}
        onClick={() => {
          shutRef.current();
          entry.onSelect();
        }}
        className={entry.tile ? "ui-menu-tile" : "ui-menu-item"}
      >
        {icon && (
          <span aria-hidden="true" className="ui-menu-icon">
            {icon}
          </span>
        )}
        <span className="truncate">{entry.label}</span>
        {entry.note && !entry.tile && <span className="ui-menu-note">{entry.note}</span>}
        {entry.shortcut && <kbd className="ui-kbd ml-auto">{entry.shortcut}</kbd>}
      </button>
    );
  };
  const tiles = items.filter((entry) => isItem(entry) && entry.tile).length;

  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      tabIndex={-1}
      data-context-menu="true"
      onMouseDown={(ev) => {
        if (keepFocus) ev.preventDefault();
        ev.stopPropagation();
      }}
      onClick={(ev) => ev.stopPropagation()}
      onContextMenu={(ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      }}
      className="ui-menu menu-enter"
      style={{ left: pos.x, top: pos.y, transformOrigin: pos.origin }}
    >
      {children}
      {tiles > 0 && <div className="ui-menu-tiles">{items.slice(0, tiles).map(draw)}</div>}
      {items.slice(tiles).map((entry, i) => draw(entry, tiles + i))}
      {hint && <div className="ui-menu-hint">{hint}</div>}
    </div>,
    document.body
  );
}
