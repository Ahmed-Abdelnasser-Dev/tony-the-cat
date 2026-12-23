import type { SortKey } from "../../lib/explorerSettings";
import { typeLabel } from "../../lib/fileKind";
import type { DirEntryItem } from "../../types";

const collator = new Intl.Collator(undefined, { sensitivity: "base" });

/** Folders first, in either direction. */
export function sortEntries(entries: DirEntryItem[], sort: SortKey, descending: boolean): DirEntryItem[] {
  const value = (item: DirEntryItem) => {
    if (sort === "modified") return item.modified_ms ?? 0;
    // A folder's own size says nothing about what is in it.
    return item.is_dir ? 0 : item.size_bytes;
  };
  const byName = (a: DirEntryItem, b: DirEntryItem) => collator.compare(a.name, b.name);
  const compare =
    sort === "name"
      ? byName
      : sort === "type"
        ? (a: DirEntryItem, b: DirEntryItem) =>
            collator.compare(typeLabel(a.name, a.is_dir), typeLabel(b.name, b.is_dir))
        : (a: DirEntryItem, b: DirEntryItem) => value(a) - value(b);
  const sign = descending ? -1 : 1;
  return [...entries].sort((a, b) => {
    if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;
    return sign * compare(a, b) || byName(a, b);
  });
}

export function formatModified(ms: number | null): string {
  if (ms === null) return "";
  const date = new Date(ms);
  if (date.getFullYear() === new Date().getFullYear()) {
    return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }
  return date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

export function validateEntryName(name: string, existing: DirEntryItem[], ignorePath?: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "Enter a name.";
  if (trimmed === "." || trimmed === "..") return "Invalid name.";
  if (trimmed.includes("/") || trimmed.includes("\\")) return "Name cannot contain slashes.";
  const collision = existing.find((entry) => entry.name === trimmed && entry.path !== ignorePath);
  if (collision) return `"${trimmed}" already exists.`;
  return null;
}

/** The names the backend lists as hidden (`is_hidden_entry`). */
export function hiddenByName(name: string): boolean {
  return name.startsWith(".") || name === "target" || name === "node_modules";
}

/** Whether two listings show the same, so a new one need not be drawn. */
export function sameEntries(a: DirEntryItem[], b: DirEntryItem[]): boolean {
  return (
    a.length === b.length &&
    a.every((item, i) => {
      const other = b[i];
      return (
        item.path === other.path &&
        item.is_dir === other.is_dir &&
        item.is_hidden === other.is_hidden &&
        item.size_bytes === other.size_bytes &&
        item.modified_ms === other.modified_ms
      );
    })
  );
}
