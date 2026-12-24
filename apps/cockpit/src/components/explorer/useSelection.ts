import { useCallback, useMemo, useState } from "react";
import type { DirEntryItem } from "../../types";

/**
 * What is chosen in a list of files, by path, so it holds over a new sort or listing and for
 * items that are not drawn. The cursor is the item with the keyboard and the Tab stop.
 */
export function useSelection(items: DirEntryItem[]) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);

  const selectedItems = useMemo(() => items.filter((item) => selected.has(item.path)), [items, selected]);
  const cursorIndex = useMemo(() => {
    const at = items.findIndex((item) => item.path === cursor);
    if (at >= 0) return at;
    return Math.max(0, items.findIndex((item) => selected.has(item.path)));
  }, [items, cursor, selected]);

  /** Chooses these, the first being where the keyboard and a range start. */
  const only = useCallback((...paths: string[]) => {
    setSelected(new Set(paths));
    setAnchor(paths[0] ?? null);
    setCursor(paths[0] ?? null);
  }, []);

  const clear = useCallback(() => only(), [only]);

  const toggle = (path: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(path)) next.add(path);
      return next;
    });
    setAnchor(path);
    setCursor(path);
  };

  const extendTo = (path: string) => {
    const from = items.findIndex((item) => item.path === anchor);
    const to = items.findIndex((item) => item.path === path);
    if (from < 0 || to < 0) return only(path);
    setSelected(new Set(items.slice(Math.min(from, to), Math.max(from, to) + 1).map((item) => item.path)));
    setCursor(path);
  };

  const all = () => {
    setSelected(new Set(items.map((item) => item.path)));
    setAnchor((prev) => prev ?? items[0]?.path ?? null);
  };

  /** Lets go of what is not there anymore. */
  const drop = useCallback((gone: Set<string>) => {
    setSelected((prev) => new Set([...prev].filter((path) => !gone.has(path))));
    setAnchor((prev) => (prev && gone.has(prev) ? null : prev));
    setCursor((prev) => (prev && gone.has(prev) ? null : prev));
  }, []);

  return { selected, selectedItems, anchor, cursorIndex, setCursor, only, clear, toggle, extendTo, all, drop };
}
