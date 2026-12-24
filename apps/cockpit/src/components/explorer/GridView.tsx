import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { useThumbnail } from "../../lib/thumbnails";
import type { DirEntryItem } from "../../types";
import { FileIcon } from "./FileIcon";
import type { ItemsViewProps } from "./types";
import { useDrawnRows } from "./useDrawnRows";

/** The narrowest a tile gets, and the space beside the grid. As in panes.css. */
const TILE_WIDTH = 112;
const SIDES = 20;
const ROW_HEIGHT = 148;

function Art({ owner, item, inView }: { owner: object; item: DirEntryItem; inView: boolean }) {
  const url = useThumbnail(owner, item, inView);
  /** A picture the page cannot draw. */
  const [broken, setBroken] = useState<string | null>(null);
  return (
    <span className="explorer-tile-art">
      {url && url !== broken ? (
        <img src={url} alt="" draggable={false} onError={() => setBroken(url)} />
      ) : (
        <FileIcon item={item} size={48} />
      )}
    </span>
  );
}

export function GridView({
  ref,
  items,
  pinned,
  itemProps,
  editing,
  thumbnails,
}: ItemsViewProps & { thumbnails: object }) {
  /** 0 until the width is known. */
  const [columns, setColumns] = useState(0);
  const { scrollRef, height, rows, holdPlace } = useDrawnRows(ref, items.length, pinned, {
    rowHeight: ROW_HEIGHT,
    columns,
    overscan: 2,
  });

  // The first of `pinned` is the cursor. The observer below outlives this render.
  const holdRef = useRef(() => {});
  holdRef.current = () => holdPlace(pinned[0]);

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    let shown = 0;
    const measure = () => {
      // A hidden Pane has no width: what it had still holds.
      if (!element.clientWidth) return;
      const next = Math.max(1, Math.floor((element.clientWidth - SIDES) / TILE_WIDTH));
      if (next === shown) return;
      holdRef.current();
      shown = next;
      setColumns(next);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [scrollRef]);

  return (
    <div
      ref={scrollRef}
      className="pane-list explorer-items explorer-grid"
      role="listbox"
      aria-label="Files"
      aria-multiselectable="true"
      data-virtual-scroll
    >
      <div role="presentation" className="explorer-sizer" style={{ height }}>
        {rows.map(({ index, column, top, inView }) => {
          const item = items[index];
          if (!item) return null;
          const place = { top, "--column": column, "--columns": columns } as CSSProperties;
          const art = <Art owner={thumbnails} item={item} inView={inView} />;
          if (editing?.path === item.path) {
            return (
              <div key={item.path} role="presentation" data-index={index} className="explorer-inline-row explorer-edit explorer-tile" style={place}>
                {art}
                {editing.field}
              </div>
            );
          }
          const props = itemProps(item, index);
          return (
            <div key={item.path} role="option" {...props} className={`${props.className} explorer-tile`} style={place}>
              {art}
              <span className="explorer-name">{item.name}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
