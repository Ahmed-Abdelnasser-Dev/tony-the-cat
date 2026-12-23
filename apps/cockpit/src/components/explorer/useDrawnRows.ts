import { useImperativeHandle, useLayoutEffect, useRef, type Ref } from "react";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import type { ItemsViewHandle } from "./types";

/** The height of a row in panes.css. */
export const ROW_HEIGHT = 32;

/**
 * Draws only the rows of a list that are in view, plus the pinned ones: those keep their
 * element, so the keyboard and a rename stay on them while the user scrolls away.
 */
export function useDrawnRows(
  ref: Ref<ItemsViewHandle> | undefined,
  count: number,
  pinned: number[],
  headerHeight = 0
) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const virtual = useVirtualizer({
    count,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
    paddingStart: 2,
    paddingEnd: 10,
    scrollMargin: headerHeight,
    scrollPaddingStart: headerHeight,
    rangeExtractor: (range) =>
      [...new Set([...defaultRangeExtractor(range), ...pinned.filter((i) => i >= 0 && i < range.count)])].sort(
        (a, b) => a - b
      ),
  });

  /** A row to bring into view, and maybe give the keyboard, once it is drawn. */
  const wantedRef = useRef<{ index: number; focus: boolean } | null>(null);
  const settleWanted = () => {
    const wanted = wantedRef.current;
    if (!wanted) return;
    const row = scrollRef.current?.querySelector<HTMLElement>(`[data-index="${wanted.index}"]`);
    if (!row) return;
    wantedRef.current = null;
    virtual.scrollToIndex(wanted.index);
    if (wanted.focus) row.focus({ preventScroll: true });
  };
  useLayoutEffect(settleWanted);

  const want = (index: number, focus: boolean) => {
    wantedRef.current = { index, focus };
    virtual.scrollToIndex(index);
    settleWanted();
  };

  useImperativeHandle(ref, () => ({
    focus: (index) => want(index, true),
    reveal: (index) => want(index, false),
    pageSize: () => {
      const height = (scrollRef.current?.clientHeight ?? 0) - headerHeight;
      return Math.max(1, Math.floor(height / ROW_HEIGHT) - 1);
    },
  }));

  return {
    scrollRef,
    height: virtual.getTotalSize(),
    rows: virtual.getVirtualItems().map(({ index, start }) => ({ index, top: start - headerHeight })),
  };
}
