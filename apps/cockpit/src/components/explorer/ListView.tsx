import type { SortKey } from "../../lib/explorerSettings";
import { formatSize } from "../../lib/formatSize";
import { formatModified } from "./entries";
import { FileIcon } from "./FileIcon";
import type { ItemsViewProps } from "./types";
import { useDrawnRows } from "./useDrawnRows";

export function ListView({ ref, items, pinned, itemProps, editing, sort }: ItemsViewProps & { sort: SortKey }) {
  const { scrollRef, height, rows } = useDrawnRows(ref, items.length, pinned);
  return (
    <div
      ref={scrollRef}
      className="pane-list explorer-items"
      role="listbox"
      aria-label="Files"
      aria-multiselectable="true"
      data-virtual-scroll
    >
      <div role="presentation" className="explorer-sizer" style={{ height }}>
        {rows.map(({ index, top }) => {
          const item = items[index];
          if (!item) return null;
          if (editing?.path === item.path) {
            return (
              <div key={item.path} role="presentation" data-index={index} className="explorer-inline-row explorer-edit" style={{ top }}>
                <FileIcon item={item} />
                {editing.field}
              </div>
            );
          }
          return (
            <div key={item.path} role="option" {...itemProps(item, index)} style={{ top }}>
              <FileIcon item={item} />
              <span className="explorer-name min-w-0 flex-1 truncate">{item.name}</span>
              {sort === "modified" && item.modified_ms !== null && (
                <span className="pane-faint">{formatModified(item.modified_ms)}</span>
              )}
              {!item.is_dir && <span className="pane-faint">{formatSize(item.size_bytes)}</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
