import { useMemo, useRef, useState, type PointerEvent } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown, ArrowUp } from "lucide-react";
import { ScrollArea } from "./ScrollArea";

export const MAX_COLUMNS = 200;
/** The height of a row in panes.css. */
const ROW_HEIGHT = 28;
/** Column widths in characters, taken from the header and the first rows. */
const MIN_CHARS = 6;
const MAX_CHARS = 40;
const WIDTH_SAMPLE_ROWS = 200;
/** Cell padding and the sort arrow. */
const CELL_EXTRA_PX = 36;

interface Sort {
  column: number;
  descending: boolean;
}

/** What the viewer bar says about the size of a table and how much of it is shown. */
export function tableSize(shownRows: number, totalRows: number, totalColumns: number): string {
  const rows =
    shownRows < totalRows
      ? `Showing first ${shownRows.toLocaleString()} of ${totalRows.toLocaleString()} rows`
      : `${totalRows.toLocaleString()} ${totalRows === 1 ? "row" : "rows"}`;
  return totalColumns > MAX_COLUMNS
    ? `${rows}, showing first ${MAX_COLUMNS} of ${totalColumns.toLocaleString()} columns`
    : rows;
}

/** The order of the rows: numbers, then text, and empty cells last in both directions. */
function sortedOrder(rows: string[][], { column, descending }: Sort): number[] {
  const text = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  const direction = descending ? -1 : 1;
  const keys = rows.map((row) => {
    const value = row[column] ?? "";
    const trimmed = value.trim();
    return { value, empty: trimmed === "", number: trimmed === "" ? NaN : Number(trimmed) };
  });
  return rows
    .map((_, i) => i)
    .sort((a, b) => {
      const x = keys[a];
      const y = keys[b];
      if (x.empty || y.empty) return Number(x.empty) - Number(y.empty);
      const xText = Number.isNaN(x.number);
      const yText = Number.isNaN(y.number);
      if (xText !== yText) return direction * (Number(xText) - Number(yText));
      return direction * (xText ? text.compare(x.value, y.value) : x.number - y.number);
    });
}

/** The whole text of a cut off cell, as its tooltip. */
function tipIfCut(e: PointerEvent) {
  const cell = (e.target as Element).closest<HTMLElement>("td, .viewer-th-text");
  if (!cell) return;
  if (cell.scrollWidth > cell.clientWidth) cell.title = cell.textContent ?? "";
  else cell.removeAttribute("title");
}

/** A table that draws only the rows in view. `columns` counts every column of the data. */
export function DataTable({
  header,
  rows,
  columns,
}: {
  header: string[];
  rows: string[][];
  columns: number;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const [sort, setSort] = useState<Sort | null>(null);
  const count = Math.min(columns, MAX_COLUMNS);
  const order = useMemo(() => (sort ? sortedOrder(rows, sort) : null), [rows, sort]);

  const widths = useMemo(() => {
    const sample = [header, ...rows.slice(0, WIDTH_SAMPLE_ROWS)];
    return Array.from({ length: count }, (_, column) => {
      let chars = MIN_CHARS;
      for (const row of sample) chars = Math.max(chars, row[column]?.length ?? 0);
      return Math.min(chars, MAX_CHARS);
    });
  }, [header, rows, count]);
  const numberChars = String(rows.length).length;
  const chars = widths.reduce((sum, w) => sum + w, numberChars);

  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroll.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 10,
  });
  const items = virtual.getVirtualItems();
  const above = items[0]?.start ?? 0;
  const below = virtual.getTotalSize() - (items[items.length - 1]?.end ?? 0);
  // One more column takes the room that a narrow table leaves over.
  const span = count + 2;
  const gap = (height: number) =>
    height > 0 && (
      <tr className="viewer-table-gap" aria-hidden="true">
        <td colSpan={span} style={{ height }} />
      </tr>
    );

  return (
    <ScrollArea ref={scroll} className="viewer-table-wrap">
      <table
        className="viewer-table"
        aria-rowcount={rows.length + 1}
        onPointerOver={tipIfCut}
        style={{ width: `calc(${chars}ch + ${(count + 1) * CELL_EXTRA_PX}px)` }}
      >
        <colgroup>
          <col style={{ width: `calc(${numberChars}ch + ${CELL_EXTRA_PX}px)` }} />
          {widths.map((w, i) => (
            <col key={i} style={{ width: `calc(${w}ch + ${CELL_EXTRA_PX}px)` }} />
          ))}
          <col />
        </colgroup>
        <thead>
          <tr aria-rowindex={1}>
            <th aria-label="Row" />
            {widths.map((_, i) => {
              const name = header[i] || `Col ${i + 1}`;
              const sorted = sort?.column === i ? sort : null;
              const Arrow = sorted?.descending ? ArrowDown : ArrowUp;
              return (
                <th key={i} aria-sort={sorted ? (sorted.descending ? "descending" : "ascending") : undefined}>
                  <button
                    type="button"
                    className="viewer-th-btn"
                    onClick={() => setSort({ column: i, descending: sorted ? !sorted.descending : false })}
                  >
                    <span className="viewer-th-text">{name}</span>
                    {sorted && <Arrow size={12} aria-hidden="true" />}
                  </button>
                </th>
              );
            })}
            <th aria-hidden="true" />
          </tr>
        </thead>
        <tbody>
          {gap(above)}
          {items.map((item) => {
            const at = order ? order[item.index] : item.index;
            return (
              <tr key={at} aria-rowindex={item.index + 2}>
                <th scope="row">{at + 1}</th>
                {widths.map((_, column) => (
                  <td key={column}>{rows[at][column] ?? ""}</td>
                ))}
                <td aria-hidden="true" />
              </tr>
            );
          })}
          {gap(below)}
        </tbody>
      </table>
    </ScrollArea>
  );
}
