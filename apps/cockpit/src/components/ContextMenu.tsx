import type { ReactNode } from "react";
import { Menu, type MenuEntry } from "./ui";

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

/**
 * A right-click menu. It never takes the keyboard focus, so the text field or terminal behind it
 * keeps its selection.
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
  bounds?: Element | null;
  items: MenuItem[];
  hint?: string;
  onClose: () => void;
}) {
  const entries = items.flatMap<MenuEntry>(({ separated, ...item }, i) =>
    separated && i > 0 ? ["line", item] : [item]
  );
  return (
    <Menu label={label} anchor={at} bounds={bounds} items={entries} hint={hint} keepFocus onClose={onClose} />
  );
}
