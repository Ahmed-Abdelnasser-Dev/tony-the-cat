import { useImperativeHandle, useLayoutEffect, useRef, type Ref } from "react";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import type { ItemsViewHandle } from "./types";

/** The height of a row in panes.css. */
export const ROW_HEIGHT = 32;

/**
 * Draws only the items of a list or grid whose rows are in view or near it, plus the pinned
 * ones: those keep their element, so the keyboard and a rename stay on them while the user
 * scrolls away. A grid passes 0 columns until it knows its width: nothing is drawn or scrolled
 * before that.
 */
export function useDrawnRows(
  ref: Ref<ItemsViewHandle> | undefined,
  count: number,
  pinned: number[],
  { headerHeight = 0, rowHeight = ROW_HEIGHT, columns = 1, overscan = 8 } = {}
) {
  const across = columns || 1;
  const rowOf = (index: number) => Math.floor(index / across);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const virtual = useVirtualizer({
    count: columns ? Math.ceil(count / columns) : 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan,
    paddingStart: 2,
    paddingEnd: 10,
    scrollMargin: headerHeight,
    scrollPaddingStart: headerHeight,
    rangeExtractor: (range) =>
      [...new Set([...defaultRangeExtractor(range), ...pinned.filter((i) => i >= 0 && i < count).map(rowOf)])].sort(
        (a, b) => a - b
      ),
  });

  /** A row to bring into view, and maybe give the keyboard, once it is drawn. */
  const wantedRef = useRef<{ index: number; focus: boolean } | null>(null);
  const settleWanted = () => {
    const wanted = wantedRef.current;
    if (!wanted || !columns) return;
    const row = scrollRef.current?.querySelector<HTMLElement>(`[data-index="${wanted.index}"]`);
    if (!row) return;
    wantedRef.current = null;
    virtual.scrollToIndex(rowOf(wanted.index));
    if (wanted.focus) row.focus({ preventScroll: true });
  };
  useLayoutEffect(settleWanted);

  const want = (index: number, focus: boolean) => {
    wantedRef.current = { index, focus };
    if (columns) virtual.scrollToIndex(rowOf(index));
    settleWanted();
  };

  /** What a change of columns must leave in view. */
  const heldRef = useRef<{ index: number; align: "auto" | "start" } | null>(null);
  /** Call before the columns change: it holds on to the cursor if in view, else the first item. */
  const holdPlace = (cursor: number) => {
    const element = scrollRef.current;
    if (!element || !columns) return;
    const top = element.scrollTop;
    const cursorTop = rowOf(cursor) * rowHeight;
    heldRef.current =
      cursorTop + rowHeight > top && cursorTop < top + element.clientHeight
        ? { index: cursor, align: "auto" }
        : { index: Math.floor(top / rowHeight) * columns, align: "start" };
  };
  useLayoutEffect(() => {
    const held = heldRef.current;
    if (!held) return;
    heldRef.current = null;
    virtual.scrollToIndex(rowOf(held.index), { align: held.align });
  }, [columns]);

  useImperativeHandle(ref, () => ({
    focus: (index) => want(index, true),
    reveal: (index) => want(index, false),
    pageSize: () => {
      const height = (scrollRef.current?.clientHeight ?? 0) - headerHeight;
      return Math.max(1, Math.floor(height / rowHeight) - 1) * across;
    },
    columns: () => across,
  }));

  const drawn = virtual.getVirtualItems();
  /** The rows really in view, without the ones drawn ahead. */
  const range = virtual.range;

  return {
    holdPlace,
    scrollRef,
    height: virtual.getTotalSize(),
    /** One for each drawn item. */
    rows: drawn.flatMap(({ index: row, start }) =>
      Array.from({ length: Math.min(across, count - row * across) }, (_, column) => ({
        index: row * across + column,
        column,
        top: start - headerHeight,
        inView: range !== null && row >= range.startIndex && row <= range.endIndex,
      }))
    ),
  };
}
