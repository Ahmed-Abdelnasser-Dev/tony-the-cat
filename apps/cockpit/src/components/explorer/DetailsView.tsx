import { ArrowDown, ArrowUp } from "lucide-react";
import { setSortDescending, setSortKey, type SortKey } from "../../lib/explorerSettings";
import { typeLabel } from "../../lib/fileKind";
import { formatSize } from "../../lib/formatSize";
import { formatModified } from "./entries";
import { FileIcon } from "./FileIcon";
import type { ItemsViewProps } from "./types";
import { useDrawnRows } from "./useDrawnRows";

/** The height of the column headers in panes.css. */
const HEADER_HEIGHT = 28;

const COLUMNS: { key: SortKey; label: string }[] = [
  { key: "name", label: "Name" },
  { key: "size", label: "Size" },
  { key: "modified", label: "Modified" },
  { key: "type", label: "Type" },
];

export function DetailsView({
  ref,
  items,
  pinned,
  itemProps,
  editing,
  sort,
  descending,
}: ItemsViewProps & { sort: SortKey; descending: boolean }) {
  const { scrollRef, height, rows } = useDrawnRows(ref, items.length, pinned, { headerHeight: HEADER_HEIGHT });
  const Arrow = descending ? ArrowDown : ArrowUp;
  return (
    <div
      ref={scrollRef}
      className="pane-list explorer-items"
      role="grid"
      aria-label="Files"
      aria-multiselectable="true"
      aria-rowcount={items.length + 1}
      data-virtual-scroll
    >
      <div role="row" aria-rowindex={1} className="explorer-head">
        {COLUMNS.map(({ key, label }) => (
          <span
            key={key}
            role="columnheader"
            aria-sort={key !== sort ? "none" : descending ? "descending" : "ascending"}
            className={`explorer-col-${key}`}
          >
            {/* Out of the Tab order: the grid is one stop, and the sort menu does the same. */}
            <button
              type="button"
              tabIndex={-1}
              className="explorer-head-btn"
              onClick={() => (key === sort ? setSortDescending(!descending) : setSortKey(key))}
            >
              {label}
              {key === sort && <Arrow size={12} aria-hidden="true" />}
            </button>
          </span>
        ))}
      </div>
      <div role="rowgroup" className="explorer-sizer" style={{ height }}>
        {rows.map(({ index, top }) => {
          const item = items[index];
          if (!item) return null;
          if (editing?.path === item.path) {
            return (
              <div key={item.path} role="row" aria-rowindex={index + 2} data-index={index} className="explorer-inline-row explorer-edit" style={{ top }}>
                <FileIcon item={item} />
                <span role="gridcell" className="explorer-edit-cell">
                  {editing.field}
                </span>
              </div>
            );
          }
          return (
            <div key={item.path} role="row" aria-rowindex={index + 2} {...itemProps(item, index)} style={{ top }}>
              <span role="gridcell" className="explorer-col-name">
                <FileIcon item={item} />
                <span className="explorer-name truncate">{item.name}</span>
              </span>
              <span role="gridcell" className="explorer-col-size pane-faint">
                {item.is_dir ? "" : formatSize(item.size_bytes)}
              </span>
              <span role="gridcell" className="explorer-col-modified pane-faint">
                {formatModified(item.modified_ms)}
              </span>
              <span role="gridcell" className="explorer-col-type pane-faint">
                {typeLabel(item.name, item.is_dir)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
