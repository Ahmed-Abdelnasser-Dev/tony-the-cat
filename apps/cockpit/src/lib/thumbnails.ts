/**
 * The object URLs of the File Explorer's thumbnails. One store for the whole page: it asks for
 * a few at a time, only for tiles in view, and keeps a capped number.
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { api, type DirEntryItem } from "../types";

const AT_ONCE = 4;
const MOST_KEPT = 200;
/** The limit `thumbnails.rs` refuses above. */
const MOST_BYTES = 40 * 1024 * 1024;
const PICTURES = /\.(png|jpe?g|gif|webp|bmp)$/i;

interface Entry {
  path: string;
  modifiedMs: number | null;
  state: "waiting" | "asked" | "done";
  /** Null while there is none, and for good after a failure. */
  url: string | null;
  /** The tiles in view that show it. */
  tiles: Set<() => void>;
  /** The explorers that have shown it. */
  owners: Set<object>;
}

/** The one shown longest ago first. */
const entries = new Map<string, Entry>();
let asked = 0;

const keyOf = (item: DirEntryItem) => `${item.modified_ms}:${item.path}`;

export function hasThumbnail(item: DirEntryItem): boolean {
  return !item.is_dir && item.size_bytes <= MOST_BYTES && PICTURES.test(item.name);
}

export function thumbnailUrl(item: DirEntryItem): string | null {
  return entries.get(keyOf(item))?.url ?? null;
}

function forget(key: string, entry: Entry) {
  if (entry.url) URL.revokeObjectURL(entry.url);
  entries.delete(key);
}

/** How many are kept, and how many of those are on screen. */
function kept() {
  let all = 0;
  let inView = 0;
  for (const entry of entries.values()) {
    if (entry.state !== "done") continue;
    all += 1;
    if (entry.tiles.size > 0) inView += 1;
  }
  return { all, inView };
}

/** Makes room for one more. False when all that are kept are on screen. */
function makeRoom(): boolean {
  let { all } = kept();
  for (const [key, entry] of entries) {
    if (all < MOST_KEPT) break;
    if (entry.state !== "done" || entry.tiles.size > 0) continue;
    forget(key, entry);
    all -= 1;
  }
  return all < MOST_KEPT;
}

function pump() {
  for (const [key, entry] of entries) {
    if (asked >= AT_ONCE) return;
    if (entry.state !== "waiting") continue;
    // Nothing is asked for that could not be kept.
    if (kept().inView + asked >= MOST_KEPT) return;
    void ask(key, entry);
  }
}

async function ask(key: string, entry: Entry) {
  entry.state = "asked";
  asked += 1;
  let bytes: ArrayBuffer | null = null;
  try {
    bytes = await api.thumbnail(entry.path, entry.modifiedMs);
  } catch {
    // The icon stays.
  }
  asked -= 1;
  // Its explorer may have gone meanwhile.
  if (entries.get(key) === entry) {
    if (makeRoom()) {
      entry.state = "done";
      if (bytes) entry.url = URL.createObjectURL(new Blob([bytes]));
      for (const changed of entry.tiles) changed();
    } else if (entry.tiles.size > 0) {
      entry.state = "waiting";
    } else {
      entries.delete(key);
    }
  }
  pump();
}

/** A tile came into view. Returns what to call when it leaves. */
export function showThumbnail(owner: object, item: DirEntryItem, changed: () => void): () => void {
  const key = keyOf(item);
  const entry: Entry = entries.get(key) ?? {
    path: item.path,
    modifiedMs: item.modified_ms,
    state: "waiting",
    url: null,
    tiles: new Set(),
    owners: new Set(),
  };
  entries.delete(key);
  entries.set(key, entry);
  entry.owners.add(owner);
  entry.tiles.add(changed);
  pump();
  return () => {
    entry.tiles.delete(changed);
    if (entries.get(key) !== entry || entry.tiles.size > 0) return;
    if (entry.state === "waiting") entries.delete(key);
    pump();
  };
}

export function dropThumbnails(owner: object) {
  for (const [key, entry] of entries) {
    if (entry.owners.delete(owner) && entry.owners.size === 0) forget(key, entry);
  }
}

/** The owner of one explorer's thumbnails: they are revoked when it goes. */
export function useThumbnailOwner(): object {
  const [owner] = useState(() => ({}));
  useEffect(() => () => dropThumbnails(owner), [owner]);
  return owner;
}

/** The thumbnail of a file, asked for while `inView`. Null shows the icon. */
export function useThumbnail(owner: object, item: DirEntryItem, inView: boolean): string | null {
  const wanted = inView && hasThumbnail(item);
  const subscribe = useCallback(
    (changed: () => void) => (wanted ? showThumbnail(owner, item, changed) : () => {}),
    [owner, keyOf(item), wanted]
  );
  return useSyncExternalStore(subscribe, () => thumbnailUrl(item));
}

export function resetThumbnails() {
  for (const [key, entry] of entries) forget(key, entry);
  asked = 0;
}
