import { useMemo } from "react";
import { Trash2, X } from "lucide-react";
import type { BrowserHistoryEntry } from "../types";
import { PageIcon } from "./browser/PageIcon";
import { IconButton } from "./ui";

export interface BrowserHistoryMenuProps {
  entries: BrowserHistoryEntry[];
  query: string;
  open: boolean;
  selectedIndex: number;
  onSelect: (entry: BrowserHistoryEntry) => void;
  onDeleteEntry: (entryId: string) => void;
  onClearAll: () => void;
  onClose: () => void;
}

export function filterHistoryEntries(
  entries: BrowserHistoryEntry[],
  query: string
): BrowserHistoryEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return entries;
  return entries.filter(
    (entry) =>
      entry.query_or_url.toLowerCase().includes(q) ||
      entry.resolved_url.toLowerCase().includes(q) ||
      entry.title.toLowerCase().includes(q)
  );
}

/**
 * Workspace-scoped browser history suggestion menu.
 * Uses `role="menu"`, so it is not drawn under the native webviews: see `lib/pageLayer.ts`.
 */
export function BrowserHistoryMenu({
  entries,
  query,
  open,
  selectedIndex,
  onSelect,
  onDeleteEntry,
  onClearAll,
  onClose,
}: BrowserHistoryMenuProps) {
  const filtered = useMemo(() => filterHistoryEntries(entries, query), [entries, query]);

  if (!open) return null;

  return (
    <div
      role="menu"
      aria-label="Browser history of this project"
      onMouseDown={(e) => {
        // Keep focus in the address bar while interacting with menu buttons.
        e.preventDefault();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          onClose();
        }
      }}
      className="ui-menu menu-enter browser-history"
    >
      <div className="ui-menu-heading">{query.trim() ? "Matches in this project" : "Recent in this project"}</div>
      {filtered.length === 0 ? (
        <p className="ui-menu-hint">{entries.length === 0 ? "No history yet" : "Nothing matches"}</p>
      ) : (
        filtered.map((entry, idx) => {
          const search = entry.kind === "search";
          const title = entry.title || (search ? entry.query_or_url : entry.resolved_url);
          const address = entry.resolved_url.replace(/^https?:\/\//, "");
          return (
            <div
              key={entry.id}
              data-highlighted={idx === selectedIndex ? "true" : undefined}
              className="browser-history-row"
            >
              <button type="button" role="menuitem" onClick={() => onSelect(entry)}>
                <PageIcon url={entry.favicon_url} search={search} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{title}</span>
                  <span className="block truncate text-[12px] text-[var(--color-faint)]">
                    {search && entry.query_or_url !== title ? entry.query_or_url : address}
                  </span>
                </span>
              </button>
              <IconButton
                small
                label={`Delete history entry ${title}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onDeleteEntry(entry.id);
                }}
              >
                <X size={14} aria-hidden="true" />
              </IconButton>
            </div>
          );
        })
      )}
      {entries.length > 0 && (
        <>
          <div role="separator" className="ui-menu-line" />
          <button type="button" className="ui-menu-item" onClick={onClearAll}>
            <span aria-hidden="true" className="ui-menu-icon">
              <Trash2 size={16} />
            </span>
            Clear history
          </button>
        </>
      )}
    </div>
  );
}
