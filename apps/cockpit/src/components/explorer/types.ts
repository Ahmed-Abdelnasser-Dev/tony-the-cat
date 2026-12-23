import type { HTMLAttributes, ReactNode, Ref } from "react";
import type { DirEntryItem } from "../../types";

/** What the explorer asks of the way its items are drawn. */
export interface ItemsViewHandle {
  /** Scrolls the item into view and gives it the keyboard. */
  focus(index: number): void;
  reveal(index: number): void;
  /** How far Page Up and Page Down go. */
  pageSize(): number;
  /** How many items stand side by side. */
  columns(): number;
}

export interface ItemsViewProps {
  ref?: Ref<ItemsViewHandle>;
  items: DirEntryItem[];
  /** Drawn also out of view: the Tab stop and the item being renamed. */
  pinned: number[];
  /** What makes a drawn item selectable, focusable and openable. */
  itemProps: (item: DirEntryItem, index: number) => HTMLAttributes<HTMLDivElement>;
  /** The item being renamed, and the field that takes its place. */
  editing: { path: string; field: ReactNode } | null;
}
